// US-H3.1 — API-WORKSPACE-UPDATE, API-COLLECTION-UPDATE and API-WORKSPACE-TRANSFER: a rename moves the folder, the row
// and the search entries together (AC1, AC3, AC6), a refused rename changes nothing (AC2), and a transfer makes the
// member an owner and the caller an editor (AC4).
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addUser, collection, fixture, importBytes, login, NB, startHub, withSession, type Hub, type Send } from "./hub";

const NOTEBOOK = fixture("example-get.json");
const SPEC = "openapi: 3.0.3\ninfo:\n  title: Ping\n  version: \"1\"\npaths:\n  /ping:\n    get:\n      responses:\n        \"200\":\n          description: OK\n";

let hub: Hub;
let owner: Send;
let ownerId: string;

beforeEach(async () => {
  hub = await startHub();
  await collection(hub.app);
  expect((await importBytes(hub.app, "base.json", NOTEBOOK)).statusCode).toBe(201);
  expect((await importBytes(hub.app, "env.json", fixture("env/staging.json"))).statusCode).toBe(201);
  expect((await hub.app.inject({ method: "PUT", url: `${NB}/secrets/env.json`, payload: { name: "apiKey", value: "s3cret" } })).statusCode).toBe(200);
  expect((await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "api" } })).statusCode).toBe(201);
  expect((await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections/api/openapi/apply", payload: { text: SPEC } })).statusCode).toBe(200);
  ownerId = (await addUser(hub, "owner@hub.test", "owner")).id;
  const session = await login(hub.raw, "owner@hub.test", "owner@hub.test-password");
  owner = (o) => hub.raw(withSession(session, o));
});
afterEach(() => hub.close());

async function as(email: string, role?: "viewer" | "editor"): Promise<Send> {
  await addUser(hub, email, role);
  const session = await login(hub.raw, email, `${email}-password`);
  return (o) => hub.raw(withSession(session, o));
}

