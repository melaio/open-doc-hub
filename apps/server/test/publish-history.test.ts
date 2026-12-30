// US-H5.6 — every audience, page slug and site slug change records the user, the time, the target and the old and new
// values (AC1); API-PUBLISH-HISTORY gives a workspace's entries newest first, 50 a page, to owners only (AC2). Also the
// server side of AC3: a deleted group has no name, an offboarded user keeps theirs.
import { afterEach, describe, expect, it } from "vitest";
import { addUser, collection, login, startHub, withSession, type Hub, type Send } from "./hub";

const HISTORY = "/api/workspaces/w/publish/history";
const AUDIENCE = "/api/workspaces/w/audience";

interface Entry {
  at: string;
  user: { email: string; name: string; disabled: boolean } | null;
  kind: string;
  target: Record<string, string>;
  old: unknown;
  new: unknown;
}
interface Page { entries: Entry[]; page: number; next: number | null }

let hub: Hub;
afterEach(() => hub?.close());

const admin: Send = (o) => hub.app.inject(o);

async function start(): Promise<void> {
  hub = await startHub(undefined, { publicDocs: true });
  await collection(hub.app);
  for (const path of ["start/quick", "top"]) {
    const res = await hub.app.inject({ method: "PUT", url: `/api/workspaces/w/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\ntitle: ${path}\n---\nHello\n` });
    expect(res.statusCode, res.body).toBe(201);
  }
}

async function as(email: string, role: "viewer" | "editor" | "owner"): Promise<{ send: Send; id: string }> {
  const user = await addUser(hub, email, role);
  const session = await login(hub.raw, user.email, user.password);
  return { send: (o) => hub.raw(withSession(session, o)), id: user.id };
}

async function history(send: Send = admin, query = ""): Promise<Page> {
  const res = await send({ method: "GET", url: `${HISTORY}${query}` });
  expect(res.statusCode, res.body).toBe(200);
  expect(res.headers["x-api-id"]).toBe("API-PUBLISH-HISTORY");
  return res.json();
}

async function ok(send: Send, method: "PUT", url: string, payload: Record<string, unknown>): Promise<void> {
  const res = await send({ method, url, payload });
  expect(res.statusCode, res.body).toBe(200);
}

describe("US-H5.6 publish history", () => {
  it("AC1: each audience, slug and site change records the user, time, target and old and new values; no change, no entry", async () => {
    await start();
    const owner = await as("own@hub.test", "owner");
    // A second owner, so the first may be offboarded below.
    await addUser(hub, "own2@hub.test", "owner");
    const g = await hub.app.inject({ method: "POST", url: "/api/groups", payload: { name: "Partners" } });
    expect(g.statusCode, g.body).toBe(201);
    const group = g.json().id as string;
    const t0 = new Date(Date.now() - 1000).toISOString();

    await ok(owner.send, "PUT", AUDIENCE, { folder: "start", audience: "public" });
    await ok(owner.send, "PUT", AUDIENCE, { folder: "start", audience: "public" }); // the same again: no entry
    await ok(owner.send, "PUT", AUDIENCE, { page: "top", audience: "groups", groups: [group] });
    await ok(owner.send, "PUT", AUDIENCE, { page: "top", audience: "inherit" });
    await ok(owner.send, "PUT", "/api/workspaces/w/slug", { page: "start/quick", slug: "quickstart" });
    await ok(owner.send, "PUT", "/api/workspaces/w/slug", { api: "c", slug: "core" });
    await ok(owner.send, "PUT", "/api/workspaces/w/site", { slug: "w-docs" });
    // A refused change records nothing.
    expect((await owner.send({ method: "PUT", url: "/api/workspaces/w/site", payload: { slug: "api" } })).statusCode).toBe(409);
    expect((await owner.send({ method: "PUT", url: AUDIENCE, payload: { page: "top", audience: "everyone" } })).statusCode).toBe(400);

    const { entries, page, next } = await history();
    expect({ page, next }).toEqual({ page: 1, next: null });
    expect(entries.map((e) => [e.kind, e.target])).toEqual([
      ["site", { type: "site" }],
      ["slug", { type: "api", api: "c" }],
      ["slug", { type: "page", path: "start/quick" }],
      ["audience", { type: "page", path: "top" }],
      ["audience", { type: "page", path: "top" }],
      ["audience", { type: "folder", path: "start" }],
    ]);
    for (const e of entries) {
      expect(e.user).toMatchObject({ email: "own@hub.test", disabled: false });
      expect(e.at > t0 && !Number.isNaN(Date.parse(e.at))).toBe(true);
    }
    const partners = { audience: "groups", groups: [{ id: group, name: "Partners" }] };
    expect(entries.map((e) => ({ old: e.old, new: e.new }))).toEqual([
      { old: { slug: null, own: false }, new: { slug: "w-docs", own: true } },
      { old: { slug: "c", own: false }, new: { slug: "core", own: true } },
      { old: { slug: "quick", own: false }, new: { slug: "quickstart", own: true } },
      { old: partners, new: null },
      { old: null, new: partners },
      { old: null, new: { audience: "public", groups: [] } },
    ]);

    // AC3's server side: a deleted group has no name any more; an offboarded user keeps their name and email.
    expect((await hub.app.inject({ method: "DELETE", url: `/api/groups/${group}` })).statusCode).toBe(204);
    const off = await hub.app.inject({ method: "POST", url: `/api/users/${owner.id}/offboard` });
    expect(off.statusCode, off.body).toBe(200);
    const after = (await history()).entries;
    expect(after[3]!.old).toEqual({ audience: "groups", groups: [{ id: group, name: null }] });
    expect(after[0]!.user).toMatchObject({ email: "own@hub.test", disabled: true });
    expect(typeof after[0]!.user!.name).toBe("string");
  });

  it("AC2: newest first, 50 a page; an editor and a viewer get 403", async () => {
    await start();
    for (let i = 0; i < 55; i++) await ok(admin, "PUT", AUDIENCE, { page: "top", audience: i % 2 ? "inherit" : "members" });
    const first = await history();
    expect(first.entries).toHaveLength(50);
    expect(first.next).toBe(2);
    const ats = first.entries.map((e) => e.at);
    expect(new Set(ats).size).toBe(50);
    expect([...ats].sort().reverse()).toEqual(ats);
    // The last change (i = 54) comes first.
    expect(first.entries[0]).toMatchObject({ old: null, new: { audience: "members", groups: [] } });
    const second = await history(admin, "?page=2");
    expect(second).toMatchObject({ page: 2, next: null });
    expect(second.entries).toHaveLength(5);
    expect(second.entries[4]!.at < ats[49]!).toBe(true);
    expect(second.entries[4]).toMatchObject({ old: null, new: { audience: "members", groups: [] } });
    expect((await history(admin, "?page=3")).entries).toEqual([]);
    for (const bad of ["0", "x", "1.5"]) expect((await admin({ method: "GET", url: `${HISTORY}?page=${bad}` })).statusCode).toBe(400);

    const editor = await as("ed@hub.test", "editor");
    const viewer = await as("vi@hub.test", "viewer");
    expect((await editor.send({ method: "GET", url: HISTORY })).statusCode).toBe(403);
    expect((await viewer.send({ method: "GET", url: HISTORY })).statusCode).toBe(403);
  });
});
