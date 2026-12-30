// US-H4.8 — beepost mcp as an assistant starts it: the real process, its stdin, stdout, stderr and exit code, against a
// test hub (apps/server's startHub, listening on a port) or a stand-in server that records what it is sent.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { addUser, collection, login, startHub, withSession, type Hub } from "../../server/test/hub";
import { parseMcpArgs } from "../src/args";

const BIN = fileURLToPath(new URL("../bin/beepost.js", import.meta.url));
const ONE_LINE = /^beepost: .+\n$/;
const TOKEN = "bph_0123456789abcdef_not-a-real-token";

let hub: Hub;
let url = "";
let token = "";

beforeAll(async () => {
  hub = await startHub();
  await collection(hub.app);
  url = await hub.app.listen({ port: 0, host: "127.0.0.1" });
  const ai = await addUser(hub, "ai@hub.test", "viewer");
  const session = await login(hub.raw, ai.email, ai.password);
  const res = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { name: "ai", workspace: "w", role: "viewer" } }));
  if (res.statusCode !== 201) throw new Error(res.body);
  token = res.json().token;
});

afterAll(async () => {
  await hub?.close();
});

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** Starts `beepost <args>`; only PATH and `env` are in its environment. */
function start(args: string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [BIN, ...args], { env: { PATH: process.env.PATH, ...env } });
  cleanups.push(() => child.kill());
  let out = "";
  let err = "";
  child.stdout.setEncoding("utf8").on("data", (d: string) => { out += d; });
  child.stderr.setEncoding("utf8").on("data", (d: string) => { err += d; });
  child.stdin.on("error", () => {}); // the bridge may be gone already
  const code = new Promise<number | null>((done) => child.on("close", done));
  const lines = () => out.split("\n").slice(0, -1);
  return {
    code,
    lines,
    out: () => out,
    err: () => err,
    send: (message: unknown) => child.stdin.write(`${typeof message === "string" ? message : JSON.stringify(message)}\n`),
    end: () => child.stdin.end(),
    /** Waits until `n` lines are on stdout. */
    until: (n: number) => vi.waitFor(() => expect(lines().length, err).toBeGreaterThanOrEqual(n), { timeout: 20_000, interval: 20 }),
  };
}

interface Got { method?: string; headers: IncomingHttpHeaders; body: string }

