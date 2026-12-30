// US-H6.1/AC1–AC5 — comment threads on guide pages, API Reference pages and notebooks: create, reply, list, edit, delete,
// the text's limits and the writes a minute per user. The text's rendering is in apps/web (CommentText.test.tsx).
// US-H6.3/AC1–AC4 — resolve and reopen; threads follow moves and re-syncs, and are orphaned, put back and purged.
// US-H6.6/AC4 — the open threads of each page of a tree (for a group reader: comments-access.test.ts).
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { plainOf } from "@beepost-hub/format";
import { configFromEnv } from "../src/config";
import { addUser, collection, fixture, importBytes, login, startHub, withSession, type Hub, type Send } from "./hub";

const C = "/api/workspaces/w/comments";
const SPEC = [
  "openapi: 3.0.3", "info:", "  title: Billing", '  version: "1"', "paths:", "  /invoices:", "    get:", "      tags: [Invoices]",
  "      responses:", '        "200":', "          description: OK", "",
].join("\n");

type Target = Record<string, string>;
interface Comment { id: string; author: { id: string; name: string } | null; text: string; createdAt: string; editedAt: string | null; deleted: boolean }
interface Thread {
  id: string; createdAt: string; state: string; resolvedBy: { id: string; name: string } | null; resolvedAt: string | null; comments: Comment[];
}

let hub: Hub;
/** ana: a viewer, ben: an editor, olga: an owner, root: an org admin who is no member of w. */
let ana: Send, ben: Send, olga: Send, root: Send;
let anaId = "";

const guideTarget = (path: string): Target => ({ kind: "guide", path });

async function guide(path: string): Promise<Target> {
  const res = await hub.app.inject({
    method: "PUT", url: `/api/workspaces/w/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\ntitle: ${path}\n---\nHello\n`,
  });
  expect(res.statusCode, res.body).toBe(201);
  return guideTarget(path);
}

async function signedIn(user: { email: string; password: string }): Promise<Send> {
  const session = await login(hub.raw, user.email, user.password);
  return (o) => hub.raw(withSession(session, o));
}

const post = (send: Send, payload: Record<string, unknown>) => send({ method: "POST", url: C, payload });
const edit = (send: Send, id: string, text: unknown) => send({ method: "PATCH", url: `${C}/${id}`, payload: { text } });
const remove = (send: Send, id: string) => send({ method: "DELETE", url: `${C}/${id}` });

/** Posts a comment that must be accepted. */
async function posted(send: Send, payload: Record<string, unknown>): Promise<Comment & { thread: string }> {
  const res = await post(send, payload);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

async function threads(target: Target, send: Send = ana): Promise<Thread[]> {
  const res = await send({ method: "GET", url: `${C}?${new URLSearchParams(target).toString()}` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().threads;
}

const texts = (t: Thread | undefined) => t?.comments.map((c) => c.text);

async function setup(): Promise<void> {
  hub = await startHub(undefined, { commentRateLimit: 10_000 });
  await collection(hub.app);
  const nb = await importBytes(hub.app, "base.json", fixture("example-get.json"));
  expect(nb.statusCode, nb.body).toBe(201);
  const api = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections", payload: { name: "api" } });
  expect(api.statusCode, api.body).toBe(201);
  const doc = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections/api/openapi/apply", payload: { text: SPEC } });
  expect(doc.statusCode, doc.body).toBe(200);
  const a = await addUser(hub, "ana@hub.test", "viewer");
  anaId = a.id;
  ana = await signedIn(a);
  ben = await signedIn(await addUser(hub, "ben@hub.test", "editor"));
  olga = await signedIn(await addUser(hub, "olga@hub.test", "owner"));
  const r = await addUser(hub, "root@hub.test");
  const promoted = await hub.app.inject({ method: "PATCH", url: `/api/users/${r.id}`, payload: { admin: true } });
  expect(promoted.statusCode, promoted.body).toBe(200);
  root = await signedIn(r);
}
beforeAll(setup);
afterAll(() => hub.close());

describe("US-H6.1/AC1 API-COMMENT-CREATE", () => {
  it("opens a thread on each kind of page and adds replies to it", async () => {
    const targets: Target[] = [
      await guide("ac1/quickstart"),
      { kind: "apiref", api: "api" },
      { kind: "apiref", api: "api", tag: "Invoices" },
      { kind: "apiref", api: "api", endpoint: "GET /invoices" },
      { kind: "notebook", collection: "c", file: "base.json" },
    ];
    for (const [i, target] of targets.entries()) {
      const first = await posted(ana, { target, text: `question ${i}` });
      expect(first).toEqual({
        thread: expect.any(String), id: expect.any(String), author: { id: anaId, name: "ana" }, text: `question ${i}`,
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), editedAt: null, deleted: false,
      });
      const reply = await posted(ben, { thread: first.thread, text: `answer ${i}` });
      expect(reply).toMatchObject({ thread: first.thread, author: { name: "ben" } });
    }
    // Each page has its own thread only.
    for (const [i, target] of targets.entries()) {
      const list = await threads(target);
      expect(list.map(texts)).toEqual([[`question ${i}`, `answer ${i}`]]);
    }
  });

  it("refuses a target it can't read, a missing page and a missing thread", async () => {
    const target = await guide("ac1/refused");
    const { thread } = await posted(ana, { target, text: "x" });
    for (const bad of [{}, { target, thread }, { target: { kind: "secret" } }, { target: { kind: "guide" } }, { target: { kind: "apiref" } }, { thread: 7 }]) {
      expect((await post(ana, { ...bad, text: "x" })).statusCode, JSON.stringify(bad)).toBe(400);
    }
    for (const gone of [
      { target: guideTarget("nope") },
      { target: { kind: "apiref", api: "c" } },
      { target: { kind: "apiref", api: "api", endpoint: "GET /nope" } },
      { target: { kind: "notebook", collection: "c", file: "nope.json" } },
      { thread: "nope" },
    ]) expect((await post(ana, { ...gone, text: "x" })).statusCode, JSON.stringify(gone)).toBe(404);
    expect(await threads(target)).toHaveLength(1);
  });

  it("doesn't reach a thread or comment through another workspace", async () => {
    const first = await posted(ana, { target: await guide("ac1/apart"), text: "here" });
    expect((await hub.app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "other" } })).statusCode).toBe(201);
    const other = "/api/workspaces/other/comments";
    expect((await root({ method: "POST", url: other, payload: { thread: first.thread, text: "x" } })).statusCode).toBe(404);
    expect((await root({ method: "DELETE", url: `${other}/${first.id}` })).statusCode).toBe(404);
  });
});

