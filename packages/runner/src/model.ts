// Ported from melaio-one/frontend/src/lib/beequest/model.ts (US-H1.5): what a request and a flow hold, {{variables}},
// and a request as it goes out. The function bodies are kept as Melaio writes them, so a diff against it stays
// readable; "hub:" marks what differs. Not here: GraphQL, gRPC, Intruder, examples, and what folders hand down (a
// notebook sits in no folder or collection).
import type { BeeItem, KV } from "@beepost-hub/format";
import type { BeeSendReq, BeeSignAuth, RunResponse } from "./types";

export type BodyMode = "none" | "json" | "graphql" | "text" | "xml" | "form" | "multipart" | "binary";
export type AuthType = "none" | "inherit" | "bearer" | "basic" | "header" | "oauth2" | "digest" | "awsv4";

export interface ReqAuth {
  type: AuthType; token?: string; user?: string; pass?: string;
  /** an API key: its name and value, as a header or (in: "query") a query parameter */
  header?: string; value?: string; in?: "header" | "query";
  accessKey?: string; secretKey?: string; sessionToken?: string; region?: string; service?: string;
  grant?: string; tokenUrl?: string; authUrl?: string; refreshUrl?: string; redirectUrl?: string;
  clientId?: string; clientSecret?: string; scopes?: string; audience?: string; clientAuth?: "body";
}
export interface FormPart extends KV { file?: boolean; type?: string }
export interface StreamCfg { send?: string[]; max?: number; waitMs?: number; until?: string }
/** "Run a request or flow when…" (the hub doesn't run it yet). */
export interface WhenCfg { onWhen?: string; onRun?: string; onAgain?: boolean }
export interface ReqData extends WhenCfg {
  method: string;
  url: string;
  /** Added to the URL's query (the URL may hold some too). */
  params: KV[];
  headers: KV[];
  body: { mode: BodyMode; text: string; form: KV[]; variables?: string; operationName?: string; parts?: FormPart[]; file?: string };
  auth: ReqAuth;
  /** Runs before sending: change bee.request, set bee.vars. */
  pre: string;
  /** Runs on the response: tests, transforms, bee.vars.set for the next requests. */
  post: string;
  timeoutMs?: number;
  noRedirects?: boolean;
  insecure?: boolean;
  noCookies?: boolean;
  proto?: "ws" | "sse" | "grpc";
  stream?: StreamCfg;
}

export type NodeType = "request" | "script" | "delay" | "branch" | "alert" | "popup" | "flow" | "totp" | "save" | "loop" | "extract" | "assert" | "crypto";
/** One way out of a branch step: taken when its condition (JavaScript; input, last, bee.steps) is the first true one. */
export interface BranchCase { id: string; label: string; when: string }
/** A request step tried again: on no answer, 429 or 5xx, and — polling — while `until` is false. */
export interface RetryCfg { times?: number; delayMs?: number; backoff?: number; until?: string; onError?: boolean }
/** One step of a flow, at x/y on the canvas. name: how later steps reach it (steps.<name>). */
export interface FlowNode extends WhenCfg {
  id: string; type: NodeType; x: number; y: number; name: string;
  /** request: the saved request it sends (unset: the request it carries in `req`) */
  ref?: string;
  req?: ReqData;
  /** script: the script; request: one more script on the response, for this step only */
  script?: string;
  /** a JavaScript condition: false skips the step; onFalse: go = pass over it, stop = end the flow */
  when?: string;
  onFalse?: "go" | "stop";
  /** delay */
  ms?: number;
  /** branch: its ways, checked in order (none true = "else") */
  cases?: BranchCase[];
  /** request: the environment profile this step uses */
  profile?: string;
  pause?: boolean;
  viewer?: string;
  template?: string;
  textFormat?: "md";
  flowRef?: string;
  onHttpError?: "stop";
  retry?: RetryCfg;
}
export interface FlowEdge { from: string; to: string; /** from a branch step: the way it leaves by (a case id, or "else") */ port?: string }
export interface FlowData { nodes: FlowNode[]; edges: FlowEdge[]; profile?: string }

export const newReq = (p: Partial<ReqData> = {}): ReqData => ({ method: "GET", url: "", params: [], headers: [], body: { mode: "none", text: "", form: [] }, auth: { type: "none" }, pre: "", post: "", ...p });

