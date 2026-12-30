// US-H3.2 — the trash: API-WORKSPACE-DELETE and API-COLLECTION-DELETE move the folder to .trash/<id> and hide the item
// from the API and search (AC1, AC2); API-TRASH-LIST, API-TRASH-RESTORE and API-TRASH-PURGE (AC3–AC5); what is older
// than HUB_TRASH_DAYS goes with the daily job and at start-up (AC5).
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addUser, collection, fixture, importBytes, login, NB, startHub, withSession, type Hub, type Send } from "./hub";

const DAY = 24 * 60 * 60 * 1000;

interface Item { id: string; kind: string; name: string; workspace: string; deletedAt: string; purgeAt: string }

let hub: Hub;
let owner: Send;
let editor: Send;
const admin: Send = (o) => hub.app.inject(o);

async function as(email: string, role?: "viewer" | "editor" | "owner"): Promise<Send> {
  await addUser(hub, email, role);
  const session = await login(hub.raw, email, `${email}-password`);
  return (o) => hub.raw(withSession(session, o));
}

beforeEach(async () => {
  hub = await startHub();
  await collection(hub.app);
  expect((await importBytes(hub.app, "base.json", fixture("example-get.json"))).statusCode).toBe(201);
  expect((await importBytes(hub.app, "env.json", fixture("env/staging.json"))).statusCode).toBe(201);
  expect((await hub.app.inject({ method: "PUT", url: `${NB}/secrets/env.json`, payload: { name: "apiKey", value: "s3cret" } })).statusCode).toBe(200);
  owner = await as("owner@hub.test", "owner");
  editor = await as("ed@hub.test", "editor");
});
afterEach(() => hub.close());

const trash = async (send: Send) => (await send({ method: "GET", url: "/api/trash" })).json().items as Item[];
const hits = async (send: Send, kind: "guide" | "endpoint" | "notebook", q: string) => {
  const found = (await send({ method: "GET", url: `/api/search?q=${q}` })).json();
  return (found.groups.find((g: { kind: string }) => g.kind === kind)?.hits ?? []) as unknown[];
};
const notebookHits = (send: Send) => hits(send, "notebook", "echo");
const reveal = (send: Send, col = "c", ws = "w") =>
  send({ method: "POST", url: `/api/workspaces/${ws}/collections/${col}/reveal/env.json`, payload: { name: "apiKey" } });

const SPEC = `openapi: 3.0.3
info: { title: Refunds API, version: 1.0.0 }
servers: [{ url: "https://api.test" }]
paths:
  /refunds:
    post:
      summary: Create a refund
      responses: { "201": { description: Created } }
`;
const apiref = (send: Send) => send({ method: "GET", url: `${NB}/apiref` });

/** An API reference in w/c and a guide in w, both open to the owner and found by a search for "refund". */
async function documented(): Promise<void> {
  const applied = await admin({ method: "POST", url: `${NB}/openapi/apply`, payload: { text: SPEC } });
  expect(applied.statusCode, applied.body).toBe(200);
  const guide = await admin({ method: "PUT", url: "/api/workspaces/w/guides/refunds", headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: "---\ntitle: Refund guide\n---\n## Refund a payment\n" });
  expect(guide.statusCode, guide.body).toBe(201);
  expect((await apiref(owner)).statusCode).toBe(200);
  expect((await hits(owner, "endpoint", "refund")).length).toBeGreaterThan(0);
  expect((await hits(owner, "guide", "refund")).length).toBeGreaterThan(0);
}

