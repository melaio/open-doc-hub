// US-H1.5/AC7: secret values that come back verbatim in a run's response headers or body are •••• for every role.
// With it, API-RUN-START itself (AC1 through the API: the env's secret values put in on the server; AC4: the guard),
// its error answers, and the HUB_RUN_* config.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import type { Role } from "../src/auth/roles";
import { configFromEnv } from "../src/config";
import { addUser, collection, importBytes, login, NB, SECRET_KEY, startHub, withSession, type Hub, type Session } from "./hub";

const ROLES: Role[] = ["viewer", "editor", "owner"];
const SECRET = "sk-mask-9f3a71";
const PASSWORD = "hunter2-admin";

interface Got { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: string }
const got: Got[] = [];
let server: Server;
let origin = "";
let hub: Hub;
const sessions: Partial<Record<Role, Session>> = {};

const notebook = (kind: "request" | "env", name: string, data: unknown, tests: string[] = []) => JSON.stringify({
  format: "melaio.notebook", version: 1, kind, name,
  cells: [{ kind: "beepost", variant: kind, data }, ...tests.map((text) => ({ kind: "test", text }))],
});

async function imported(file: string, bytes: string): Promise<Record<string, unknown>> {
  const res = await importBytes(hub.app, file, bytes);
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json();
}

const run = (role: Role, payload: unknown) =>
  hub.raw(withSession(sessions[role]!, { method: "POST", url: `${NB}/run`, payload: payload as Record<string, unknown> }));

beforeAll(async () => {
  // The mock API: echoes the request as JSON and the key it got in a header; /bin answers bytes holding the key.
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const g: Got = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") };
    got.push(g);
    const key = String(req.headers["x-api-key"] ?? "");
    if (g.url === "/bin") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(key), Buffer.from([0xff])]));
      return;
    }
    res.writeHead(200, { "content-type": "application/json", "x-echo-key": key });
    res.end(JSON.stringify(g));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  hub = await startHub(undefined, { run: { allow: "127.0.0.1/32" } }); // the SSRF check off for the mock's address only
  await collection(hub.app);
  const env = await imported("env.json", notebook("env", "Mock", {
    vars: [{ key: "baseUrl", value: origin }, { key: "apiKey", value: SECRET, secret: true }],
    profiles: [{ id: "admin", name: "Admin", vars: [{ key: "password", value: PASSWORD, secret: true }] }],
  }));
  if (env.secretsMoved !== 2) throw new Error(`secretsMoved: ${String(env.secretsMoved)}`);
  await imported("echo.json", notebook("request", "Echo", {
    method: "POST", url: "{{baseUrl}}/echo",
    headers: [{ key: "X-Api-Key", value: "{{apiKey}}" }],
    body: { mode: "json", text: '{"password": "{{password}}", "key": "{{apiKey}}"}', form: [] },
  }, ['bee.test("the server got the key", () => bee.expect(bee.response.json().headers["x-api-key"]).toBe("{{apiKey}}"));']));
  await imported("bin.json", notebook("request", "Bin", { method: "GET", url: "{{baseUrl}}/bin", headers: [{ key: "X-Api-Key", value: "{{apiKey}}" }] }));
  await imported("metadata.json", notebook("request", "Metadata", { method: "GET", url: "http://169.254.169.254/latest/meta-data/" }));
  for (const role of ROLES) {
    await addUser(hub, `${role}@hub.test`, role);
    sessions[role] = await login(hub.raw, `${role}@hub.test`, `${role}@hub.test-password`);
  }
});

afterAll(async () => {
  await hub?.close();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
});

