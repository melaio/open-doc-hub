// SCR-BEEPOST-TOOL on the hub: API-RUN-START with a request's unsaved changes, and HUB_ENV_SETUP_ROLE — who saves,
// imports or deletes an env notebook and sets or reveals its secrets.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { envSetupRoleOf, type Role } from "../src/auth/roles";
import { configFromEnv } from "../src/config";
import { addUser, collection, importBytes, login, NB, startHub, withSession, type Hub, type Send } from "./hub";

const ROLES: Role[] = ["viewer", "editor", "owner"];
const notebook = (kind: "request" | "flow" | "env", name: string, data: unknown) =>
  JSON.stringify({ format: "melaio.notebook", version: 1, kind, name, cells: [{ kind: "beepost", variant: kind, data }] });

const urls: string[] = [];
let server: Server;
let origin = "";
let hub: Hub;
const as = {} as Record<Role, Send>;
const versions: Record<string, string> = {};

async function imported(file: string, bytes: string): Promise<void> {
  const res = await importBytes(hub.app, file, bytes);
  if (res.statusCode !== 201) throw new Error(res.body);
  versions[file] = res.json().version;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    urls.push(req.url ?? "");
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hub = await startHub(undefined, { run: { allow: "127.0.0.1/32" }, envSetupRole: "owner" });
  await collection(hub.app);
  await imported("ping.json", notebook("request", "Ping", { method: "GET", url: `${origin}/saved` }));
  await imported("flow.json", notebook("flow", "Flow", { nodes: [], edges: [] }));
  await imported("env.json", notebook("env", "Env", { vars: [{ key: "baseUrl", value: origin }] }));
  for (const role of ROLES) {
    const user = await addUser(hub, `${role}@hub.test`, role);
    const session = await login(hub.raw, user.email, user.password);
    as[role] = (o) => hub.raw(withSession(session, o));
  }
});
afterAll(async () => {
  await hub.close();
  await new Promise((resolve) => server.close(resolve));
});

const run = (role: Role, payload: Record<string, unknown>) => as[role]({ method: "POST", url: `${NB}/run`, payload });
const save = (role: Role, file: string, bytes: string) =>
  as[role]({ method: "PUT", url: `${NB}/notebooks/${file}`, headers: { "content-type": "application/json", "if-match": `"${versions[file]}"` }, payload: bytes });

describe("API-RUN-START with a request's unsaved changes", () => {
  it("runs the changed URL for a viewer, never the change's scripts", async () => {
    const res = await run("viewer", {
      notebook: "ping.json",
      request: { url: `${origin}/draft`, pre: "throw new Error('ran')", post: 'bee.test("x", () => { throw new Error("ran"); });' },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ state: "ok", steps: [{ tests: [] }] });
    expect(urls.at(-1)).toBe("/draft");
  });

  it("runs the saved request without one", async () => {
    const res = await run("viewer", { notebook: "ping.json" });
    expect(res.statusCode, res.body).toBe(200);
    expect(urls.at(-1)).toBe("/saved");
  });

  it("refuses a change that isn't an object, and one to a flow", async () => {
    expect((await run("viewer", { notebook: "ping.json", request: "x" })).statusCode).toBe(400);
    expect((await run("viewer", { notebook: "flow.json", request: { url: "x" } })).statusCode).toBe(422);
  });
});

describe("HUB_ENV_SETUP_ROLE=owner", () => {
  it("lets an editor save a request but not an environment", async () => {
    const req = await save("editor", "ping.json", notebook("request", "Ping 2", { method: "GET", url: `${origin}/saved` }));
    expect(req.statusCode, req.body).toBe(200);
    versions["ping.json"] = req.json().version;
    const env = await save("editor", "env.json", notebook("env", "Env 2", { vars: [] }));
    expect(env.statusCode, env.body).toBe(403);
    expect(env.json().error).toMatch(/owner/);
  });

  it("refuses an editor turning a request into an environment, importing one or deleting one", async () => {
    expect((await save("editor", "ping.json", notebook("env", "Sneaky", { vars: [] }))).statusCode).toBe(403);
    const imp = await as.editor({ method: "POST", url: `${NB}/notebooks?file=new-env.json`, headers: { "content-type": "application/json" }, payload: notebook("env", "New", { vars: [] }) });
    expect(imp.statusCode, imp.body).toBe(403);
    expect((await as.editor({ method: "DELETE", url: `${NB}/notebooks/env.json` })).statusCode).toBe(403);
  });

  it("refuses an editor setting or revealing a secret", async () => {
    expect((await as.editor({ method: "PUT", url: `${NB}/secrets/env.json`, payload: { name: "apiKey", value: "k" } })).statusCode).toBe(403);
    expect((await as.editor({ method: "POST", url: `${NB}/reveal/env.json`, payload: { name: "apiKey" } })).statusCode).toBe(403);
  });

  it("lets the owner set the environment up", async () => {
    const res = await save("owner", "env.json", notebook("env", "Env 3", { vars: [{ key: "baseUrl", value: origin }] }));
    expect(res.statusCode, res.body).toBe(200);
    const secret = await as.owner({ method: "PUT", url: `${NB}/secrets/env.json`, payload: { name: "apiKey", value: "k" } });
    expect(secret.statusCode, secret.body).toBe(200);
  });

  it("tells the web UI the role (API-HUB-CONFIG)", async () => {
    expect((await as.viewer({ method: "GET", url: "/api/hub/config" })).json()).toMatchObject({ envSetupRole: "owner" });
  });
});

describe("HUB_ENV_SETUP_ROLE config", () => {
  it("is editor by default and takes editor or owner only", () => {
    expect(configFromEnv({}).envSetupRole).toBe("editor");
    expect(configFromEnv({ HUB_ENV_SETUP_ROLE: "Owner" }).envSetupRole).toBe("owner");
    expect(() => envSetupRoleOf("viewer")).toThrow(/editor or owner/);
  });
});
