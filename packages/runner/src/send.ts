// Sends a request for the runner (US-H1.5): what Melaio's core does for a plain HTTP request, through undici and the
// NetGuard. Redirects are followed as Go's http.Client does (Melaio's core): at most 10, 301/302/303 go on as GET
// without a body, credentials don't go on to another domain — and each one is checked by the guard (AC4). A request
// over its time limit or a body over the size limit stops with an error naming the limit (AC8).
import { STATUS_CODES } from "node:http";
import { request, type Dispatcher } from "undici";
import type { BeeHeader } from "@beepost-hub/format";
import { LimitError, limitBytes, limitMs } from "./limits";
import { BlockedError, type NetGuard } from "./net";
import type { BeeSendReq, RunResponse } from "./types";

export interface SendOpts {
  net: NetGuard;
  /** the request's time limit (its own timeoutMs when shorter) */
  timeoutMs: number;
  maxBodyBytes: number;
  /** the run's: stops the request when the run stops */
  signal?: AbortSignal;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const SENSITIVE = new Set(["authorization", "www-authenticate", "cookie", "cookie2", "proxy-authorization"]);

/** What a request asks for that the hub doesn't send yet ("" when it can go). */
function refuse(q: BeeSendReq): string {
  if (q.grpc) return "gRPC requests don't run on the hub yet";
  if (q.stream) return "WebSocket and Server-Sent Events requests don't run on the hub yet";
  if (q.parts) return "multipart bodies don't run on the hub yet";
  if (q.bodyFile) return "a body read from a file doesn't run on the hub";
  if (q.auth) return `${q.auth.type === "awsv4" ? "AWS SigV4" : q.auth.type === "oauth2" ? "OAuth2" : "Digest"} auth doesn't run on the hub yet`;
  return "";
}

/** Go's http.Client: credentials and cookies go on to the same host or one of its subdomains only. */
const sameDomain = (from: URL, to: URL) => to.hostname === from.hostname || to.hostname.endsWith("." + from.hostname);

/** The guard's error, wherever the connection wrapped it. */
function blockedIn(e: unknown): unknown {
  for (let x: unknown = e; x instanceof Error; x = x.cause) if (x instanceof BlockedError) return x;
  return e;
}

export async function send(q: BeeSendReq, o: SendOpts): Promise<RunResponse> {
  const no = refuse(q);
  if (no) throw new Error(no);
  let url: URL;
  try { url = new URL(q.url); } catch { throw new Error(`not a URL: ${q.url}`); }
  const limit = q.timeoutMs && q.timeoutMs > 0 ? Math.min(q.timeoutMs, o.timeoutMs) : o.timeoutMs;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new LimitError(`the request went over its time limit (${limitMs(limit)})`)), limit);
  const outer = () => ac.abort(o.signal?.reason);
  if (o.signal?.aborted) outer();
  else o.signal?.addEventListener("abort", outer, { once: true });
  const t0 = performance.now();
  let method = (q.method || "GET").toUpperCase();
  let body: string | Buffer | undefined = q.body !== undefined && q.bodyBase64 ? Buffer.from(q.body, "base64") : q.body;
  let headers: BeeHeader[] = (q.headers ?? []).filter((h) => h.name.toLowerCase() !== "content-length");
  try {
    for (let hop = 0; ; hop++) {
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`only http and https URLs run on the hub: ${url.href}`);
      o.net.checkUrl(url);
      const res = await request(url, {
        method: method as Dispatcher.HttpMethod,
        headers: headers.flatMap((h) => [h.name, h.value]),
        body,
        dispatcher: o.net.dispatcher(q.insecure),
        signal: ac.signal,
      });
      const location = res.headers.location;
      if (REDIRECTS.has(res.statusCode) && !q.noRedirects && typeof location === "string") {
        await res.body.dump();
        if (hop >= 10) throw new Error("stopped after 10 redirects");
        const next = new URL(location, url);
        if (res.statusCode <= 303) {
          if (method !== "GET" && method !== "HEAD") method = "GET";
          body = undefined;
        }
        if (!sameDomain(url, next)) headers = headers.filter((h) => !SENSITIVE.has(h.name.toLowerCase()));
        url = next;
        continue;
      }
      const tooBig = new LimitError(`the response body went over the size limit (${limitBytes(o.maxBodyBytes)})`);
      if (Number(res.headers["content-length"]) > o.maxBodyBytes) { res.body.destroy(); throw tooBig; }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of res.body) {
        size += (chunk as Buffer).length;
        if (size > o.maxBodyBytes) throw tooBig;
        chunks.push(chunk as Buffer);
      }
      const bytes = Buffer.concat(chunks, size);
      let text: string, base64 = false;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { text = bytes.toString("base64"); base64 = true; }
      const out: BeeHeader[] = Object.entries(res.headers).flatMap(([name, v]) => (v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((value) => ({ name, value: String(value) }))));
      return {
        status: res.statusCode, statusText: STATUS_CODES[res.statusCode] ?? "", url: url.href, headers: out,
        body: text, ...(base64 ? { base64: true } : {}), size, timeMs: Math.round(performance.now() - t0),
      };
    }
  } catch (e) {
    if (ac.signal.aborted && ac.signal.reason instanceof Error) throw ac.signal.reason;
    throw blockedIn(e);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", outer);
  }
}
