// US-H4.5 — the MCP tool run_notebook, called with a viewer's API token on the hub's own tool list. Runs go to a local mock
// server, the only address the hub's SSRF guard lets through.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notebook } from "../../cli/test/notebooks";
import { json, startMock, type Mock } from "../../../packages/runner/test/mock";
import { addUser, bearer, collection, importBytes, login, startHub, withSession, type Hub } from "./hub";

const SECRET = "sk-mcp-5b20e7";
const PASSWORD = "pa55-mcp-admin";
const SHARED = "sk-shared-91ac";
const KB64 = 64 * 1024;
const BLOCKED = "blocked: 169.254.169.254 is a private, loopback or link-local address (HUB_RUN_ALLOW lets it through)";

interface Step {
  name: string; status: string; durationMs: number; error?: string;
  assertions: { name: string; passed: boolean; error?: string }[];
  response?: { status: number; headers: { name: string; value: string }[]; body: string; truncated?: boolean; size?: number };
}
interface Run { status: string; error?: string; durationMs: number; steps: Step[] }

let hub: Hub;
let mock: Mock;
let token = "";

async function rpc(method: string, params: object = {}) {
  const res = await hub.raw(bearer(token, {
    method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method, params },
  }));
  expect(res.statusCode, res.body).toBe(200);
  return res.json().result;
}

/** run_notebook's answer; fails on a tool error. */
async function run(args: object): Promise<Run> {
  const result = await rpc("tools/call", { name: "run_notebook", arguments: { collection: "c", ...args } });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

/** The tool error's `{ error, status }`; fails when the notebook runs. */
async function refused(args: object): Promise<{ error: string; status: number }> {
  const result = await rpc("tools/call", { name: "run_notebook", arguments: { collection: "c", ...args } });
  expect(result.isError, JSON.stringify(result)).toBe(true);
  return JSON.parse(result.content[0].text);
}

const hits = (url: string) => mock.got.filter((g) => g.url === url).length;
const get = (name: string, path: string, tests: string[] = []) => notebook("request", name, { method: "GET", url: `{{baseUrl}}${path}` }, tests);
const status = (n: number) => `bee.test("status is ${n}", () => bee.expect(bee.response.status).toBe(${n}));`;
const step = (id: string, name: string, file: string, x: number, more: object = {}) => ({ id, type: "request", name, ref: `repo:${file}`, x, y: 0, ...more });

beforeAll(async () => {
  mock = await startMock({
    "/login": (_g, res) => json(res, 200, { id: 42 }),
    "/keyed": (g, res) => json(res, 200, { key: g.headers["x-api-key"], password: g.headers["x-password"], shared: g.headers["x-shared"] }, {
      "x-echo-key": String(g.headers["x-api-key"]), "x-echo-shared": String(g.headers["x-shared"]),
    }),
    // 80 001 bytes; the byte at 64 KB is inside a character.
    "/big": (_g, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end(`a${"é".repeat(40_000)}`); },
    // The cut at 64 KB goes through the secret.
    "/edge": (g, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("x".repeat(KB64 - 8) + String(g.headers["x-api-key"])); },
    "/hop": (_g, res) => { res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }); res.end(); },
    "/hang": () => {},
  });
  hub = await startHub(undefined, { run: { allow: "127.0.0.1/32", limits: { flowMs: 2000, requestMs: 3000 } } });
  await collection(hub.app);

  const keyed = [{ key: "X-Api-Key", value: "{{apiKey}}" }, { key: "X-Password", value: "{{password}}" }, { key: "X-Shared", value: "{{sharedKey}}" }];
  const files: Record<string, string> = {
    "env.json": notebook("env", "Mock", {
      vars: [{ key: "baseUrl", value: mock.origin }, { key: "apiKey", value: SECRET, secret: true }],
      profiles: [{ id: "admin", name: "Admin", vars: [{ key: "password", value: PASSWORD, secret: true }] }],
    }),
    "login.json": get("Login", "/login", [status(200)]),
    "user.json": get("User", "/users/{{steps.login.body.id}}", [status(200)]),
    "fail.json": get("Fail", "/fail", [status(200), status(201)]),
    "big.json": get("Big", "/big"),
    "hop.json": get("Hop", "/hop"),
    "hang.json": get("Hang", "/hang"),
    "metadata.json": notebook("request", "Metadata", { method: "GET", url: "http://169.254.169.254/latest/meta-data/" }),
    "keyed.json": notebook("request", "Keyed", { method: "GET", url: "{{baseUrl}}/keyed", headers: keyed },
      ['bee.test("the key is nope", () => bee.expect(bee.response.json().key).toBe("nope"));']),
    "edge.json": notebook("request", "Edge", { method: "GET", url: "{{baseUrl}}/edge", headers: keyed }),
    "not-a-url.json": notebook("request", "Not a URL", { method: "GET", url: "{{apiKey}} {{sharedKey}}" }),
    "flow.json": notebook("flow", "Login flow", {
      nodes: [
        step("n1", "login", "login.json", 0),
        { id: "n2", type: "script", name: "check", script: 'bee.test("has an id", () => bee.expect(bee.steps.login.body.id).toBe(42));', x: 200, y: 0 },
        step("n3", "user", "user.json", 400),
      ],
      edges: [{ from: "n1", to: "n2" }, { from: "n2", to: "n3" }],
    }),
    "blocked-flow.json": notebook("flow", "Blocked flow", {
      nodes: [step("n1", "login", "login.json", 0), step("n2", "hop", "hop.json", 200, { retry: { times: 3, delayMs: 1 } }), step("n3", "after", "user.json", 400)],
      edges: [{ from: "n1", to: "n2" }, { from: "n2", to: "n3" }],
    }),
    "slow-flow.json": notebook("flow", "Slow flow", {
      nodes: [step("n1", "login", "login.json", 0), step("n2", "hang", "hang.json", 200), step("n3", "after", "user.json", 400)],
      edges: [{ from: "n1", to: "n2" }, { from: "n2", to: "n3" }],
    }),
  };
  for (const [file, text] of Object.entries(files)) {
    const res = await importBytes(hub.app, file, text);
    if (res.statusCode !== 201) throw new Error(`${file}: ${res.body}`);
  }
  const shared = await hub.app.inject({ method: "PUT", url: "/api/workspaces/w/env/shared/sharedKey", payload: { value: SHARED, secret: true } });
  if (shared.statusCode !== 200) throw new Error(shared.body);

  const user = await addUser(hub, "viewer@hub.test", "viewer");
  const session = await login(hub.raw, user.email, user.password);
  const made = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "viewer" } }));
  if (made.statusCode !== 201) throw new Error(made.body);
  token = made.json().token;
});
afterAll(async () => {
  await hub?.close();
  await mock?.close();
});