describe("US-H1.5/AC7 secret values masked in a run's result", () => {
  it.each(ROLES)("%s: the secrets go to the API, and come back as •••• in the response's headers and body", async (role) => {
    const res = await run(role, { notebook: "echo.json", env: "env.json", profile: "admin" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-RUN-START");
    // put in on the server (AC1)
    const sent = got.at(-1)!;
    expect(sent.headers["x-api-key"]).toBe(SECRET);
    expect(JSON.parse(sent.body)).toEqual({ password: PASSWORD, key: SECRET });
    // masked in what the caller gets (AC7)
    const r = res.json();
    expect(r).toMatchObject({ kind: "request", state: "ok" });
    const [s] = r.steps;
    expect(s.res.status).toBe(200);
    expect(s.res.headers).toContainEqual({ name: "x-echo-key", value: "••••" });
    expect(JSON.parse(s.res.body)).toMatchObject({ headers: { "x-api-key": "••••" }, body: '{"password": "••••", "key": "••••"}' });
    expect(s.req.headers).toContainEqual({ name: "X-Api-Key", value: "••••" });
    expect(s.req.body).toBe('{"password": "••••", "key": "••••"}');
    expect(s.tests).toEqual([{ name: "the server got the key", ok: true }]);
    expect(typeof s.res.timeMs).toBe("number");
    expect(res.body).not.toContain(SECRET);
    expect(res.body).not.toContain(PASSWORD);
  });

  it("masks a body that isn't text in its bytes", async () => {
    const res = await run("viewer", { notebook: "bin.json", env: "env.json" });
    expect(res.statusCode).toBe(200);
    const s = res.json().steps[0];
    expect(s.res.base64).toBe(true);
    const bytes = Buffer.from(s.res.body, "base64");
    expect(bytes.includes(Buffer.from(SECRET))).toBe(false);
    expect(bytes.includes(Buffer.from("••••"))).toBe(true);
    expect(res.body).not.toContain(SECRET);
  });
});

describe("US-H1.5 API-RUN-START", () => {
  it("blocks the metadata address through the API (AC4)", async () => {
    const res = await run("viewer", { notebook: "metadata.json" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      state: "failed",
      error: "blocked: 169.254.169.254 is a private, loopback or link-local address (HUB_RUN_ALLOW lets it through)",
    });
  });

  it("answers 400, 404 and 422 for what it can't run", async () => {
    expect((await run("viewer", {})).json()).toEqual({ error: "notebook is required" });
    expect((await run("viewer", { notebook: "echo.json", profile: "admin" })).statusCode).toBe(400);
    expect((await run("viewer", { notebook: "nope.json" })).statusCode).toBe(404);
    const env = await run("viewer", { notebook: "env.json" });
    expect(env.statusCode).toBe(422);
    expect(env.json().error).toBe("env.json is an environment: run a request or a flow");
    const profile = await run("viewer", { notebook: "echo.json", env: "env.json", profile: "nope" });
    expect(profile.statusCode).toBe(422);
    expect(profile.json().error).toBe("the environment has no profile “nope”");
    const notEnv = await run("viewer", { notebook: "echo.json", env: "bin.json" });
    expect(notEnv.statusCode).toBe(422);
  });
});

describe("US-H1.5/AC5, AC8 HUB_RUN_* config", () => {
  it("reads HUB_RUN_ALLOW, HUB_RUN_DENY_PUBLIC and the limits from env vars", () => {
    expect(configFromEnv({
      HUB_RUN_ALLOW: "10.0.0.0/8,api.internal", HUB_RUN_DENY_PUBLIC: "true",
      HUB_RUN_TIMEOUT_MS: "1000", HUB_RUN_FLOW_TIMEOUT_MS: "2000", HUB_RUN_MAX_BODY_BYTES: "4096", HUB_RUN_SCRIPT_TIMEOUT_MS: "300",
    })).toMatchObject({
      runAllow: "10.0.0.0/8,api.internal", runDenyPublic: true,
      runLimits: { requestMs: 1000, flowMs: 2000, bodyBytes: 4096, scriptMs: 300 },
    });
    expect(configFromEnv({})).toMatchObject({
      runAllow: undefined, runDenyPublic: false,
      runLimits: { requestMs: 30_000, flowMs: 300_000, bodyBytes: 5 * 1024 * 1024, scriptMs: 5000 },
    });
  });

  it("refuses to start with an invalid HUB_RUN_ALLOW", async () => {
    await expect(buildApp({ dataDir: join(tmpdir(), "beepost-hub-never"), secretKey: SECRET_KEY, run: { allow: "10.0.0.0/99" } }))
      .rejects.toThrow("HUB_RUN_ALLOW: “10.0.0.0/99” is not a valid CIDR");
  });
});