export function reqOf(it?: BeeItem): ReqData {
  const d = (it?.data ?? {}) as Partial<ReqData>;
  const base = newReq();
  return { ...base, ...d, params: d.params ?? [], headers: d.headers ?? [], body: { ...base.body, ...(d.body ?? {}) }, auth: { ...base.auth, ...(d.auth ?? {}) }, pre: d.pre ?? "", post: d.post ?? "" };
}
// Authenticator steps (gone): one signing in with a flow is now a flow step, one with a request a request step.
const upgrade = (n: FlowNode): FlowNode => ((n.type as string) === "auth" ? { ...n, type: n.flowRef ? "flow" : "request" } : n);
export const flowOf = (it?: BeeItem): FlowData => { const d = (it?.data ?? {}) as Partial<FlowData>; return { nodes: (d.nodes ?? []).map(upgrade), edges: d.edges ?? [], ...(d.profile ? { profile: d.profile } : {}) }; };

/** hub: a notebook sits in no folder or collection, so nothing is handed down — Melaio's withInherited with no
 *  ancestors: the request as it is, an auth set to inherit being none. */
export function ownReq(it: BeeItem): ReqData {
  const r = reqOf(it);
  return r.auth.type === "inherit" ? { ...r, auth: { type: "none" } } : r;
}

// ---------- variables ----------

/** What a finished step leaves for later ones (steps.<name>). */
export interface StepResult { status?: number; grpc?: RunResponse["grpc"]; headers?: Record<string, string>; trailers?: Record<string, string>; body?: unknown; output?: unknown; timeMs?: number }
/** What {{…}} and scripts see: the run's variables, the environment's, and earlier steps. */
export interface Scope {
  vars: Record<string, unknown>; env: Record<string, string>; steps: Record<string, StepResult>;
  /** secret values in env (masked in the result) */ secrets?: string[];
  /** whose OAuth2 token it is */ who?: string;
  /** the cookie jar (the hub keeps none) */ jar?: string;
}

const DYNAMIC: Record<string, () => string> = {
  $uuid: () => crypto.randomUUID(),
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $isoTimestamp: () => new Date().toISOString(),
  $randomInt: () => String(Math.floor(Math.random() * 1000)),
};

