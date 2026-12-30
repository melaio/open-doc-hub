// beepost mcp (US-H4.8): a stdio bridge for AI assistants that don't speak HTTP. Each line on stdin is one MCP message,
// sent as it is to the hub's /mcp; its answer goes to stdout unchanged (AC1). Only MCP messages are written to stdout;
// a missing token or an unreachable hub is one line on stderr and exit code 2 (AC2).
import type { Readable } from "node:stream";
import { maskSecrets } from "@beepost-hub/runner";
import { Agent, fetch, type RequestInit } from "undici";
import { CliError, USAGE, parseMcpArgs } from "./args";
import { EXIT, type CliIO } from "./cli";
import { hubUrl } from "./hub";

export interface McpIO extends CliIO {
  /** the assistant's messages, one a line */
  in: Readable;
}

/** The fields of a JSON-RPC message, or of the API's `{ error }`, that are read here. */
interface Message {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  result?: { protocolVersion?: unknown };
  error?: string | { message?: unknown };
}

/** How long the hub may take to answer the check at start-up. */
const CHECK_MS = 10_000;

const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
/** A message, or a batch of them, as a list. */
const messages = (v: unknown): Message[] => [v].flat().filter((m) => m && typeof m === "object") as Message[];
const isMcp = (v: unknown): boolean => {
  const list = messages(v);
  return list.length > 0 && list.every((m) => m.jsonrpc === "2.0");
};

/** Why a request failed; a refused connection to `localhost` has a code and no message. */
const causeOf = (e: unknown): string => {
  const c = ((e as { cause?: unknown }).cause ?? e) as { message?: string; code?: string };
  return c.message || c.code || String(c);
};

/** What an answer that isn't an MCP one says. */
function saidOf(text: string): string {
  const error = messages(json(text))[0]?.error;
  const said = typeof error === "string" ? error : error?.message;
  return typeof said === "string" ? said : text.trim().slice(0, 200) || "nothing";
}

/** AC3: the token comes from the environment only. One that can't be a header is refused here: fetch's error would show it. */
function tokenOf(env: CliIO["env"]): string {
  const token = env.BEEPOST_TOKEN?.trim();
  if (!token) throw new CliError("BEEPOST_TOKEN is not set: give it an API token of the hub");
  if (!/^[\x21-\x7e]+$/.test(token)) throw new CliError("BEEPOST_TOKEN is not an API token: it has spaces or special characters");
  return token;
}

/** Runs the bridge until stdin ends and every message is answered; its exit code. */
export async function mcp(argv: string[], io: McpIO): Promise<number> {
  // A run may take minutes (HUB_RUN_FLOW_TIMEOUT_MS): the assistant has its own time limit.
  const agent = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
  const hidden = [io.env.BEEPOST_TOKEN?.trim() ?? ""];
  /** One line, without the token. */
  const clean = (text: string) => maskSecrets(text.replace(/\s+/g, " "), hidden);
  try {
    const a = parseMcpArgs(argv);
    if (a === "help") {
      io.err(USAGE);
      return EXIT.passed;
    }
    await bridge(hubUrl(a.hub), tokenOf(io.env), agent, io, clean);
    return EXIT.passed;
  } catch (e) {
    io.err(clean(`beepost: ${e instanceof Error ? e.message : String(e)}`));
    return EXIT.error;
  } finally {
    await agent.destroy();
  }
}

async function bridge(base: URL, token: string, agent: Agent, io: McpIO, clean: (text: string) => string): Promise<void> {
  const url = new URL("mcp", base);
  // What initialize agreed on: MCP over HTTP names it in a header on each later request.
  let version: string | undefined;

  // API-MCP-ENDPOINT
  async function call(init: RequestInit): Promise<{ status: number; text: string }> {
    let status: number;
    let text: string;
    try {
      const res = await fetch(url, {
        ...init,
        dispatcher: agent,
        // Following a redirect would turn the POST into a GET.
        redirect: "manual",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(version ? { "mcp-protocol-version": version } : {}),
        },
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      throw new CliError(`can't reach the hub at ${base.origin}: ${causeOf(e)}`);
    }
    if (status === 401) throw new CliError(`the hub refused BEEPOST_TOKEN (401): ${saidOf(text)}`);
    return { status, text };
  }

  // The hub has no stream to open, so it answers a GET with 405 once the token is accepted (US-H4.1).
  const check = await call({ method: "GET", signal: AbortSignal.timeout(CHECK_MS) });
  if (check.status !== 405) {
    throw new CliError(`no MCP server at ${url.origin}${url.pathname} (it answered ${check.status}): is it a Beepost Hub, with HUB_MCP on?`);
  }

  async function forward(line: string): Promise<void> {
    const { status, text } = await call({ method: "POST", body: line });
    const asked = json(line);
    const answer = json(text);
    const ok = status >= 200 && status < 300;
    if (ok && isMcp(answer)) {
      const agreed = messages(asked)[0]?.method === "initialize" && messages(answer)[0]?.result?.protocolVersion;
      if (typeof agreed === "string") version = agreed;
      // One message a line: a line break in valid JSON is only ever white space between its tokens.
      io.out(text.replace(/[\r\n]+/g, " "));
      return;
    }
    // A notification: accepted, with nothing to answer.
    if (ok && !text.trim()) return;
    // Not an MCP answer (a body over the limit, a proxy's error page): the assistant still gets one for each request.
    const message = clean(`the hub answered ${status}: ${saidOf(text)}`);
    const ids = asked === undefined ? [null] : messages(asked).filter((m) => m.method !== undefined && m.id !== undefined).map((m) => m.id);
    for (const id of ids) io.out(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }));
    if (!ids.length) io.err(`beepost: ${message}`);
  }

  // Messages are forwarded as they come, so a long run doesn't hold up the others. The first failure ends the bridge.
  let failure: Error | undefined;
  const pending = new Set<Promise<void>>();
  function send(line: string): void {
    if (!line.trim()) return;
    const sent: Promise<void> = forward(line)
      .catch((e: Error) => {
        failure ??= e;
        io.in.destroy(failure);
      })
      .finally(() => pending.delete(sent));
    pending.add(sent);
  }

  // Split by hand: node:readline also breaks a line at U+2028 and U+2029, which JSON strings may hold.
  let rest = "";
  io.in.setEncoding("utf8");
  for await (const chunk of io.in as AsyncIterable<string>) {
    rest += chunk;
    if (!chunk.includes("\n")) continue;
    const lines = rest.split("\n");
    rest = lines.pop() ?? "";
    lines.forEach(send);
  }
  send(rest);
  await Promise.all(pending);
  if (failure) throw failure;
}