describe("US-H3.1 workspace settings", () => {
  it("AC1: an owner renames the workspace: its folder, row and search entries move together", async () => {
    const res = await owner({ method: "PATCH", url: "/api/workspaces/w", payload: { name: "team" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-WORKSPACE-UPDATE");
    expect(res.json()).toMatchObject({ name: "team", role: "owner" });
    const dirs = await readdir(hub.dataDir);
    expect(dirs).toContain("team");
    expect(dirs).not.toContain("w");
    const listed = (await owner({ method: "GET", url: "/api/workspaces" })).json().workspaces.map((w: { name: string }) => w.name);
    expect(listed).toEqual(["team"]);
    const found = (await owner({ method: "GET", url: "/api/search?q=echo" })).json();
    const hits = found.groups.flatMap((g: { hits: { workspace: string; url: string }[] }) => g.hits);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) {
      expect(h.workspace).toBe("team");
      expect(h.url.startsWith("/w/team/")).toBe(true);
    }
  });

  it("AC1: an editor or a viewer gets 403, a non-member 404", async () => {
    const callers: [Send, number][] = [
      [await as("ed@hub.test", "editor"), 403],
      [await as("vi@hub.test", "viewer"), 403],
      [await as("out@hub.test"), 404],
    ];
    for (const [send, want] of callers) {
      expect((await send({ method: "PATCH", url: "/api/workspaces/w", payload: { name: "taken-over" } })).statusCode).toBe(want);
      expect((await send({ method: "PATCH", url: NB, payload: { name: "taken-over" } })).statusCode).toBe(want);
    }
    expect(await readdir(hub.dataDir)).toContain("w");
  });

  it("AC2: a taken or invalid name answers 409 or 400 and changes nothing on disk or in the database", async () => {
    expect((await owner({ method: "POST", url: "/api/workspaces", payload: { name: "other" } })).statusCode).toBe(201);
    await mkdir(join(hub.dataDir, "stray"));
    const before = (await readdir(hub.dataDir)).sort();
    for (const [name, status] of [["other", 409], ["stray", 409], ["../evil", 400], ["", 400], [".hidden", 400], [42, 400]] as const) {
      const res = await owner({ method: "PATCH", url: "/api/workspaces/w", payload: { name } });
      expect(res.statusCode, `${String(name)}: ${res.body}`).toBe(status);
    }
    expect((await readdir(hub.dataDir)).sort()).toEqual(before);
    const listed = (await owner({ method: "GET", url: "/api/workspaces" })).json().workspaces.map((w: { name: string }) => w.name);
    expect(listed.sort()).toEqual(["other", "w"]);
    expect((await owner({ method: "GET", url: `${NB}/notebooks/base.json` })).statusCode).toBe(200);

    for (const [name, status] of [["api", 409], ["guides", 409], ["a/b", 400]] as const) {
      expect((await owner({ method: "PATCH", url: NB, payload: { name } })).statusCode, name).toBe(status);
    }
    expect((await readdir(join(hub.dataDir, "w"))).sort()).toEqual(expect.arrayContaining(["api", "c"]));
    expect((await owner({ method: "GET", url: `${NB}/notebooks/base.json` })).statusCode).toBe(200);
  });

  it("AC3: an owner renames a collection; its notebooks, env secrets and OpenAPI sync record stay attached", async () => {
    const res = await owner({ method: "PATCH", url: NB, payload: { name: "core" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-COLLECTION-UPDATE");
    expect(res.json()).toMatchObject({ workspace: "w", name: "core" });
    const core = "/api/workspaces/w/collections/core";
    expect((await owner({ method: "GET", url: `${core}/notebooks/base.json` })).statusCode).toBe(200);
    expect((await owner({ method: "GET", url: `${NB}/notebooks/base.json` })).statusCode).toBe(404);
    const revealed = await owner({ method: "POST", url: `${core}/reveal/env.json`, payload: { name: "apiKey" } });
    expect(revealed.statusCode, revealed.body).toBe(200);
    expect(revealed.json().value).toBe("s3cret");

    const api = await owner({ method: "PATCH", url: "/api/workspaces/w/collections/api", payload: { name: "payments" } });
    expect(api.statusCode, api.body).toBe(200);
    expect((await owner({ method: "GET", url: "/api/workspaces/w/collections/payments/apiref" })).statusCode).toBe(200);
    expect((await owner({ method: "GET", url: "/api/workspaces/w/collections/payments/apiref/openapi" })).statusCode).toBe(200);

    const found = (await owner({ method: "GET", url: "/api/search?q=echo" })).json();
    const notebooks = found.groups.find((g: { kind: string }) => g.kind === "notebook").hits as { collection?: string }[];
    expect(notebooks.length).toBeGreaterThan(0);
    for (const h of notebooks) expect(h.collection).toBe("core");
  });

  it("AC4: a transfer makes the member an owner and the caller an editor; a non-member target answers 400", async () => {
    const ann = await addUser(hub, "ann@hub.test", "viewer");
    const out = await addUser(hub, "out@hub.test");
    const transfer = (userId: unknown) => owner({ method: "POST", url: "/api/workspaces/w/transfer", payload: { userId } });
    expect((await transfer(out.id)).statusCode).toBe(400);
    expect((await transfer(ownerId)).statusCode).toBe(400);
    expect((await transfer(undefined)).statusCode).toBe(400);
    const res = await transfer(ann.id);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-WORKSPACE-TRANSFER");
    const roles = Object.fromEntries(res.json().members.map((m: { email: string; role: string }) => [m.email, m.role]));
    expect(roles).toMatchObject({ "ann@hub.test": "owner", "owner@hub.test": "editor" });
    expect(roles["out@hub.test"]).toBeUndefined();
    // The caller is an editor now: a second transfer is refused.
    expect((await transfer(ann.id)).statusCode).toBe(403);
  });

  it("AC6: after a rename the old URL answers 404 and the new one opens the same content", async () => {
    const before = await owner({ method: "GET", url: `${NB}/export/base.json` });
    expect(before.statusCode).toBe(200);
    expect((await owner({ method: "PATCH", url: "/api/workspaces/w", payload: { name: "team" } })).statusCode).toBe(200);
    expect((await owner({ method: "GET", url: `${NB}/export/base.json` })).statusCode).toBe(404);
    const after = await owner({ method: "GET", url: "/api/workspaces/team/collections/c/export/base.json" });
    expect(after.statusCode).toBe(200);
    expect(after.body).toBe(before.body);
  });
});
