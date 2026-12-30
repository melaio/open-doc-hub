// US-H9.1 — page feedback: a member's vote and comment (AC1, AC2), what editors read (AC3), done and reopened (AC4), the
// overview's numbers (AC5). Who may call each endpoint: roles.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultDatabaseUrl } from "../src/config";
import { openDatabase, type Database, type Statement } from "../src/db";
import { DATABASE_URL, addUser, collection, login, startHub, withSession, type Hub, type Session } from "./hub";

const URL = "/api/workspaces/w/feedback";

describe("US-H9.1 page feedback", () => {
  let hub: Hub;
  let viewer: Session;
  beforeAll(async () => {
    hub = await startHub();
    await collection(hub.app);
    const v = await addUser(hub, "viewer@hub.test", "viewer");
    viewer = await login(hub.raw, v.email, v.password);
  });
  afterAll(() => hub.close());

  const vote = (payload: unknown) => hub.raw(withSession(viewer, { method: "POST", url: URL, payload: payload as Record<string, unknown> }));
  const list = async (query = "") => {
    const res = await hub.app.inject({ method: "GET", url: `${URL}${query}` });
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as { pages: { target: { kind: string; path: string }; up: number; down: number; comments: number }[]; entries: { id: string; comment: string; helpful: boolean; status: string; user: { email: string } | null }[] };
  };

  it("AC1, AC2: a member votes; a new vote replaces theirs, with or without a comment", async () => {
    const first = await vote({ target: { kind: "guide", path: "start/install" }, helpful: false, comment: "Missing the auth step" });
    expect(first.statusCode, first.body).toBe(201);
    expect(first.headers["x-api-id"]).toBe("API-FEEDBACK-SEND");
    expect((await vote({ target: { kind: "guide", path: "start/install" }, helpful: true })).statusCode).toBe(201);
    let out = await list();
    expect(out.pages).toEqual([expect.objectContaining({ target: { kind: "guide", path: "start/install" }, up: 1, down: 0, comments: 0 })]);
    expect(out.entries).toEqual([]);

    expect((await vote({ target: { kind: "guide", path: "start/install" }, helpful: false, comment: "  Missing the auth step  " })).statusCode).toBe(201);
    out = await list();
    expect(out.pages[0]).toMatchObject({ up: 0, down: 1, comments: 1 });
    expect(out.entries).toEqual([expect.objectContaining({ comment: "Missing the auth step", helpful: false, status: "open", user: expect.objectContaining({ email: "viewer@hub.test" }) })]);
  });

  it("AC1: a wrong target, vote, comment or status answers 400; an unknown id 404", async () => {
    expect((await vote({ target: { kind: "page", path: "x" }, helpful: true })).statusCode).toBe(400);
    expect((await vote({ target: { kind: "guide", path: " " }, helpful: true })).statusCode).toBe(400);
    expect((await vote({ target: { kind: "guide", path: "x" }, helpful: "yes" })).statusCode).toBe(400);
    expect((await vote({ target: { kind: "guide", path: "x" }, helpful: false, comment: "x".repeat(2001) })).statusCode).toBe(400);
    expect((await hub.app.inject({ method: "PATCH", url: `${URL}/nope`, payload: { status: "done" } })).statusCode).toBe(404);
    expect((await hub.app.inject({ method: "GET", url: `${URL}?status=later` })).statusCode).toBe(400);
  });

  it("AC3-AC5: the most 👎 page first; a comment marked done and reopened; the overview counts", async () => {
    const api = await hub.app.inject({ method: "POST", url: URL, payload: { target: { kind: "api", path: "c GET /ping" }, helpful: true } });
    expect(api.statusCode, api.body).toBe(201);
    const out = await list();
    expect(out.pages.map((p) => p.target.path)).toEqual(["start/install", "c GET /ping"]);

    const overview = (await hub.app.inject({ method: "GET", url: "/api/workspaces/w/overview" })).json();
    expect(overview.feedback).toEqual({ up: 1, down: 1, open: 1 });

    const id = out.entries[0]!.id;
    const done = await hub.app.inject({ method: "PATCH", url: `${URL}/${id}`, payload: { status: "done" } });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toEqual({ id, status: "done" });
    expect((await list("?status=open")).entries).toEqual([]);
    expect((await list("?status=done")).entries.map((e) => e.id)).toEqual([id]);
    expect((await hub.app.inject({ method: "GET", url: "/api/workspaces/w/overview" })).json().feedback.open).toBe(0);
    expect((await hub.app.inject({ method: "PATCH", url: `${URL}/${id}`, payload: { status: "open" } })).statusCode).toBe(200);
    expect((await list("?status=open")).entries.map((e) => e.id)).toEqual([id]);
  });
});