describe("US-H6.1/AC2 API-COMMENT-LIST", () => {
  it("lists threads and comments oldest first, and nothing for a page without threads", async () => {
    const target = await guide("ac2/list");
    expect(await threads(target)).toEqual([]);
    const one = await posted(ana, { target, text: "one" });
    const two = await posted(ben, { target, text: "two" });
    await posted(ben, { thread: one.thread, text: "one.1" });
    await posted(ana, { thread: two.thread, text: "two.1" });
    await posted(olga, { thread: one.thread, text: "one.2" });
    expect((await edit(ana, one.id, "one, edited")).statusCode).toBe(200);
    const list = await threads(target);
    expect(list.map((t) => t.id)).toEqual([one.thread, two.thread]);
    expect(list.map(texts)).toEqual([["one, edited", "one.1", "one.2"], ["two", "two.1"]]);
    expect(list[0]!.comments.map((c) => c.author?.name)).toEqual(["ana", "ben", "olga"]);
    expect(list[0]!.comments[0]).toMatchObject({ createdAt: one.createdAt, editedAt: expect.any(String) });
    expect(list[0]!.comments[1]!.editedAt).toBeNull();
    const times = list[0]!.comments.map((c) => c.createdAt);
    expect(times).toEqual([...times].sort());
  });

  it("answers 404 for a missing page and 400 for no target", async () => {
    expect((await ana({ method: "GET", url: `${C}?kind=guide&path=nope` })).statusCode).toBe(404);
    expect((await ana({ method: "GET", url: C })).statusCode).toBe(400);
  });

  it("keeps an offboarded user's comments under their name", async () => {
    const target = await guide("ac2/offboarded");
    const user = await addUser(hub, "gone@hub.test", "viewer");
    await posted(await signedIn(user), { target, text: "still here" });
    const off = await hub.app.inject({ method: "POST", url: `/api/users/${user.id}/offboard` });
    expect(off.statusCode, off.body).toBe(200);
    expect((await threads(target))[0]!.comments[0]).toMatchObject({ text: "still here", author: { id: user.id, name: "gone" } });
  });
});

describe("US-H6.1/AC3 API-COMMENT-UPDATE", () => {
  it("lets only the author change the text, and sets the edited time", async () => {
    const target = await guide("ac3/edit");
    const first = await posted(ana, { target, text: "before" });
    for (const other of [ben, olga, root]) expect((await edit(other, first.id, "mine now")).statusCode).toBe(403);
    expect(texts((await threads(target))[0])).toEqual(["before"]);
    const res = await edit(ana, first.id, "after");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ ...first, text: "after", editedAt: expect.any(String) });
    expect(res.json().editedAt > first.createdAt).toBe(true);
    expect((await threads(target))[0]!.comments[0]).toMatchObject({ text: "after", editedAt: res.json().editedAt });
    expect((await edit(ana, "nope", "x")).statusCode).toBe(404);
  });
});