/** A server that answers GET with `check` and each POST with `reply`. */
async function standIn(reply: (body: string) => { status: number; text: string }, check = 405) {
  const got: Got[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req.setEncoding("utf8")) body += chunk;
    got.push({ method: req.method, headers: req.headers, body });
    const { status, text } = req.method === "GET" ? { status: check, text: "" } : reply(body);
    res.writeHead(status, { "content-type": "application/json" }).end(text);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const stop = () => new Promise<void>((done) => {
    server.close(() => done());
    server.closeAllConnections();
  });
  cleanups.push(stop);
  return { got, stop, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const rpc = (id: number, method: string, params: object = {}) => ({ jsonrpc: "2.0", id, method, params });
const INITIALIZE = rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
const INITIALIZED = { jsonrpc: "2.0", method: "notifications/initialized" };

/** What the hub's /mcp answers to `message` without the bridge. */
async function direct(message: object): Promise<string> {
  const res = await fetch(`${url}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify(message),
  });
  return res.text();
}

describe("US-H4.8/AC1 the bridge", () => {
  it("answers over stdio exactly what the hub's /mcp answers", async () => {
    const requests = [rpc(2, "tools/list"), rpc(3, "tools/call", { name: "list_collections", arguments: {} }), rpc(4, "no/such-method")];
    const b = start(["mcp", "--hub", url], { BEEPOST_TOKEN: token });
    b.send(INITIALIZE);
    await b.until(1);
    b.send(INITIALIZED);
    requests.forEach(b.send);
    b.end();
    expect(await b.code).toBe(0);
    expect(b.err()).toBe("");
    // Answers come as they are ready; the notification has none.
    const answers = b.lines().sort((x, y) => JSON.parse(x).id - JSON.parse(y).id);
    expect(answers).toEqual(await Promise.all([INITIALIZE, ...requests].map(direct)));
    expect(JSON.parse(answers[0]).result.serverInfo.name).toBe("beepost-hub");
    expect(JSON.parse(answers[1]).result.tools.map((t: { name: string }) => t.name)).toContain("list_collections");
    expect(JSON.parse(JSON.parse(answers[2]).result.content[0].text).collections).toHaveLength(1);
  });

  it("forwards each message's bytes, and names the agreed protocol version after initialize", async () => {
    const odd = '{"jsonrpc": "2.0",  "id":2, "result":{"n":1.0,"text":"é \u2028 x"}}';
    const s = await standIn((body) => ({
      status: 200,
      text: body.includes('"initialize"') ? '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18"}}' : odd,
    }));
    const b = start(["mcp", "--hub", `${s.url}/`], { BEEPOST_TOKEN: TOKEN });
    b.send(INITIALIZE);
    await b.until(1);
    const asked = '{"jsonrpc":"2.0", "id":2,"method":"tools/call","params":{"text":"ü \u2028 \u2029 y"}}';
    b.send(asked);
    await b.until(2);
    b.end();
    expect(await b.code).toBe(0);
    expect(b.lines()[1]).toBe(odd);
    const posts = s.got.filter((g) => g.method === "POST");
    expect(posts.map((g) => g.body)).toEqual([JSON.stringify(INITIALIZE), asked]);
    expect(posts.map((g) => g.headers["mcp-protocol-version"])).toEqual([undefined, "2025-06-18"]);
    expect(posts.every((g) => g.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("turns an answer that isn't MCP into a JSON-RPC error for the request, and goes on", async () => {
    const s = await standIn((body) => (body.includes('"big"')
      ? { status: 413, text: '{"error":"Request body is too large"}' }
      : { status: 200, text: '{"jsonrpc":"2.0","id":8,"result":{}}' }));
    const b = start(["mcp", "--hub", s.url], { BEEPOST_TOKEN: TOKEN });
    b.send(rpc(7, "big"));
    await b.until(1);
    b.send(rpc(8, "ping"));
    b.end();
    expect(await b.code).toBe(0);
    expect(b.lines().map((l) => JSON.parse(l))).toEqual([
      { jsonrpc: "2.0", id: 7, error: { code: -32000, message: "the hub answered 413: Request body is too large" } },
      { jsonrpc: "2.0", id: 8, result: {} },
    ]);
  });
});

describe("US-H4.8/AC2 errors: one line on stderr, code 2, nothing on stdout", () => {
  it("for a missing token, an unreachable hub, a refused token, no /mcp and a bad command line", async () => {
    const noMcp = await standIn(() => ({ status: 404, text: "" }), 404);
    const cases: [string[], Record<string, string>, RegExp][] = [
      [["--hub", url], {}, /BEEPOST_TOKEN is not set/],
      [["--hub", url], { BEEPOST_TOKEN: " " }, /BEEPOST_TOKEN is not set/],
      [["--hub", "http://127.0.0.1:1"], { BEEPOST_TOKEN: TOKEN }, /can't reach the hub at http:\/\/127\.0\.0\.1:1: \S/],
      [["--hub", url], { BEEPOST_TOKEN: TOKEN }, /the hub refused BEEPOST_TOKEN \(401\)/],
      [["--hub", noMcp.url], { BEEPOST_TOKEN: TOKEN }, /no MCP server at .*\/mcp \(it answered 404\)/],
      [["--hub", "ftp://hub.test"], { BEEPOST_TOKEN: TOKEN }, /--hub takes the hub's URL/],
      [[], { BEEPOST_TOKEN: TOKEN }, /which hub\?/],
    ];
    for (const [args, env, message] of cases) {
      // stdin stays open: the bridge ends by itself.
      const b = start(["mcp", ...args], env);
      expect(await b.code, String(message)).toBe(2);
      expect(b.out(), String(message)).toBe("");
      expect(b.err()).toMatch(ONE_LINE);
      expect(b.err()).toMatch(message);
    }
  });

  it("when the hub goes away while the bridge runs", async () => {
    const s = await standIn(() => ({ status: 200, text: '{"jsonrpc":"2.0","id":1,"result":{}}' }));
    const b = start(["mcp", "--hub", s.url], { BEEPOST_TOKEN: TOKEN });
    b.send(rpc(1, "ping"));
    await b.until(1);
    await s.stop();
    b.send(rpc(2, "ping"));
    expect(await b.code).toBe(2);
    expect(b.lines()).toEqual(['{"jsonrpc":"2.0","id":1,"result":{}}']);
    expect(b.err()).toMatch(ONE_LINE);
    expect(b.err()).toContain("can't reach the hub");
  });
});

describe("US-H4.8/AC3 the token", () => {
  it("is never taken from an argument, nor shown when given as one", async () => {
    const s = await standIn(() => ({ status: 200, text: "" }));
    for (const args of [["--hub", s.url, "--token", TOKEN], ["--hub", s.url, `--token=${TOKEN}`], [TOKEN, "--hub", s.url]]) {
      const b = start(["mcp", ...args]);
      expect(await b.code).toBe(2);
      expect(b.out()).toBe("");
      expect(b.err()).toMatch(ONE_LINE);
      expect(b.err()).toContain("BEEPOST_TOKEN");
      expect(b.err()).not.toContain(TOKEN);
    }
    expect(s.got).toEqual([]);
  });

  it("is not shown when it can't be sent, nor when the server repeats it", async () => {
    const s = await standIn(() => ({ status: 500, text: JSON.stringify({ error: `bad token ${TOKEN}` }) }));
    const invalid = start(["mcp", "--hub", s.url], { BEEPOST_TOKEN: `${TOKEN}\nx` });
    expect(await invalid.code).toBe(2);
    expect(invalid.out()).toBe("");
    expect(invalid.err()).toMatch(ONE_LINE);
    expect(invalid.err()).not.toContain(TOKEN);

    const repeated = start(["mcp", "--hub", s.url], { BEEPOST_TOKEN: TOKEN });
    repeated.send(rpc(1, "ping"));
    repeated.send(INITIALIZED);
    repeated.end();
    expect(await repeated.code).toBe(0);
    expect(repeated.out()).toContain("the hub answered 500: bad token");
    expect(repeated.err()).toContain("the hub answered 500: bad token");
    expect(repeated.out() + repeated.err()).not.toContain(TOKEN);
  });
});

describe("US-H4.8/AC4 the README", () => {
  it("has each client's config, with arguments beepost mcp takes, and how to make a token", async () => {
    const readme = await readFile(new URL("../../../README.md", import.meta.url), "utf8");
    const section = readme.split("\n## Use with AI assistants\n")[1]?.split("\n## ")[0] ?? "";
    for (const text of ["claude mcp add", "Claude Desktop", "claude_desktop_config.json", "Cursor", ".cursor/mcp.json", "Direct HTTP", "SCR-ACCOUNT-TOKENS", "viewer", "editor"]) {
      expect(section).toContain(text);
    }
    const servers = [...section.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]).mcpServers.beepost);
    const stdio = servers.filter((s) => s.command);
    expect(stdio.length).toBeGreaterThan(0);
    for (const s of stdio) {
      expect(s.env).toHaveProperty("BEEPOST_TOKEN");
      expect(parseMcpArgs(s.args.slice(s.args.indexOf("mcp") + 1))).toEqual({ hub: "https://hub.example.com" });
    }
    const http = servers.filter((s) => s.url);
    expect(http).toHaveLength(1);
    expect(http[0].url).toBe("https://hub.example.com/mcp");
    expect(http[0].headers.Authorization).toMatch(/^Bearer /);
  });
});