describe("US-H9.1 page feedback in the database", () => {
  let hub: Hub;
  let db: Database;
  let wsId: string;
  beforeAll(async () => {
    hub = await startHub();
    await collection(hub.app);
    db = await openDatabase(DATABASE_URL ?? defaultDatabaseUrl(hub.dataDir));
    wsId = (await db.query<{ id: string }>("SELECT id FROM workspaces WHERE name = 'w'"))[0]!.id;
  });
  afterAll(async () => {
    await db.close();
    await hub.close();
  });

  const row = (id: string, target: string, user: string, helpful: 0 | 1, comment: string, at: string): Statement => ({
    sql: "INSERT INTO page_feedback (id, workspace_id, target_kind, target, user_id, helpful, comment, status, at) VALUES (?, ?, 'guide', ?, ?, ?, ?, 'open', ?)",
    params: [id, wsId, target, user, helpful, comment, at],
  });
  const list = async (query = "") => (await hub.app.inject({ method: "GET", url: `${URL}${query}` })).json() as { pages: { target: { path: string }; up: number; down: number; comments: number; last: string }[]; entries: { id: string; comment: string }[] };
  const votesOn = (path: string) => db.query<{ id: string; comment: string }>(`SELECT id, comment FROM page_feedback WHERE target = '${path}'`);

  it("AC3, AC5: with more than 1 000 votes, every page, count and open comment is there, the most 👎 first", async () => {
    const OLD = "2020-01-01T00:00:00.000Z";
    const NEW = "2026-01-01T00:00:00.000Z";
    await db.batch([
      ...[0, 1, 2].map((i) => row(`old-${i}`, "old/page", `u${i}`, 0, `old ${i}`, OLD)),
      ...Array.from({ length: 1200 }, (_, i) => row(`new-${i}`, "busy/page", `u${i}`, i < 2 ? 0 : 1, `new ${i}`, NEW)),
    ]);
    const all = await list();
    expect(all.pages).toEqual([
      { target: { kind: "guide", path: "old/page" }, up: 0, down: 3, comments: 3, last: OLD },
      { target: { kind: "guide", path: "busy/page" }, up: 1198, down: 2, comments: 1200, last: NEW },
    ]);
    expect(all.entries).toHaveLength(1203);
    expect((await hub.app.inject({ method: "PATCH", url: `${URL}/old-0`, payload: { status: "done" } })).statusCode).toBe(200);
    const open = await list("?status=open");
    expect(open.pages).toEqual(all.pages);
    expect(open.entries).toHaveLength(1202);
    expect(open.entries.slice(-2).map((e) => e.id).sort()).toEqual(["old-1", "old-2"]);
    expect((await list("?status=done")).entries.map((e) => e.id)).toEqual(["old-0"]);
    expect((await hub.app.inject({ method: "GET", url: "/api/workspaces/w/overview" })).json().feedback).toEqual({ up: 1198, down: 5, open: 1202 });
  });

  it("AC2: votes sent at the same time leave one, and the database refuses a second", async () => {
    const sent = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      hub.app.inject({ method: "POST", url: URL, payload: { target: { kind: "guide", path: "race" }, helpful: i % 2 === 0, comment: `vote ${i}` } })));
    expect(sent.map((r) => r.statusCode)).toEqual(Array(8).fill(201));
    const kept = await votesOn("race");
    expect(kept).toHaveLength(1);
    expect(sent.map((r) => r.json().id)).toContain(kept[0]!.id);

    await db.batch([row("one", "twice", "u1", 1, "first", "2026-01-01T00:00:00.000Z")]);
    await expect(db.batch([row("two", "twice", "u1", 0, "second", "2026-01-02T00:00:00.000Z")])).rejects.toThrow();
    expect((await votesOn("twice")).map((r) => r.id)).toEqual(["one"]);
  });

  it("AC2: a database that already holds a member's votes twice keeps the newest on start-up", async () => {
    await db.exec("DROP INDEX IF EXISTS page_feedback_vote");
    await db.batch([
      row("a", "dup", "u1", 1, "older", "2026-01-01T00:00:00.000Z"),
      row("c", "dup", "u1", 0, "newest", "2026-01-02T00:00:00.000Z"),
      row("b", "dup", "u1", 0, "same time", "2026-01-02T00:00:00.000Z"),
      row("d", "dup", "u2", 1, "someone else", "2026-01-01T00:00:00.000Z"),
    ]);
    await db.migrate();
    expect((await votesOn("dup")).map((r) => r.id).sort()).toEqual(["c", "d"]);
    await expect(db.batch([row("e", "dup", "u1", 1, "again", "2026-01-03T00:00:00.000Z")])).rejects.toThrow();
  });
});