describe("US-H6.1/AC4 API-COMMENT-DELETE", () => {
  it("is for the author, a workspace owner and an org admin", async () => {
    const target = await guide("ac4/who");
    const first = await posted(ben, { target, text: "root of it" });
    const replies = [];
    for (const text of ["a", "b", "c"]) replies.push(await posted(ana, { thread: first.thread, text }));
    // An editor is neither its author nor an owner.
    expect((await remove(ben, replies[0]!.id)).statusCode).toBe(403);
    expect((await remove(ana, replies[0]!.id)).statusCode).toBe(204);
    expect((await remove(olga, replies[1]!.id)).statusCode).toBe(204);
    expect((await remove(root, replies[2]!.id)).statusCode).toBe(204);
    expect((await threads(target)).map(texts)).toEqual([["root of it"]]);
    expect((await remove(ana, replies[0]!.id)).statusCode).toBe(404);
  });

  it("shows a first comment with replies as deleted, and drops the thread with its last comment", async () => {
    const target = await guide("ac4/first");
    const first = await posted(ana, { target, text: "a secret" });
    const reply = await posted(ben, { thread: first.thread, text: "kept" });
    expect((await remove(ana, first.id)).statusCode).toBe(204);
    const [thread] = await threads(target);
    expect(thread!.comments.map((c) => [c.text, c.deleted])).toEqual([["", true], ["kept", false]]);
    expect((await edit(ana, first.id, "back")).statusCode).toBe(404);
    expect((await remove(ana, first.id)).statusCode).toBe(404);
    expect((await remove(ben, reply.id)).statusCode).toBe(204);
    expect(await threads(target)).toEqual([]);
    expect((await post(ana, { thread: first.thread, text: "late" })).statusCode).toBe(404);
  });

  it("drops a thread whose only comment is deleted", async () => {
    const target = await guide("ac4/only");
    const only = await posted(ana, { target, text: "never mind" });
    expect((await remove(ana, only.id)).statusCode).toBe(204);
    expect(await threads(target)).toEqual([]);
  });
});

describe("US-H6.1/AC5 text and rate limits", () => {
  it("refuses an empty text and one over 10 000 characters, on create and edit", async () => {
    const target = await guide("ac5/text");
    for (const text of [undefined, 7, "", " \n", "x".repeat(10_001), "nul \0"]) expect((await post(ana, { target, text })).statusCode).toBe(400);
    expect(await threads(target)).toEqual([]);
    const first = await posted(ana, { target, text: "é".repeat(10_000) });
    // A character outside the BMP counts once.
    await posted(ana, { thread: first.thread, text: "😀".repeat(10_000) });
    for (const text of ["", "x".repeat(10_001)]) expect((await edit(ana, first.id, text)).statusCode).toBe(400);
  });

  it("answers raw HTML as JSON text, for the client to render without it", async () => {
    const target = await guide("ac5/html");
    const text = "<script>alert(1)</script> **bold**";
    await posted(ana, { target, text });
    const res = await ana({ method: "GET", url: `${C}?kind=guide&path=ac5/html` });
    expect(res.headers["content-type"]).toMatch(/^application\/json/);
    expect(res.json().threads[0].comments[0].text).toBe(text);
  });

  it("HUB_COMMENT_RATE_LIMIT defaults to 30", () => {
    expect(configFromEnv({}).commentRateLimit).toBe(30);
    expect(configFromEnv({ HUB_COMMENT_RATE_LIMIT: "5" }).commentRateLimit).toBe(5);
  });
});

const resolve = (send: Send, thread: string, resolved: unknown) => send({ method: "PATCH", url: `${C}/threads/${thread}`, payload: { resolved } });
const ids = (list: Thread[]) => list.map((t) => t.id);

/** A thread as it is stored, an orphaned one too. undefined once it is gone. */
async function stored(thread: string) {
  const { db, t } = hub.app.store.database;
  const [row] = await db.select().from(t.commentThreads).where(eq(t.commentThreads.id, thread));
  return row;
}

async function storedComments(thread: string): Promise<number> {
  const { db, t } = hub.app.store.database;
  return (await db.select().from(t.comments).where(eq(t.comments.threadId, thread))).length;
}

/** A call by the hub's admin that must answer 2xx. */
async function admin(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>, headers: Record<string, string> = {}) {
  const res = await hub.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
  return res;
}

/** The id in the trash of what was at `name`. */
async function trashId(kind: string, name: string): Promise<string> {
  const items = (await admin("GET", "/api/trash")).json().items as { id: string; kind: string; name: string }[];
  const item = items.find((i) => i.kind === kind && i.name === name);
  expect(item, `${kind} ${name} in the trash`).toBeDefined();
  return item!.id;
}

async function trashGuide(path: string): Promise<string> {
  const url = `/api/workspaces/w/guides/${path}`;
  const etag = String((await admin("GET", url)).headers.etag);
  await admin("DELETE", url, undefined, { "if-match": etag });
  return trashId("guide", path);
}

const restore = (id: string, name?: string) => admin("POST", `/api/trash/${id}/restore`, name ? { name } : {});
const purge = (id: string) => admin("DELETE", `/api/trash/${id}`);

