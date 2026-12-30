// US-H3.6 — workspace-shared env: API-WSENV-SET/LIST/DELETE (AC1, AC2), and API-RUN-START taking a name from the
// workspace when the env and profile don't define it, the env winning on the same name (AC3), with no env too, the
// shared secret masked in the result (AC4). Runs go to a local mock API.
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, collection, importBytes, login, NB, startHub, withSession, type Hub, type Send } from "./hub";

const SHARED = "sk-shared-77c1";
const WS = "/api/workspaces/w/env/shared";

const got: IncomingHttpHeaders[] = [];
let server: Server;
let origin = "";
let hub: Hub;
let editor: Send;
let viewer: Send;

const notebook = (kind: "request" | "env", name: string, data: unknown) =>
  JSON.stringify({ format: "melaio.notebook", version: 1, kind, name, cells: [{ kind: "beepost", variant: kind, data }] });

async function imported(file: string, bytes: string): Promise<void> {
  const res = await importBytes(hub.app, file, bytes);
  if (res.statusCode !== 201) throw new Error(res.body);
}

async function as(email: string, role: "viewer" | "editor"): Promise<Send> {
  await addUser(hub, email, role);
  const session = await login(hub.raw, email, `${email}-password`);
  return (o) => hub.raw(withSession(session, o));
}

beforeAll(async () => {
  // The mock API echoes the key and region it got.
  server = createServer((req, res) => {
    got.push(req.headers);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ key: req.headers["x-api-key"] ?? null, region: req.headers["x-region"] ?? null }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hub = await startHub(undefined, { run: { allow: "127.0.0.1/32" } });
  await collection(hub.app);
  await imported("env.json", notebook("env", "Mock", { vars: [{ key: "baseUrl", value: origin }, { key: "region", value: "eu" }] }));
  await imported("call.json", notebook("request", "Call", {
    method: "GET", url: "{{baseUrl}}/x", headers: [{ key: "X-Api-Key", value: "{{apiKey}}" }, { key: "X-Region", value: "{{region}}" }],
  }));
  await imported("bare.json", notebook("request", "Bare", { method: "GET", url: "{{host}}/x", headers: [{ key: "X-Api-Key", value: "{{apiKey}}" }] }));
  editor = await as("ed@hub.test", "editor");
  viewer = await as("vi@hub.test", "viewer");
});
afterAll(async () => {
  await hub.close();
  await new Promise((resolve) => server.close(resolve));
});

describe("US-H3.6 workspace-shared env", () => {
  it("AC1: an editor stores workspace variables; a secret one is sealed and never listed with its value", async () => {
    const set = await editor({ method: "PUT", url: `${WS}/apiKey`, payload: { value: SHARED, secret: true } });
    expect(set.statusCode, set.body).toBe(200);
    expect(set.headers["x-api-id"]).toBe("API-WSENV-SET");
    expect(set.body).not.toContain(SHARED);
    expect((await editor({ method: "PUT", url: `${WS}/region`, payload: { value: "us", secret: false } })).statusCode).toBe(200);
    expect((await editor({ method: "PUT", url: `${WS}/host`, payload: { value: origin } })).statusCode).toBe(200);
    const list = await viewer({ method: "GET", url: WS });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.headers["x-api-id"]).toBe("API-WSENV-LIST");
    expect(list.json().variables).toEqual([
      { name: "apiKey", secret: true, set: true },
      { name: "host", secret: false, set: true, value: origin },
      { name: "region", secret: false, set: true, value: "us" },
    ]);
    expect(list.body).not.toContain(SHARED);
    const { db, t } = hub.app.store.database;
    expect(JSON.stringify(await db.select().from(t.workspaceEnv))).not.toContain(SHARED);
    expect((await editor({ method: "PUT", url: `${WS}/apiKey`, payload: { value: 42 } })).statusCode).toBe(400);
    expect((await editor({ method: "PUT", url: `${WS}/apiKey`, payload: { value: "x", secret: "yes" } })).statusCode).toBe(400);
  });

  it("AC2: an editor deletes a workspace variable; viewers get 403 on set and delete", async () => {
    expect((await viewer({ method: "PUT", url: `${WS}/tmp`, payload: { value: "x" } })).statusCode).toBe(403);
    expect((await editor({ method: "PUT", url: `${WS}/tmp`, payload: { value: "x" } })).statusCode).toBe(200);
    expect((await viewer({ method: "DELETE", url: `${WS}/tmp` })).statusCode).toBe(403);
    const res = await editor({ method: "DELETE", url: `${WS}/tmp` });
    expect(res.statusCode, res.body).toBe(204);
    expect(res.headers["x-api-id"]).toBe("API-WSENV-DELETE");
    expect((await editor({ method: "DELETE", url: `${WS}/tmp` })).statusCode).toBe(404);
    const names = (await viewer({ method: "GET", url: WS })).json().variables.map((v: { name: string }) => v.name);
    expect(names).not.toContain("tmp");
  });

  it("AC3: a run takes a name from the workspace when the env doesn't define it; the env wins on the same name", async () => {
    const before = got.length;
    const res = await viewer({ method: "POST", url: `${NB}/run`, payload: { notebook: "call.json", env: "env.json" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(got.length).toBe(before + 1);
    expect(got.at(-1)!["x-api-key"]).toBe(SHARED);
    expect(got.at(-1)!["x-region"]).toBe("eu");
  });

  it("AC4: with no env the run still gets the workspace variables, and their secret values are masked", async () => {
    const before = got.length;
    const res = await viewer({ method: "POST", url: `${NB}/run`, payload: { notebook: "bare.json" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(got.length).toBe(before + 1);
    expect(got.at(-1)!["x-api-key"]).toBe(SHARED);
    expect(res.body).not.toContain(SHARED);
  });
});
