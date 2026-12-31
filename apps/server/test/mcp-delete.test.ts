// US-H4.6 — delete_notebook, delete_guide and the routes they wrap move to the trash (AC1, AC2); the trash shows notebooks
// and guides to editors and owners and puts them back (AC3); a trashed one is gone everywhere and purged in time (AC4).
// UC-004/AC4 (H15.2): delete_guide in a folder limited to groups.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROLES, type Role } from "../src/auth/roles";
import { addUser, bearer, collection, fixture, importBytes, login, NB, sha256, startHub, withSession, type Hub, type Send } from "./hub";

const DAY = 24 * 60 * 60 * 1000;
const STALE = "0".repeat(64);
const GUIDES = "/api/workspaces/w/guides";
const GUIDE = "---\ntitle: Zebrafish\n---\nAll about the zebrafish.\n";
const ENV_VALUE = "sk-staging-123";

interface Item {
  id: string; kind: string; name: string; workspace: string; path?: string; collection?: string;
  deletedBy?: { email: string } | null; deletedAt: string; purgeAt: string; canPurge?: boolean;
}

let hub: Hub;
let as: Record<Role, Send>;
/** One token per role, and UC-004/AC4's editor token of the owner. */
type Caller = Role | "owner as editor";
let tokens: Record<Caller, string>;
const admin: Send = (o) => hub.app.inject(o);

async function ok(res: ReturnType<Send>, code = 200) {
  const r = await res;
  expect(r.statusCode, r.body).toBe(code);
  return r;
}

async function rpc(role: Caller, method: string, params: object = {}) {
  const res = await ok(hub.raw(bearer(tokens[role], {
    method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method, params },
  })));
  return res.json().result;
}