async function importInto(col: string, file: string): Promise<Target> {
  const res = await hub.app.inject({
    method: "POST", url: `/api/workspaces/w/collections/${col}/notebooks?file=${file}`, headers: { "content-type": "application/json" }, payload: fixture("example-get.json"),
  });
  expect(res.statusCode, res.body).toBe(201);
  return { kind: "notebook", collection: col, file };
}

describe("US-H6.3/AC1 API-COMMENT-RESOLVE", () => {
  it("resolves and reopens, for any member, and the list leaves resolved threads out", async () => {
    const target = await guide("h63/resolve");
    const one = await posted(ben, { target, text: "one" });
    const two = await posted(ben, { target, text: "two" });
    // ana is a viewer and didn't open the thread.
    const res = await resolve(ana, one.thread, true);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ id: one.thread, state: "resolved", resolvedBy: { id: anaId, name: "ana" }, resolvedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
    expect(ids(await threads(target))).toEqual([two.thread]);
    expect(ids(await threads({ ...target, resolved: "0" }))).toEqual([two.thread]);
    const all = await threads({ ...target, resolved: "1" });
    expect(ids(all)).toEqual([one.thread, two.thread]);
    expect(all[0]).toMatchObject({ state: "resolved", resolvedBy: { id: anaId, name: "ana" }, resolvedAt: res.json().resolvedAt });
    expect(all[1]).toMatchObject({ state: "open", resolvedBy: null, resolvedAt: null });

    const back = await resolve(olga, one.thread, false);
    expect(back.statusCode, back.body).toBe(200);
    expect(back.json()).toEqual({ id: one.thread, state: "open", resolvedBy: null, resolvedAt: null });
    expect((await threads(target))[0]).toMatchObject({ id: one.thread, state: "open", resolvedBy: null, resolvedAt: null });
  });

  it("refuses a bad body, a missing thread and another workspace's", async () => {
    const { thread } = await posted(ana, { target: await guide("h63/refused"), text: "x" });
    for (const bad of [undefined, "true", 1, null]) expect((await resolve(ana, thread, bad)).statusCode).toBe(400);
    expect((await resolve(ana, "nope", true)).statusCode).toBe(404);
    await admin("POST", "/api/workspaces", { name: "h63-other" });
    expect((await root({ method: "PATCH", url: `/api/workspaces/h63-other/comments/threads/${thread}`, payload: { resolved: true } })).statusCode).toBe(404);
  });
});

describe("US-H6.3/AC2 a moved page", () => {
  const move = (from: string, to: string) => admin("POST", "/api/workspaces/w/guides/move", { from, to });

  it("keeps a guide page's threads", async () => {
    const a = await posted(ana, { target: await guide("h63-move/old"), text: "a" });
    const done = await posted(ana, { target: guideTarget("h63-move/old"), text: "done" });
    expect((await resolve(ana, done.thread, true)).statusCode).toBe(200);
    const other = await posted(ana, { target: await guide("h63-move/old-too"), text: "other" });
    await move("h63-move/old", "h63-move/new");
    expect(ids(await threads(guideTarget("h63-move/new")))).toEqual([a.thread]);
    expect(ids(await threads({ ...guideTarget("h63-move/new"), resolved: "1" }))).toEqual([a.thread, done.thread]);
    expect(ids(await threads(guideTarget("h63-move/old-too")))).toEqual([other.thread]);
  });

  it("keeps those of every page in a moved folder, and of no other folder", async () => {
    const a = await posted(ana, { target: await guide("h63_dir/a"), text: "a" });
    const deep = await posted(ana, { target: await guide("h63_dir/deep/b"), text: "b" });
    // `_` would match any character in a LIKE.
    const apart = await posted(ana, { target: await guide("h63xdir/a"), text: "apart" });
    await move("h63_dir", "h63-moved/dir");
    expect(ids(await threads(guideTarget("h63-moved/dir/a")))).toEqual([a.thread]);
    expect(ids(await threads(guideTarget("h63-moved/dir/deep/b")))).toEqual([deep.thread]);
    expect(ids(await threads(guideTarget("h63xdir/a")))).toEqual([apart.thread]);
  });

  it("keeps a notebook's when its collection is renamed", async () => {
    await admin("POST", "/api/workspaces/w/collections", { name: "h63-before" });
    const { thread } = await posted(ana, { target: await importInto("h63-before", "nb.json"), text: "x" });
    await admin("PATCH", "/api/workspaces/w/collections/h63-before", { name: "h63-after" });
    expect(await threads({ kind: "notebook", collection: "h63-after", file: "nb.json" })).toMatchObject([{ id: thread, state: "open" }]);
  });
});