/** A variable by name: the run's, then the environment's; dotted paths walk into values (steps.login.body.token). */
export function lookup(path: string, sc: Scope): unknown {
  let k = path.trim();
  // Written as in a script ({{bee.steps.login.body.token}}, {{bee.vars.id}}): the same without bee. (a variable named so wins).
  if (k.startsWith("bee.") && !Object.hasOwn(sc.vars, k) && !Object.hasOwn(sc.env, k)) k = k.slice(4);
  if (Object.hasOwn(DYNAMIC, k)) return DYNAMIC[k]();
  if (Object.hasOwn(sc.vars, k)) return sc.vars[k];
  if (Object.hasOwn(sc.env, k)) return sc.env[k];
  const [head, ...rest] = k.split(".");
  const roots: Record<string, unknown> = { steps: sc.steps, vars: sc.vars, env: sc.env };
  // An earlier step by its name too ({{login.body.token}} = {{steps.login.body.token}}), after a variable of that name.
  let cur: unknown = Object.hasOwn(roots, head) ? roots[head] : Object.hasOwn(sc.vars, head) ? sc.vars[head] : Object.hasOwn(sc.steps, head) ? sc.steps[head] : undefined;
  for (const p of rest) {
    if (cur == null || typeof cur !== "object" || !Object.hasOwn(cur, p)) return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

/** Why a {{path}} found nothing in this run: the first part of it that isn't there, and what is ("" when it's there). */
export function whyMissing(path: string, sc: Scope): string {
  let k = path.trim();
  if (k.startsWith("bee.")) k = k.slice(4);
  const parts = k.split(".");
  const ran = () => Object.keys(sc.steps).filter((s) => !/^[0-9a-f]{8}$/.test(s)).join(", ") || "none"; // names, not ids
  let cur: unknown, at: string[], rest: string[];
  if (parts[0] === "steps" || (!Object.hasOwn(sc.vars, parts[0]) && Object.hasOwn(sc.steps, parts[0]))) {
    const i = parts[0] === "steps" ? 1 : 0, s = parts[i] ?? "";
    if (!Object.hasOwn(sc.steps, s)) return `no step “${s}” has run before this one (ran so far: ${ran()})`;
    cur = sc.steps[s]; at = parts.slice(0, i + 1); rest = parts.slice(i + 1);
  } else if (parts[0] === "vars" || parts[0] === "env") {
    cur = parts[0] === "vars" ? sc.vars : sc.env; at = [parts[0]]; rest = parts.slice(1);
  } else if (Object.hasOwn(sc.vars, parts[0])) {
    cur = sc.vars[parts[0]]; at = [parts[0]]; rest = parts.slice(1);
  } else return `no variable or step “${parts[0]}” (steps so far: ${ran()})`;
  for (const p of rest) {
    if (cur == null) return `${at.join(".")} is empty`;
    if (typeof cur !== "object") return `${at.join(".")} is ${typeof cur === "string" ? "text" : typeof cur}, not an object — no “${p}” in it`;
    if (!Object.hasOwn(cur, p)) { const keys = Object.keys(cur).slice(0, 10); return `${at.join(".")} has no “${p}”${keys.length ? ` (it has: ${keys.join(", ")})` : " (it's empty)"}`; }
    cur = (cur as Record<string, unknown>)[p]; at.push(p);
  }
  return "";
}

const VAR = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Fills {{name}}s; what isn't defined stays as typed (and goes into `missing`). Objects go in as JSON. */
export function fill(s: string, sc: Scope, missing?: Set<string>, depth = 0): string {
  if (!s.includes("{{")) return s;
  return s.replace(VAR, (m: string, name: string) => {
    const v = lookup(name, sc);
    if (v === undefined) { missing?.add(name.trim()); return m; }
    // A value made of other variables (baseUrl = {{host}}/api) is filled in too — not forever (a = {{a}}).
    if (typeof v === "string") return depth < 8 ? fill(v, sc, missing, depth + 1) : v;
    return JSON.stringify(v);
  });
}

/** {{…}} in a script, filled in before it runs: inside a string literal the value goes in as text (escaped for that quote),
 *  elsewhere as a JavaScript value ("tian123", 42, {…}); comments are left alone, what isn't defined stays as typed. */
export function fillScript(code: string, sc: Scope, missing?: Set<string>): string {
  if (!code.includes("{{")) return code;
  const esc = (s: string, q: string) => {
    let x = JSON.stringify(s).slice(1, -1);
    if (q !== '"') x = x.replace(/\\"/g, '"');
    if (q === "'") x = x.replace(/'/g, "\\'");
    if (q === "`") x = x.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
    return x;
  };
  let out = "", q = "", i = 0;
  while (i < code.length) {
    const c = code[i];
    if (c === "{" && code[i + 1] === "{") {
      const e = code.indexOf("}}", i + 2), name = e > 0 ? code.slice(i + 2, e) : "";
      const named = !!name.trim() && !/[{}\n]/.test(name);
      const v = named ? lookup(name, sc) : undefined;
      if (named && v === undefined) missing?.add(name.trim());
      if (v !== undefined) {
        const val = typeof v === "string" ? fill(v, sc) : v;
        out += q ? esc(typeof val === "string" ? val : JSON.stringify(val) ?? "", q) : JSON.stringify(val) ?? "undefined";
        i = e + 2; continue;
      }
    }
    if (q) {
      if (c === "\\") { out += c + (code[i + 1] ?? ""); i += 2; continue; }
      if (c === q) q = "";
    } else if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "/" && code[i + 1] === "/") { const e = code.indexOf("\n", i); const end = e < 0 ? code.length : e; out += code.slice(i, end); i = end; continue; }
    else if (c === "/" && code[i + 1] === "*") { const e = code.indexOf("*/", i + 2); const end = e < 0 ? code.length : e + 2; out += code.slice(i, end); i = end; continue; }
    out += c; i++;
  }
  return out;
}

const CT = { json: "application/json", text: "text/plain; charset=utf-8", xml: "application/xml" };
const b64 = (s: string) => { let bin = ""; for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b); return btoa(bin); };
const on = <T extends KV>(l: T[]) => l.filter((x) => !x.off && x.key.trim());
const formOf = (l: KV[], f: (s: string) => string) => on(l).map((p) => encodeURIComponent(f(p.key.trim())) + "=" + encodeURIComponent(f(p.value))).join("&");
const withQuery = (url: string, qs: string) => url + (!url.includes("?") ? "?" : /[?&]$/.test(url) ? "" : "&") + qs;

/** The request as it is sent: variables filled in, params on the URL, auth and Content-Type headers added. */
export function toSend(r: ReqData, sc: Scope, missing?: Set<string>): BeeSendReq {
  // hub: gRPC isn't sent here yet.
  if (r.proto === "grpc") throw new Error("gRPC requests don't run on the hub yet");
  const f = (s: string) => fill(s, sc, missing);
  let url = f(r.url.trim());
  const qs = formOf(r.params, f);
  if (qs) url = withQuery(url, qs);
  const headers = on(r.headers).map((h) => ({ name: f(h.key.trim()), value: f(h.value) }));
  const has = (n: string) => headers.some((h) => h.name.toLowerCase() === n);
  const a = r.auth;
  // The auth's filled-in values (a token, a password, a query's API key): masked in the result wherever they show.
  const secrets: string[] = [];
  const sec = (s?: string) => { const v = f(s ?? ""); if (v.length >= 3 && !secrets.includes(v)) secrets.push(v); return v; };
  if (a.type === "bearer" && a.token && !has("authorization")) headers.push({ name: "Authorization", value: "Bearer " + sec(a.token) });
  if (a.type === "basic" && !has("authorization")) headers.push({ name: "Authorization", value: "Basic " + b64(f(a.user ?? "") + ":" + sec(a.pass)) });
  if (a.type === "header" && a.header?.trim()) {
    const name = f(a.header.trim()), value = sec(a.value);
    if (a.in === "query") url = withQuery(url, encodeURIComponent(name) + "=" + encodeURIComponent(value));
    else headers.push({ name, value });
  }
  // Digest, AWS SigV4 and OAuth2: Melaio's core signs them as it sends; send.ts refuses them (not on the hub yet).
  const auth: BeeSignAuth | undefined = a.type === "digest" ? { type: "digest", user: f(a.user ?? ""), pass: sec(a.pass) }
    : a.type === "awsv4" ? { type: "awsv4", accessKey: f(a.accessKey ?? "").trim(), secretKey: sec(a.secretKey), sessionToken: sec(a.sessionToken) || undefined, region: f(a.region ?? "").trim(), service: f(a.service ?? "").trim() }
    : a.type === "oauth2" ? oauthOf(a, f, sec, sc.who)
    : undefined;
  const signing = { auth, secrets: secrets.length ? secrets : undefined };
  let body: string | undefined, parts: BeeSendReq["parts"], bodyFile: string | undefined;
  const m = r.proto === "ws" ? "none" : r.body.mode; // a WebSocket sends its messages, not a body
  if (m === "form") {
    body = formOf(r.body.form, f);
    if (!has("content-type")) headers.push({ name: "Content-Type", value: "application/x-www-form-urlencoded" });
  } else if (m === "multipart") {
    parts = on(r.body.parts ?? []).map((p) => ({ name: f(p.key.trim()), ...(p.file ? { file: f(p.value.trim()) } : { value: f(p.value) }), ...(p.type?.trim() ? { type: p.type.trim() } : {}) }));
  } else if (m === "binary") {
    bodyFile = f(r.body.file?.trim() ?? "") || undefined;
  } else if (m === "graphql") {
    // hub: GraphQL bodies aren't built here yet.
    throw new Error("GraphQL bodies don't run on the hub yet");
  } else if (m !== "none") {
    body = f(m === "json" ? stripJsonComments(r.body.text) : r.body.text);
    if (!has("content-type")) headers.push({ name: "Content-Type", value: CT[m] });
  }
  const s = r.stream ?? {};
  const stream = r.proto ? { kind: r.proto, send: r.proto === "ws" ? (s.send ?? []).filter((x) => x.trim()).map(f) : undefined, max: s.max, waitMs: s.waitMs, until: s.until ? f(s.until) : undefined } : undefined;
  const cookies = r.noCookies ? { noCookies: true } : sc.jar ? { jar: sc.jar } : {};
  return { method: r.method || "GET", url, headers, body, parts, bodyFile, stream, timeoutMs: r.timeoutMs, noRedirects: r.noRedirects, insecure: r.insecure, ...cookies, ...signing };
}

/** OAuth2 as Melaio's core gets its token: {{variables}} filled in, the client secret and password masked. */
function oauthOf(a: ReqAuth, f: (s: string) => string, sec: (s?: string) => string, who?: string): BeeSignAuth {
  const t = (s?: string) => f(s ?? "").trim() || undefined;
  const grant = a.grant || "client_credentials";
  return {
    type: "oauth2", grant, tokenUrl: t(a.tokenUrl), authUrl: t(a.authUrl), refreshUrl: t(a.refreshUrl), redirectUrl: t(a.redirectUrl),
    clientId: t(a.clientId), clientSecret: sec(a.clientSecret) || undefined, scopes: t(a.scopes), audience: t(a.audience), clientAuth: a.clientAuth,
    ...(grant === "password" ? { user: f(a.user ?? ""), pass: sec(a.pass) } : {}), cache: who,
  };
}

/** JSON with comments (JSONC) as JSON: // and /* *\/ comments go, and the trailing commas a commented-out last item leaves;
 *  what's inside strings stays as it is. */
export function stripJsonComments(s: string): string {
  if (!s.includes("/") && !/,\s*[}\]]/.test(s)) return s;
  let out = "", i = 0, str = false;
  while (i < s.length) {
    const c = s[i];
    if (str) {
      out += c;
      if (c === "\\") { out += s[i + 1] ?? ""; i += 2; continue; }
      if (c === '"') str = false;
      i++; continue;
    }
    if (c === '"') { str = true; out += c; i++; continue; }
    if (c === "/" && s[i + 1] === "/") { while (i < s.length && s[i] !== "\n") i++; continue; }
    if (c === "/" && s[i + 1] === "*") { const e = s.indexOf("*/", i + 2); i = e < 0 ? s.length : e + 2; continue; }
    if (c === "}" || c === "]") out = out.replace(/,(\s*)$/, "$1");
    out += c; i++;
  }
  return out;
}