describe("US-H4.5/AC1 run_notebook", () => {
  it("is offered to a viewer, who may run on the route too", async () => {
    const { tools } = await rpc("tools/list");
    expect(tools.map((t: { name: string }) => t.name)).toContain("run_notebook");
  });

  it("a passing flow: each step's name, status, duration, assertions and response", async () => {
    const r = await run({ notebook: "flow.json", env: "env.json" });
    expect(r).toMatchObject({ status: "ok", durationMs: expect.any(Number) });
    expect(r.error).toBeUndefined();
    expect(r.steps).toEqual([
      {
        name: "login", status: "ok", durationMs: expect.any(Number), assertions: [{ name: "status is 200", passed: true }],
        response: { status: 200, headers: expect.arrayContaining([{ name: "content-type", value: "application/json" }]), body: '{"id":42}' },
      },
      { name: "check", status: "ok", durationMs: expect.any(Number), assertions: [{ name: "has an id", passed: true }] },
      expect.objectContaining({ name: "user", status: "ok", assertions: [{ name: "status is 200", passed: true }] }),
    ]);
    expect(hits("/users/42")).toBe(1);
  });

  it("a failed assertion is a failed run with its reason, not a tool error", async () => {
    const r = await run({ notebook: "fail.json", env: "env.json" });
    expect(r).toMatchObject({ status: "failed", error: "1 of 2 tests failed" });
    expect(r.steps[0]).toMatchObject({
      status: "failed", response: { status: 200 },
      assertions: [{ name: "status is 200", passed: true }, { name: "status is 201", passed: false, error: expect.any(String) }],
    });
  });

  it("cuts a body at 64 KB, between two characters, and says so", async () => {
    const r = await run({ notebook: "big.json", env: "env.json" });
    const { response } = r.steps[0]!;
    expect(response).toMatchObject({ truncated: true, size: 80_001 });
    expect(response!.body).toBe(`a${"é".repeat(32_767)}`);
    expect(Buffer.byteLength(response!.body)).toBeLessThanOrEqual(KB64);
  });

  it("runs a request with changes for this run only", async () => {
    const read = () => rpc("tools/call", { name: "read_notebook", arguments: { collection: "c", file: "login.json" } });
    const before = await read();
    const r = await run({ notebook: "login.json", env: "env.json", request: { method: "POST", url: "{{baseUrl}}/changed" } });
    expect(r.status).toBe("ok");
    expect(mock.got.at(-1)).toMatchObject({ method: "POST", url: "/changed" });
    expect(await read()).toEqual(before);
  });

  it("refuses what it can't run, as the route does", async () => {
    const sent = mock.got.length;
    expect(await refused({ notebook: "nope.json" })).toEqual({ error: "not found", status: 404 });
    expect(await refused({ notebook: "login.json", workspace: "other" })).toEqual({ error: "not found", status: 404 });
    expect(await refused({ notebook: "login.json", profile: "admin" })).toEqual({ error: "profile needs an env", status: 400 });
    expect((await refused({ notebook: "login.json", env: "env.json", profile: "nope" })).status).toBe(422);
    expect((await refused({ notebook: "env.json" })).status).toBe(422);
    expect((await refused({ notebook: "flow.json", env: "env.json", request: { url: "{{baseUrl}}/x" } })).status).toBe(422);
    // A script isn't one of the fields a run may change.
    expect((await refused({ notebook: "login.json", env: "env.json", request: { pre: "1" } })).status).toBe(400);
    expect(mock.got.length).toBe(sent);
  });
});