describe("US-H6.3/AC3 an OpenAPI re-sync", () => {
  type Op = [method: string, path: string, operationId?: string];
  const specOf = (ops: Op[]): string => JSON.stringify({
    openapi: "3.0.3", info: { title: "Sync", version: "1" },
    paths: Object.fromEntries(ops.map(([method, path, operationId]) => [path, { [method]: { ...(operationId ? { operationId } : {}), responses: { 200: { description: "OK" } } } }])),
  });
  const apply = (col: string, ops: Op[], remove: string[] = []) =>
    admin("POST", `/api/workspaces/w/collections/${col}/openapi/apply`, { text: specOf(ops), remove });
  const at = (col: string, endpoint: string): Target => ({ kind: "apiref", api: col, endpoint });

  it("follows an endpoint by operationId, else by method and path, and orphans the threads of a removed one", async () => {
    const col = "h63-sync";
    await admin("POST", "/api/workspaces/w/collections", { name: col });
    await apply(col, [["get", "/a", "opA"], ["get", "/b"], ["get", "/c", "opC"], ["get", "/d", "opD"]]);
    const [a, b, c, d] = [
      await posted(ana, { target: at(col, "GET /a"), text: "a" }), await posted(ana, { target: at(col, "GET /b"), text: "b" }),
      await posted(ana, { target: at(col, "GET /c"), text: "c" }), await posted(ana, { target: at(col, "GET /d"), text: "d" }),
    ];
    // a moves, b stays, c goes, d gets another operationId.
    await apply(col, [["post", "/v2/a", "opA"], ["get", "/b"], ["get", "/d", "opD2"]]);
    expect(await threads(at(col, "POST /v2/a"))).toMatchObject([{ id: a.thread, state: "open" }]);
    expect(await threads(at(col, "GET /b"))).toMatchObject([{ id: b.thread, state: "open" }]);
    expect(await threads(at(col, "GET /d"))).toMatchObject([{ id: d.thread, state: "open" }]);
    expect((await stored(c.thread))?.state).toBe("orphaned");
    expect(await storedComments(c.thread)).toBe(1);
    // Back under its operationId, at another path.
    await apply(col, [["get", "/b"], ["get", "/c2", "opC"]]);
    expect(await threads(at(col, "GET /c2"))).toMatchObject([{ id: c.thread, state: "open" }]);
    expect((await stored(a.thread))?.state).toBe("orphaned");
  });

  it("keeps the threads of a notebook the re-sync deletes, orphaned", async () => {
    const col = "h63-ticked";
    await admin("POST", "/api/workspaces/w/collections", { name: col });
    await apply(col, [["get", "/gone", "opGone"]]);
    const [nb] = await hub.app.store.listNotebooks("w", col);
    const { thread } = await posted(ana, { target: { kind: "notebook", collection: col, file: nb!.file }, text: "x" });
    await apply(col, [["get", "/kept", "opKept"]], ["opGone"]);
    expect((await stored(thread))?.state).toBe("orphaned");
  });
});

describe("US-H6.3/AC4 the trash", () => {
  it("orphans a guide's threads, puts them back with it, and deletes them with it", async () => {
    const path = "h63-trash/page";
    const target = await guide(path);
    const open = await posted(ana, { target, text: "open" });
    const done = await posted(ana, { target, text: "done" });
    expect((await resolve(ana, done.thread, true)).statusCode).toBe(200);
    const id = await trashGuide(path);
    for (const t of [open, done]) expect((await stored(t.thread))?.state).toBe("orphaned");
    expect((await resolve(ana, open.thread, true)).statusCode).toBe(409);
    // A new page at the path starts without them.
    await guide(path);
    expect(await threads({ ...target, resolved: "1" })).toEqual([]);

    await restore(id, "h63-trash/back");
    const back = guideTarget("h63-trash/back");
    expect(await threads(back)).toMatchObject([{ id: open.thread, state: "open" }]);
    // The one that was resolved still is.
    expect((await threads({ ...back, resolved: "1" }))[1]).toMatchObject({ id: done.thread, state: "resolved", resolvedBy: { id: anaId } });

    await purge(await trashGuide("h63-trash/back"));
    for (const t of [open, done]) {
      expect(await stored(t.thread)).toBeUndefined();
      expect(await storedComments(t.thread)).toBe(0);
    }
  });

  it("does the same for a notebook", async () => {
    const { thread } = await posted(ana, { target: await importInto("c", "h63-nb.json"), text: "x" });
    await admin("DELETE", "/api/workspaces/w/collections/c/notebooks/h63-nb.json");
    expect((await stored(thread))?.state).toBe("orphaned");
    await restore(await trashId("notebook", "h63-nb.json"), "h63-nb-2.json");
    expect(await threads({ kind: "notebook", collection: "c", file: "h63-nb-2.json" })).toMatchObject([{ id: thread, state: "open" }]);
    await admin("DELETE", "/api/workspaces/w/collections/c/notebooks/h63-nb-2.json");
    await purge(await trashId("notebook", "h63-nb-2.json"));
    expect(await stored(thread)).toBeUndefined();
    expect(await storedComments(thread)).toBe(0);
  });

  it("does the same for the pages of a collection, but not for a notebook trashed before it", async () => {
    const col = "h63-col";
    await admin("POST", "/api/workspaces/w/collections", { name: col });
    await admin("POST", `/api/workspaces/w/collections/${col}/openapi/apply`, { text: SPEC });
    const endpoint = { kind: "apiref", api: col, endpoint: "GET /invoices" };
    const kept = await posted(ana, { target: await importInto(col, "kept.json"), text: "kept" });
    const api = await posted(ana, { target: { kind: "apiref", api: col }, text: "api" });
    const op = await posted(ana, { target: endpoint, text: "op" });
    const earlier = await posted(ana, { target: await importInto(col, "earlier.json"), text: "earlier" });
    const all = [kept, api, op, earlier];
    await admin("DELETE", `/api/workspaces/w/collections/${col}/notebooks/earlier.json`);
    await admin("DELETE", `/api/workspaces/w/collections/${col}`);
    for (const t of all) expect((await stored(t.thread))?.state).toBe("orphaned");

    await restore(await trashId("collection", col));
    for (const t of [kept, api, op]) expect((await stored(t.thread))?.state).toBe("open");
    expect((await stored(earlier.thread))?.state).toBe("orphaned");
    expect(ids(await threads(endpoint))).toEqual([op.thread]);

    await admin("DELETE", `/api/workspaces/w/collections/${col}`);
    await purge(await trashId("collection", col));
    for (const t of all) {
      expect(await stored(t.thread)).toBeUndefined();
      expect(await storedComments(t.thread)).toBe(0);
    }
  });
});