describe("US-H3.2 trash", () => {
  it("AC1: an owner deletes a collection to the trash; editors get 403; its notebooks leave the API and search", async () => {
    expect((await notebookHits(owner)).length).toBeGreaterThan(0);
    expect((await editor({ method: "DELETE", url: NB })).statusCode).toBe(403);
    const res = await owner({ method: "DELETE", url: NB });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-COLLECTION-DELETE");
    expect(res.json()).toMatchObject({ kind: "collection", name: "c", workspace: "w" });
    const { id } = res.json();
    expect(await readdir(join(hub.dataDir, "w"))).not.toContain("c");
    expect(await readdir(join(hub.dataDir, ".trash"))).toContain(id);
    expect((await owner({ method: "GET", url: `${NB}/notebooks/base.json` })).statusCode).toBe(404);
    expect((await owner({ method: "GET", url: "/api/workspaces/w/collections" })).json().collections).toEqual([]);
    expect(await notebookHits(owner)).toEqual([]);
  });

  it("AC1: an owner deletes the workspace; its guides and notebooks answer 404 to everyone and leave search", async () => {
    const guide = await admin({ method: "PUT", url: "/api/workspaces/w/guides/base", headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: "---\ntitle: Base\n---\n## Hello\n" });
    expect(guide.statusCode, guide.body).toBe(201);
    expect((await editor({ method: "DELETE", url: "/api/workspaces/w" })).statusCode).toBe(403);
    const res = await owner({ method: "DELETE", url: "/api/workspaces/w" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-WORKSPACE-DELETE");
    expect(await readdir(hub.dataDir)).not.toContain("w");
    for (const send of [owner, editor, admin]) {
      expect((await send({ method: "GET", url: "/api/workspaces/w/guides/base" })).statusCode).toBe(404);
      expect((await send({ method: "GET", url: `${NB}/notebooks/base.json` })).statusCode).toBe(404);
    }
    expect((await owner({ method: "GET", url: "/api/workspaces" })).json().workspaces).toEqual([]);
    expect(await notebookHits(admin)).toEqual([]);
  });

  it("AC1: a deleted collection's API reference answers 404 and its endpoints leave search; the workspace's guides stay", async () => {
    await documented();
    expect((await owner({ method: "DELETE", url: NB })).statusCode).toBe(200);
    expect((await apiref(owner)).statusCode).toBe(404);
    expect(await hits(owner, "endpoint", "refund")).toEqual([]);
    expect((await hits(owner, "guide", "refund")).length).toBeGreaterThan(0);
  });

  it("AC1: a deleted workspace's API reference answers 404; its guides and endpoints leave search", async () => {
    await documented();
    expect((await owner({ method: "DELETE", url: "/api/workspaces/w" })).statusCode).toBe(200);
    // The admin sees every workspace, so an empty answer is the trash's doing, not a lost membership.
    for (const send of [owner, admin]) {
      expect((await apiref(send)).statusCode).toBe(404);
      expect(await hits(send, "endpoint", "refund")).toEqual([]);
      expect(await hits(send, "guide", "refund")).toEqual([]);
    }
  });

  it("AC2: a trashed collection's secrets stay sealed but can't be revealed or run; a restore brings them back", async () => {
    expect((await reveal(owner)).json().value).toBe("s3cret");
    const { id } = (await owner({ method: "DELETE", url: NB })).json();
    expect((await reveal(owner)).statusCode).toBe(404);
    expect((await owner({ method: "POST", url: `${NB}/run`, payload: { notebook: "base.json", env: "env.json" } })).statusCode).toBe(404);
    const { db, t } = hub.app.store.database;
    const rows = await db.select().from(t.envSecrets);
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain("s3cret");
    expect((await owner({ method: "POST", url: `/api/trash/${id}/restore` })).statusCode).toBe(200);
    expect((await reveal(owner)).json().value).toBe("s3cret");
    expect((await notebookHits(owner)).length).toBeGreaterThan(0);
  });

  it("AC3: owners see their trashed collections and workspaces, with deletion and purge dates; an admin sees all", async () => {
    expect((await owner({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "old" } })).statusCode).toBe(201);
    const col = (await owner({ method: "DELETE", url: "/api/workspaces/w/collections/old" })).json();
    const items = await trash(owner);
    expect(items).toEqual([{ id: col.id, kind: "collection", name: "old", workspace: "w", deletedAt: expect.any(String), purgeAt: expect.any(String) }]);
    expect(Date.parse(items[0]!.purgeAt) - Date.parse(items[0]!.deletedAt)).toBe(30 * DAY);
    expect(await trash(editor)).toEqual([]);

    const me = await as("me@hub.test");
    expect((await me({ method: "POST", url: "/api/workspaces", payload: { name: "mine" } })).statusCode).toBe(201);
    const ws = (await me({ method: "DELETE", url: "/api/workspaces/mine" })).json();
    expect((await trash(me)).map((i) => i.id)).toEqual([ws.id]);
    expect((await trash(owner)).map((i) => i.id)).toEqual([col.id]);
    const res = await admin({ method: "GET", url: "/api/trash" });
    expect(res.headers["x-api-id"]).toBe("API-TRASH-LIST");
    expect(res.json().items.map((i: Item) => i.id).sort()).toEqual([col.id, ws.id].sort());
  });

  it("AC4: a restore puts the item back unchanged; a taken name answers 409 until another one is sent", async () => {
    const col = (await owner({ method: "DELETE", url: NB })).json();
    expect((await owner({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "c" } })).statusCode).toBe(201);
    const taken = await owner({ method: "POST", url: `/api/trash/${col.id}/restore` });
    expect(taken.statusCode, taken.body).toBe(409);
    expect(taken.json().name).toBe("c");
    const res = await owner({ method: "POST", url: `/api/trash/${col.id}/restore`, payload: { name: "c2" } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-TRASH-RESTORE");
    expect((await owner({ method: "GET", url: "/api/workspaces/w/collections/c2/notebooks/base.json" })).statusCode).toBe(200);
    expect((await reveal(owner, "c2")).json().value).toBe("s3cret");

    const ws = (await owner({ method: "DELETE", url: "/api/workspaces/w" })).json();
    expect((await owner({ method: "POST", url: "/api/workspaces", payload: { name: "w" } })).statusCode).toBe(201);
    expect((await owner({ method: "POST", url: `/api/trash/${ws.id}/restore` })).statusCode).toBe(409);
    expect((await editor({ method: "POST", url: `/api/trash/${ws.id}/restore`, payload: { name: "w-old" } })).statusCode).toBe(404);
    expect((await owner({ method: "POST", url: `/api/trash/${ws.id}/restore`, payload: { name: "w-old" } })).statusCode).toBe(200);
    expect((await reveal(owner, "c2", "w-old")).json().value).toBe("s3cret");
    expect((await editor({ method: "GET", url: "/api/workspaces/w-old/collections/c2/notebooks/base.json" })).statusCode).toBe(200);
  });

  it("AC5: Delete forever purges at once for an owner: folder, rows and secrets are gone", async () => {
    const col = (await owner({ method: "DELETE", url: NB })).json();
    expect((await editor({ method: "DELETE", url: `/api/trash/${col.id}` })).statusCode).toBe(404);
    const res = await owner({ method: "DELETE", url: `/api/trash/${col.id}` });
    expect(res.statusCode, res.body).toBe(204);
    expect(res.headers["x-api-id"]).toBe("API-TRASH-PURGE");
    expect(await readdir(join(hub.dataDir, ".trash"))).not.toContain(col.id);
    expect(await trash(owner)).toEqual([]);
    const { db, t } = hub.app.store.database;
    expect(await db.select().from(t.envSecrets)).toEqual([]);
    expect(await db.select().from(t.collections)).toEqual([]);
    expect((await owner({ method: "POST", url: `/api/trash/${col.id}/restore` })).statusCode).toBe(404);
  });

  it("AC5: items older than HUB_TRASH_DAYS go with the daily job and at start-up", async () => {
    const col = (await owner({ method: "DELETE", url: NB })).json();
    expect(await hub.app.store.purgeExpired(Date.now() + 29 * DAY)).toBe(0);
    expect(await hub.app.store.purgeExpired(Date.now() + 31 * DAY)).toBe(1);
    expect(await trash(owner)).toEqual([]);
    expect(await readdir(join(hub.dataDir, ".trash"))).not.toContain(col.id);

    const ws = (await owner({ method: "DELETE", url: "/api/workspaces/w" })).json();
    await hub.app.close();
    hub = await startHub(hub.dataDir, { keepDatabase: true, trashDays: 0 });
    expect(await readdir(join(hub.dataDir, ".trash"))).not.toContain(ws.id);
    expect((await admin({ method: "GET", url: "/api/trash" })).json().items).toEqual([]);
    expect(await hub.app.store.purgeExpired()).toBe(0);
  });
});