/** Fills what's still {{…}} in a request a script changed. */
export function fillSend(q: BeeSendReq, sc: Scope, missing?: Set<string>): BeeSendReq {
  const f = (s: string) => fill(s, sc, missing);
  return { ...q, url: f(q.url), headers: (q.headers ?? []).map((h) => ({ name: f(h.name), value: f(h.value) })), body: q.body === undefined || q.bodyBase64 ? q.body : f(q.body), grpc: q.grpc ? { ...q.grpc, method: f(q.grpc.method) } : undefined };
}

// ---------- what scripts get ----------

export interface ScriptReq { method: string; url: string; headers: Record<string, string>; body: string; grpc?: { method: string } }
export interface ScriptRes { status: number; statusText: string; grpc?: RunResponse["grpc"]; headers: Record<string, string>; trailers?: Record<string, string>; body: string; timeMs: number; size: number }

/** Headers by lower-case name (repeated ones joined with ", "). */
export function headerMap(hs: { name: string; value: string }[] = []): Record<string, string> {
  const o: Record<string, string> = {};
  for (const h of hs) { const k = h.name.toLowerCase(); o[k] = Object.hasOwn(o, k) ? o[k] + ", " + h.value : h.value; }
  return o;
}
export const toScriptReq = (q: BeeSendReq): ScriptReq => ({ method: q.method, url: q.url, headers: Object.fromEntries((q.headers ?? []).map((h) => [h.name, h.value])), body: q.body ?? "", grpc: q.grpc ? { method: q.grpc.method } : undefined });
export const fromScriptReq = (s: ScriptReq, base: BeeSendReq): BeeSendReq => ({ ...base, method: s.method || base.method, url: String(s.url ?? base.url), headers: Object.entries(s.headers ?? {}).map(([name, value]) => ({ name, value: String(value) })), body: s.body ? String(s.body) : undefined, grpc: base.grpc ? { ...base.grpc, method: String(s.grpc?.method ?? base.grpc.method) } : undefined });
export const toScriptRes = (r: RunResponse): ScriptRes => ({ status: r.status, statusText: r.statusText ?? "", grpc: r.grpc ? { ...r.grpc } : undefined, headers: headerMap(r.headers), trailers: headerMap(r.trailers), body: r.base64 ? "" : r.body, timeMs: r.timeMs, size: r.size });

/** A body as a value: parsed JSON when it is JSON, else the text. */
export function bodyValue(text: string, ct = ""): unknown {
  if (ct.includes("json") || /^\s*[[{]/.test(text)) { try { return JSON.parse(text); } catch { /* not JSON after all */ } }
  return text;
}

export function stepOf(res: RunResponse): StepResult {
  const headers = headerMap(res.headers);
  const body = res.base64 || (res.error && !res.grpc) ? undefined : bodyValue(res.body, res.grpc ? "application/json" : headers["content-type"]);
  return { status: res.status, grpc: res.grpc, headers, trailers: headerMap(res.trailers), body, output: body, timeMs: res.timeMs };
}

/** A step name later steps can write as steps.<name> (letters, digits, _). */
export const stepName = (s: string) => s.replace(/[^\w$]+/g, "_");

export const fmtMs = (ms?: number) => (ms === undefined ? "" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`);