describe("US-H6.6/AC4 API-COMMENT-COUNTS", () => {
  const counted = (tree: Target, send: Send = ana) => send({ method: "GET", url: `${C}/counts?${new URLSearchParams(tree).toString()}` });
  async function counts(tree: Target): Promise<Record<string, number>> {
    const res = await counted(tree);
    expect(res.statusCode, res.body).toBe(200);
    return res.json().counts;
  }

  it("counts the open threads of every guide in one call, not comments nor resolved and outdated threads", async () => {
    const busy = await guide("h66/busy");
    const first = await posted(ana, { target: busy, text: "one" });
    await posted(ben, { thread: first.thread, text: "a reply" });
    await posted(ben, { target: busy, text: "two" });
    const done = await posted(ben, { target: busy, text: "done" });
    await posted(ana, { target: await guide("h66/deep/one"), text: "x" });
    await guide("h66/quiet");
    const changed = await guide("h66/changed");
    await posted(ana, { target: changed, text: "x", anchor: { quote: "Hello", prefix: "", suffix: "", offset: 0 } });
    expect(await counts({ kind: "guide" })).toMatchObject({ "h66/busy": 3, "h66/deep/one": 1, "h66/changed": 1 });

    expect((await resolve(ana, done.thread, true)).statusCode).toBe(200);
    const url = "/api/workspaces/w/guides/h66/changed";
    const etag = String((await admin("GET", url)).headers.etag);
    const saved = await hub.app.inject({ method: "PUT", url, headers: { "content-type": "text/markdown", "if-match": etag }, payload: "---\ntitle: h66/changed\n---\nRewritten\n" });
    expect(saved.statusCode, saved.body).toBe(200);
    // The save stores the new state just after it answers.
    await vi.waitFor(async () => expect(await counts({ kind: "guide" })).not.toHaveProperty(["h66/changed"]));
    const now = await counts({ kind: "guide" });
    expect(now).toMatchObject({ "h66/busy": 2, "h66/deep/one": 1 });
    expect(now).not.toHaveProperty(["h66/quiet"]);
  });

  it("counts an API's overview and endpoints, and a collection's notebooks", async () => {
    const col = "h66-api";
    await admin("POST", "/api/workspaces/w/collections", { name: col });
    await admin("POST", `/api/workspaces/w/collections/${col}/openapi/apply`, { text: SPEC });
    expect(await counts({ kind: "apiref", api: col })).toEqual({});
    await posted(ana, { target: { kind: "apiref", api: col }, text: "x" });
    for (const text of ["a", "b"]) await posted(ana, { target: { kind: "apiref", api: col, endpoint: "GET /invoices" }, text });
    expect(await counts({ kind: "apiref", api: col })).toEqual({ "": 1, "GET /invoices": 2 });

    await posted(ana, { target: await importInto(col, "nb.json"), text: "x" });
    expect(await counts({ kind: "notebook", collection: col })).toEqual({ "nb.json": 1 });
    expect(await counts({ kind: "apiref", api: col })).toEqual({ "": 1, "GET /invoices": 2 });
  });

  it("refuses a tree it can't read and a missing one", async () => {
    for (const bad of [{}, { kind: "secret" }, { kind: "apiref" }, { kind: "notebook" }] as Target[]) expect((await counted(bad)).statusCode, JSON.stringify(bad)).toBe(400);
    for (const gone of [{ kind: "apiref", api: "nope" }, { kind: "notebook", collection: "nope" }] as Target[]) expect((await counted(gone)).statusCode).toBe(404);
  });
});