describe("US-H4.5/AC2 secrets", () => {
  const none = (r: Run) => {
    for (const value of [SECRET, PASSWORD, SHARED]) expect(JSON.stringify(r)).not.toContain(value);
  };

  it("the env's, its profile's and the workspace's secrets reach the API and come back masked", async () => {
    const r = await run({ notebook: "keyed.json", env: "env.json", profile: "admin" });
    expect(mock.got.at(-1)!.headers).toMatchObject({ "x-api-key": SECRET, "x-password": PASSWORD, "x-shared": SHARED });
    const [s] = r.steps;
    expect(JSON.parse(s!.response!.body)).toEqual({ key: "••••", password: "••••", shared: "••••" });
    expect(s!.response!.headers).toEqual(expect.arrayContaining([{ name: "x-echo-key", value: "••••" }, { name: "x-echo-shared", value: "••••" }]));
    // The failed assertion's message holds the key the server got.
    expect(s!.assertions[0]).toMatchObject({ passed: false, error: expect.stringContaining("••••") });
    none(r);
  });

  it("masks them in an error", async () => {
    const r = await run({ notebook: "not-a-url.json", env: "env.json" });
    expect(r.status).toBe("failed");
    expect(r.error).toContain("••••");
    expect(r.steps[0]!.error).toContain("••••");
    none(r);
  });

  it("a secret where the body is cut leaves no part of it", async () => {
    const r = await run({ notebook: "edge.json", env: "env.json", profile: "admin" });
    const { body, truncated } = r.steps[0]!.response!;
    expect(truncated).toBe(true);
    expect(body).toMatch(/^x+•+$/);
    none(r);
  });
});

describe("US-H4.5/AC3 the SSRF allowlist", () => {
  it("a blocked address fails the step with the allowlist message", async () => {
    const r = await run({ notebook: "metadata.json" });
    expect(r).toMatchObject({ status: "failed", error: BLOCKED });
    expect(r.steps).toHaveLength(1);
    expect(r.steps[0]).toMatchObject({ name: "Metadata", status: "failed", error: BLOCKED });
    expect(r.steps[0]!.response).toBeUndefined();
  });

  it("fails only that step of a flow, and doesn't try it again even when the step is set to retry", async () => {
    const before = hits("/hop");
    const r = await run({ notebook: "blocked-flow.json", env: "env.json" });
    expect(r).toMatchObject({ status: "failed", error: `hop: ${BLOCKED}` });
    expect(r.steps.map((s) => [s.name, s.status])).toEqual([["login", "ok"], ["hop", "failed"], ["after", "skipped"]]);
    expect(r.steps[1]!.error).toBe(BLOCKED);
    expect(hits("/hop")).toBe(before + 1);
  });
});

describe("US-H4.5/AC4 the time limit", () => {
  it("a flow over it returns the steps that finished and the timeout error", async () => {
    const error = "the flow went over its time limit (2 s)";
    const r = await run({ notebook: "slow-flow.json", env: "env.json" });
    expect(r).toMatchObject({ status: "failed", error });
    expect(r.steps[0]).toMatchObject({ name: "login", status: "ok", assertions: [{ passed: true }], response: { status: 200, body: '{"id":42}' } });
    expect(r.steps[1]).toMatchObject({ name: "hang", status: "failed", error });
    expect(r.steps[2]).toMatchObject({ name: "after", status: "skipped", error });
  });

  it("a request over it returns the timeout error", async () => {
    const error = "the request went over its time limit (3 s)";
    const r = await run({ notebook: "hang.json", env: "env.json" });
    expect(r).toMatchObject({ status: "failed", error, steps: [{ name: "Hang", status: "failed", error }] });
  });
});