/** The tool's JSON answer; fails on a tool error. */
async function call(role: Caller, name: string, args: object) {
  const result = await rpc(role, "tools/call", { name, arguments: args });
  expect(result.isError, JSON.stringify(result)).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

/** The tool error's `{ error, status, … }`; fails when the call succeeds. */
async function refused(role: Caller, name: string, args: object) {
  const result = await rpc(role, "tools/call", { name, arguments: args });
  expect(result.isError, JSON.stringify(result)).toBe(true);
  return JSON.parse(result.content[0].text);
}

const trash = async (send: Send): Promise<Item[]> => (await ok(send({ method: "GET", url: "/api/trash" }))).json().items;
const restore = (send: Send, id: string, name?: string) => send({ method: "POST", url: `/api/trash/${id}/restore`, payload: name ? { name } : {} });
const reveal = (send: Send, file: string) => send({ method: "POST", url: `${NB}/reveal/${file}`, payload: { name: "apiKey" } });
const files = async (send: Send): Promise<string[]> =>
  (await ok(send({ method: "GET", url: `${NB}/notebooks` }))).json().notebooks.map((n: { file: string }) => n.file);
const saveGuide = (path: string, text = GUIDE) =>
  ok(as.editor({ method: "PUT", url: `${GUIDES}/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: text }), 201);
const trashFile = (id: string, name: string) => readFile(join(hub.dataDir, ".trash", id, name), "utf8");
const hits = async (q: string, kind: string): Promise<unknown[]> => {
  const found = (await ok(as.editor({ method: "GET", url: `/api/search?q=${q}` }))).json();
  return found.groups.find((g: { kind: string }) => g.kind === kind)?.hits ?? [];
};

beforeEach(async () => {
  hub = await startHub();
  await collection(hub.app);
  for (const [file, from] of [["auth/get.json", "example-get.json"], ["env.json", "env/staging.json"]] as const) {
    await ok(importBytes(hub.app, file, fixture(from)), 201);
  }
  as = {} as Record<Role, Send>;
  tokens = {} as Record<Caller, string>;
  for (const role of ROLES) {
    const user = await addUser(hub, `${role}@hub.test`, role);
    const session = await login(hub.raw, user.email, user.password);
    as[role] = (o) => hub.raw(withSession(session, o));
    tokens[role] = (await ok(as[role]({ method: "POST", url: "/api/tokens", payload: { workspace: "w", role } }), 201)).json().token;
  }
  await saveGuide("fish/zebra");
});
afterEach(() => hub.close());

describe("US-H4.6/AC1 the delete tools", () => {
  it("editors and owners have them, viewers don't", async () => {
    const names = async (role: Role): Promise<string[]> => (await rpc(role, "tools/list")).tools.map((t: { name: string }) => t.name);
    for (const role of ["editor", "owner"] as const) expect(await names(role)).toEqual(expect.arrayContaining(["delete_notebook", "delete_guide"]));
    const viewer = await names("viewer");
    expect(viewer).not.toContain("delete_notebook");
    expect(viewer).not.toContain("delete_guide");
  });

  it("delete_notebook moves an env to the trash and keeps its secrets; a stale version deletes nothing", async () => {
    const at = { collection: "c", file: "env.json" };
    const { version } = await call("editor", "read_notebook", at);
    const bytes = await readFile(join(hub.dataDir, "w", "c", "env.json"), "utf8");
    expect(await refused("editor", "delete_notebook", { ...at, version: STALE })).toMatchObject({ status: 409, version });
    expect((await refused("editor", "delete_notebook", { ...at, version: '""' })).status).toBe(409);
    expect((await refused("editor", "delete_notebook", at)).status).toBe(400);
    expect(await readFile(join(hub.dataDir, "w", "c", "env.json"), "utf8")).toBe(bytes);
    expect(await trash(as.owner)).toEqual([]);

    const item = await call("editor", "delete_notebook", { ...at, version });
    expect(item).toMatchObject({ kind: "notebook", path: "env.json", collection: "c", workspace: "w", deletedBy: { email: "editor@hub.test" } });
    expect(await readdir(join(hub.dataDir, "w", "c"))).not.toContain("env.json");
    expect(await trashFile(item.id, "notebook.json")).toBe(bytes);
    expect((await reveal(as.editor, "env.json")).statusCode).toBe(404);
    const { db, t } = hub.app.store.database;
    expect((await db.select().from(t.envSecrets)).filter((s) => s.notebookId === item.id).length).toBeGreaterThan(0);

    await ok(restore(as.editor, item.id));
    expect((await ok(reveal(as.editor, "env.json"))).json().value).toBe(ENV_VALUE);
  });

  it("delete_guide moves a guide to the trash; a stale version deletes nothing", async () => {
    const path = "fish/zebra";
    const { version } = await call("editor", "read_guide", { path });
    expect(await refused("editor", "delete_guide", { path, version: STALE })).toMatchObject({ status: 409, version });
    await ok(as.viewer({ method: "GET", url: `${GUIDES}/${path}` }));
    expect(await trash(as.owner)).toEqual([]);

    const item = await call("editor", "delete_guide", { path, version });
    expect(item).toMatchObject({ kind: "guide", path, workspace: "w", deletedBy: { email: "editor@hub.test" } });
    expect(await trashFile(item.id, "guide.md")).toBe(GUIDE);
    await ok(as.viewer({ method: "GET", url: `${GUIDES}/${path}` }), 404);
    expect((await refused("editor", "delete_guide", { path, version })).status).toBe(404);
  });

  it("API-GUIDE-DELETE needs If-Match: 428 without it, 409 on a stale one", async () => {
    const url = `${GUIDES}/fish/zebra`;
    await ok(as.editor({ method: "DELETE", url }), 428);
    await ok(as.editor({ method: "DELETE", url, headers: { "if-match": `"${STALE}"` } }), 409);
    await ok(as.viewer({ method: "GET", url }));
    const res = await ok(as.editor({ method: "DELETE", url, headers: { "if-match": `"${sha256(GUIDE)}"` } }), 204);
    expect(res.headers["x-api-id"]).toBe("API-GUIDE-DELETE");
    expect((await trash(as.editor)).map((i) => i.path)).toEqual(["fish/zebra"]);
  });
});

describe("UC-004/AC4 delete_guide in a folder limited to groups", () => {
  it("an editor token of a user outside the group, an owner's too, deletes nothing there and is told who may", async () => {
    const group = (await ok(admin({ method: "POST", url: "/api/groups", payload: { name: "Fish team" } }), 201)).json().id;
    await ok(admin({ method: "PUT", url: "/api/workspaces/w/guide-editors?folder=fish", payload: { groups: [group] } }));
    tokens["owner as editor"] = (await ok(as.owner({ method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "editor" } }), 201)).json().token;
    const at = { path: "fish/zebra", version: sha256(GUIDE) };
    for (const caller of ["editor", "owner as editor"] as const) {
      expect(await refused(caller, "delete_guide", at), caller).toEqual({ error: "only Fish team and owners edit fish", status: 403 });
      expect((await ok(as.viewer({ method: "GET", url: `${GUIDES}/fish/zebra` }))).json().text).toBe(GUIDE);
      expect(await trash(as.owner)).toEqual([]);
    }
    // The same owner's token with the owner role deletes it.
    expect(await call("owner", "delete_guide", at)).toMatchObject({ kind: "guide", path: "fish/zebra" });
  });
});

describe("US-H4.6/AC2 API-NOTEBOOK-DELETE", () => {
  it("moves to the trash as the tool does; If-Match is checked when it is sent", async () => {
    const url = `${NB}/notebooks/auth/get.json`;
    await ok(as.editor({ method: "DELETE", url, headers: { "if-match": `"${STALE}"` } }), 409);
    expect(await files(as.editor)).toContain("auth/get.json");
    await ok(as.editor({ method: "DELETE", url }), 204);
    const [byRoute] = await trash(as.editor);
    expect(byRoute).toMatchObject({ kind: "notebook", path: "auth/get.json", collection: "c", deletedBy: { email: "editor@hub.test" } });
    expect(await trashFile(byRoute!.id, "notebook.json")).toBe(fixture("example-get.json").toString());

    await ok(restore(as.editor, byRoute!.id));
    const { version } = await call("editor", "read_notebook", { collection: "c", file: "auth/get.json" });
    await call("editor", "delete_notebook", { collection: "c", file: "auth/get.json", version });
    const [byTool] = await trash(as.editor);
    expect({ ...byTool, deletedAt: "", purgeAt: "" }).toEqual({ ...byRoute, deletedAt: "", purgeAt: "" });
  });
});

describe("US-H4.6/AC3 the trash of notebooks and guides", () => {
  const deleteBoth = async (): Promise<{ notebook: Item; guide: Item }> => {
    await ok(as.editor({ method: "DELETE", url: `${NB}/notebooks/auth/get.json` }), 204);
    await ok(as.editor({ method: "DELETE", url: `${GUIDES}/fish/zebra`, headers: { "if-match": sha256(GUIDE) } }), 204);
    const items = await trash(as.editor);
    return { notebook: items.find((i) => i.kind === "notebook")!, guide: items.find((i) => i.kind === "guide")! };
  };

  it("editors and owners see path, deleted by and purge date; viewers and outsiders see nothing", async () => {
    const { notebook, guide } = await deleteBoth();
    for (const item of [notebook, guide]) {
      expect(item.deletedBy).toEqual({ email: "editor@hub.test", name: "editor" });
      expect(Date.parse(item.purgeAt) - Date.parse(item.deletedAt)).toBe(30 * DAY);
      expect(item.canPurge).toBe(false);
    }
    expect([notebook.path, guide.path]).toEqual(["auth/get.json", "fish/zebra"]);
    const seen = await trash(as.owner);
    expect(seen.map((i) => i.id).sort()).toEqual([notebook.id, guide.id].sort());
    expect(seen.every((i) => i.canPurge)).toBe(true);
    expect(await trash(as.viewer)).toEqual([]);
    const user = await addUser(hub, "out@hub.test");
    const session = await login(hub.raw, user.email, user.password);
    const outsider: Send = (o) => hub.raw(withSession(session, o));
    expect(await trash(outsider)).toEqual([]);
    for (const send of [as.viewer, outsider]) await ok(restore(send, notebook.id), 404);
  });

  it("a restore puts them back unchanged; a taken path answers 409 until another one is sent", async () => {
    const { notebook, guide } = await deleteBoth();
    await ok(importBytes(hub.app, "auth/get.json", fixture("example-post.json")), 201);
    await saveGuide("fish/zebra", "---\ntitle: Other\n---\nOther words.\n");
    expect((await ok(restore(as.editor, notebook.id), 409)).json().name).toBe("auth/get.json");
    expect((await ok(restore(as.editor, guide.id), 409)).json().name).toBe("fish/zebra");
    expect(await trash(as.editor)).toHaveLength(2);

    expect((await ok(restore(as.editor, notebook.id, "auth/get-2.json"))).json()).toMatchObject({ path: "auth/get-2.json", collection: "c" });
    expect((await ok(restore(as.editor, guide.id, "fish/zebra-2"))).json()).toMatchObject({ path: "fish/zebra-2" });
    const nb = await ok(as.viewer({ method: "GET", url: `${NB}/export/auth/get-2.json` }));
    expect(nb.body).toBe(fixture("example-get.json").toString());
    const back = (await ok(as.viewer({ method: "GET", url: `${GUIDES}/fish/zebra-2` }))).json();
    expect(back).toMatchObject({ text: GUIDE, updatedBy: { email: "editor@hub.test" } });
    expect(await trash(as.editor)).toEqual([]);
    expect(await readdir(join(hub.dataDir, ".trash"))).toEqual([]);
  });

  it("only an owner deletes one forever", async () => {
    const { notebook } = await deleteBoth();
    await ok(as.editor({ method: "DELETE", url: `/api/trash/${notebook.id}` }), 403);
    await ok(as.owner({ method: "DELETE", url: `/api/trash/${notebook.id}` }), 204);
    expect((await trash(as.owner)).map((i) => i.kind)).toEqual(["guide"]);
    expect(await readdir(join(hub.dataDir, ".trash"))).not.toContain(notebook.id);
  });

  it("a notebook waits for its collection, and goes with it when that is purged", async () => {
    const { notebook } = await deleteBoth();
    const col = (await ok(as.owner({ method: "DELETE", url: NB }))).json();
    expect((await trash(as.owner)).map((i) => i.kind).sort()).toEqual(["collection", "guide"]);
    await ok(restore(as.owner, notebook.id), 409);
    await ok(as.owner({ method: "DELETE", url: `/api/trash/${col.id}` }), 204);
    await ok(restore(as.owner, notebook.id), 404);
    expect(await readdir(join(hub.dataDir, ".trash"))).not.toContain(notebook.id);
  });

  it("a guide's audience goes with it: a new page at its path doesn't get it, a restore brings it back", async () => {
    const group = (await ok(admin({ method: "POST", url: "/api/groups", payload: { name: "Partners" } }), 201)).json().id;
    const user = await addUser(hub, "pat@hub.test");
    await ok(admin({ method: "PUT", url: `/api/groups/${group}/members/pat@hub.test` }));
    const session = await login(hub.raw, user.email, user.password);
    const reader: Send = (o) => hub.raw(withSession(session, o));
    const audience = "/api/workspaces/w/audience";
    await ok(admin({ method: "PUT", url: audience, payload: { page: "fish/zebra", audience: "groups", groups: [group] } }));
    await ok(reader({ method: "GET", url: `${GUIDES}/fish/zebra` }));

    const { guide } = await deleteBoth();
    await ok(reader({ method: "GET", url: GUIDES }), 404);
    await saveGuide("fish/zebra", "---\ntitle: Private\n---\nFor members.\n");
    expect((await ok(admin({ method: "GET", url: `${audience}?page=fish/zebra` }))).json().own).toBeNull();
    await ok(reader({ method: "GET", url: `${GUIDES}/fish/zebra` }), 404);

    await ok(restore(as.editor, guide.id, "fish/back"));
    expect((await ok(admin({ method: "GET", url: `${audience}?page=fish/back` }))).json().own).toMatchObject({ audience: "groups", groups: [{ id: group }] });
    await ok(reader({ method: "GET", url: `${GUIDES}/fish/back` }));
  });
});

describe("US-H4.6/AC4 a trashed item", () => {
  it("is gone from lists, search and runs, also after a reindex, and comes back with a restore", async () => {
    expect((await hits("echo", "notebook")).length).toBeGreaterThan(0);
    expect((await hits("zebrafish", "guide")).length).toBeGreaterThan(0);
    const { version } = await call("editor", "read_notebook", { collection: "c", file: "auth/get.json" });
    const notebook = await call("editor", "delete_notebook", { collection: "c", file: "auth/get.json", version });
    const guide = await call("editor", "delete_guide", { path: "fish/zebra", version: sha256(GUIDE) });
    const gone = async () => {
      expect(await files(as.editor)).toEqual(["env.json"]);
      expect((await ok(as.editor({ method: "GET", url: GUIDES }))).json().tree).toEqual([]);
      expect(await hits("echo", "notebook")).toEqual([]);
      expect(await hits("zebrafish", "guide")).toEqual([]);
    };
    await gone();
    await ok(as.editor({ method: "POST", url: `${NB}/run`, payload: { notebook: "auth/get.json" } }), 404);
    await ok(admin({ method: "POST", url: "/api/search/reindex" }));
    await gone();

    for (const item of [notebook, guide]) await ok(restore(as.editor, item.id));
    expect((await hits("echo", "notebook")).length).toBeGreaterThan(0);
    expect((await hits("zebrafish", "guide")).length).toBeGreaterThan(0);
  });

  it("is purged after HUB_TRASH_DAYS: file, rows and secrets", async () => {
    const { version } = await call("editor", "read_notebook", { collection: "c", file: "env.json" });
    await call("editor", "delete_notebook", { collection: "c", file: "env.json", version });
    await call("editor", "delete_guide", { path: "fish/zebra", version: sha256(GUIDE) });
    expect(await hub.app.store.purgeExpired(Date.now() + 29 * DAY)).toBe(0);
    expect(await trash(as.owner)).toHaveLength(2);
    expect(await hub.app.store.purgeExpired(Date.now() + 31 * DAY)).toBe(2);
    expect(await trash(as.owner)).toEqual([]);
    expect(await readdir(join(hub.dataDir, ".trash"))).toEqual([]);
    const { db, t } = hub.app.store.database;
    expect(await db.select().from(t.envSecrets)).toEqual([]);
    expect(await db.select().from(t.trashItems)).toEqual([]);
    expect((await db.select().from(t.notebooks)).map((n) => n.path)).toEqual(["auth/get.json"]);
  });
});