describe("US-H6.7 API-COMMENT-INBOX", () => {
  interface InboxThread {
    id: string; state: string; target: Record<string, string> | null; title: string | null; anchor: { quote: string } | null;
    last: { text: string }; comments?: { text: string }[];
  }
  // The list is over the whole workspace: each test has a hub without the other tests' threads.
  beforeEach(async () => {
    await hub.close();
    await setup();
  });
  const inbox = (send: Send, query: Record<string, string> = {}) => send({ method: "GET", url: `${C}/inbox?${new URLSearchParams(query).toString()}` });
  async function listed(send: Send, query: Record<string, string> = {}): Promise<{ threads: InboxThread[]; more: boolean }> {
    const res = await inbox(send, query);
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  }
  const ids = (found: { threads: InboxThread[] }) => found.threads.map((t) => t.id);

  it("AC1: lists by state, by author or mention of the caller, newest activity first", async () => {
    const one = await guide("h67/one");
    const two = await guide("h67/two");
    const t1 = await posted(ana, { target: one, text: "first" });
    const t2 = await posted(ben, { target: two, text: `hi @[${anaId}]` });
    const t3 = await posted(olga, { target: one, text: "third" });
    expect((await resolve(ana, t3.thread, true)).statusCode).toBe(200);

    expect(ids(await listed(ana))).toEqual([t2.thread, t1.thread]);
    expect(ids(await listed(ana, { state: "resolved" }))).toEqual([t3.thread]);
    expect(ids(await listed(ana, { state: "open" }))).toEqual([t2.thread, t1.thread]);
    expect(ids(await listed(ana, { mine: "1" }))).toEqual([t2.thread, t1.thread]);
    expect(ids(await listed(ben, { mine: "1" }))).toEqual([t2.thread]);
    expect((await inbox(ana, { state: "bad" })).statusCode).toBe(400);

    // A reply is activity, and makes the thread its author's too.
    await posted(ben, { thread: t1.thread, text: "answer" });
    expect(ids(await listed(ana))).toEqual([t1.thread, t2.thread]);
    expect(ids(await listed(ben, { mine: "1" }))).toEqual([t1.thread, t2.thread]);

    const { db, t } = hub.app.store.database;
    await db.update(t.commentThreads).set({ state: "outdated" }).where(eq(t.commentThreads.id, t1.thread));
    await trashGuide("h67/two");
    expect(ids(await listed(ana, { state: "outdated" }))).toEqual([t1.thread]);
    expect(ids(await listed(ana, { state: "orphaned" }))).toEqual([t2.thread]);
    expect(ids(await listed(ana, { state: "open" }))).toEqual([]);
  });

  it("AC1: 50 a page, with more while there is another", async () => {
    const made: string[] = [];
    const target = await guide("h67/busy");
    for (let i = 0; i < 51; i++) made.unshift((await posted(ana, { target, text: String(i) })).thread);
    const first = await listed(ana);
    expect(first.threads).toHaveLength(50);
    expect(first.more).toBe(true);
    const second = await listed(ana, { offset: "50" });
    expect(second.threads).toHaveLength(1);
    expect(second.more).toBe(false);
    expect([...ids(first), ...ids(second)]).toEqual(made);
  });

  it("AC2: each thread has its page's title, its anchor's quote and last comment; an orphaned one all its comments and no target", async () => {
    const put = await hub.app.inject({
      method: "PUT", url: "/api/workspaces/w/guides/h67/quoted", headers: { "content-type": "text/markdown", "if-none-match": "*" },
      payload: "---\ntitle: Key rotation\n---\nHello\n",
    });
    expect(put.statusCode, put.body).toBe(201);
    const quoted = guideTarget("h67/quoted");
    const onApi = await posted(ana, { target: { kind: "apiref", api: "api" }, text: "x" });
    const onNotebook = await posted(ana, { target: { kind: "notebook", collection: "c", file: "base.json" }, text: "x" });
    const withAnchor = await posted(ana, { target: quoted, text: "x", anchor: { quote: "Hello", prefix: "", suffix: "", offset: 0 } });
    const gone = await guide("h67/gone");
    const orphaned = await posted(ana, { target: gone, text: "before it goes" });
    await posted(ben, { thread: orphaned.thread, text: "the last word" });
    await trashGuide("h67/gone");
    const found = (await listed(ana)).threads;
    const a = found.find((t) => t.id === withAnchor.thread)!;
    expect(a.target).toEqual({ kind: "guide", path: "h67/quoted" });
    expect(a.title).toBe("Key rotation");
    expect(a.last.text).toBe("x");
    expect(a.comments).toBeUndefined();
    expect(found.find((t) => t.id === onApi.thread)?.title).toBe("Billing");
    expect(found.find((t) => t.id === onNotebook.thread)?.title).toBe(JSON.parse(fixture("example-get.json").toString()).name);
    expect(a.anchor?.quote).toBe("Hello");
    const o = found.find((t) => t.id === orphaned.thread)!;
    expect(o.state).toBe("orphaned");
    expect(o.target).toBeNull();
    expect(o.title).toBe("h67/gone");
    expect(o.last.text).toBe("the last word");
    expect(o.comments?.map((c) => c.text)).toEqual(["before it goes", "the last word"]);
  });

  it("AC3: a group reader's inbox holds only the shared threads of the pages shared with them", async () => {
    const shared = await guide("h67/shared");
    const unshared = await guide("h67/unshared");
    const group = (await admin("POST", "/api/groups", { name: `h67 ${Date.now()}` })).json().id;
    const pat = await addUser(hub, "pat-h67@hub.test");
    const joined = await hub.app.inject({ method: "PUT", url: `/api/groups/${group}/members/${pat.email}` });
    expect(joined.statusCode, joined.body).toBeLessThan(300);
    const sharedIt = await hub.app.inject({ method: "PUT", url: "/api/workspaces/w/audience", payload: { page: "h67/shared", audience: "groups", groups: [group] } });
    expect(sharedIt.statusCode, sharedIt.body).toBeLessThan(300);
    const patSend = await signedIn(pat);
    const theirs = await posted(ana, { target: shared, visibility: "shared", text: "visible to them" });
    await posted(ana, { target: shared, text: "members only" });
    await posted(ana, { target: unshared, visibility: "shared", text: "elsewhere" });
    expect(ids(await listed(patSend))).toEqual([theirs.thread]);

    // A member's anchor on an API's overview tells them nothing of an endpoint hidden from them.
    await admin("POST", "/api/workspaces/w/collections", { name: "billing" });
    const refunds = ["  /refunds:", "    post:", "      tags: [Refunds]", "      responses:", '        "200":', "          description: OK", ""].join("\n");
    await admin("POST", "/api/workspaces/w/collections/billing/openapi/apply", { text: SPEC + refunds });
    for (const payload of [{ api: "billing", audience: "groups", groups: [group] }, { api: "billing", tag: "Refunds", audience: "members" }]) {
      const res = await hub.app.inject({ method: "PUT", url: "/api/workspaces/w/audience", payload });
      expect(res.statusCode, res.body).toBeLessThan(300);
    }
    const text = plainOf((await admin("GET", "/api/workspaces/w/collections/billing/apiref")).json().markdown);
    const anchorOn = (quote: string) => {
      const offset = text.indexOf(quote);
      expect(offset, quote).toBeGreaterThan(0);
      const end = offset + quote.length;
      return { quote, prefix: text.slice(Math.max(0, offset - 200), offset), suffix: text.slice(end, end + 200), offset };
    };
    const seen = anchorOn("/invoices");
    expect(seen.suffix).toContain("/refunds");
    const target = { kind: "apiref", api: "billing" };
    const hidden = await posted(ana, { target, visibility: "shared", text: "one", anchor: anchorOn("/refunds") });
    const open = await posted(ana, { target, visibility: "shared", text: "two", anchor: seen });
    const res = await inbox(patSend);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).not.toContain("/refunds");
    expect(res.json().threads).toMatchObject([{ id: open.thread, anchor: { quote: "/invoices" } }, { id: hidden.thread, anchor: null }, { id: theirs.thread }]);
  });
});

// Last: a second hub empties a shared HUB_DATABASE_URL database.
describe("US-H6.1/AC5 writes a minute per user", () => {
  it("answers 429 to a user's 31st write, not to reads nor to another user", async () => {
    await hub.close();
    hub = await startHub();
    await collection(hub.app);
    const target = await guide("limit");
    const eve = await signedIn(await addUser(hub, "eve@hub.test", "viewer"));
    const dan = await signedIn(await addUser(hub, "dan@hub.test", "viewer"));
    const first = await posted(eve, { target, text: "1" });
    // Edits and deletes are writes too.
    expect((await edit(eve, first.id, "one")).statusCode).toBe(200);
    const reply = await posted(eve, { thread: first.thread, text: "3" });
    expect((await remove(eve, reply.id)).statusCode).toBe(204);
    for (let i = 5; i <= 30; i++) await posted(eve, { thread: first.thread, text: String(i) });
    const over = await post(eve, { thread: first.thread, text: "31" });
    expect(over.statusCode, over.body).toBe(429);
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);
    expect((await edit(eve, first.id, "x")).statusCode).toBe(429);
    expect((await remove(eve, first.id)).statusCode).toBe(429);
    expect((await threads(target, eve))[0]!.comments).toHaveLength(27);
    await posted(dan, { thread: first.thread, text: "hello" });
  });
});
