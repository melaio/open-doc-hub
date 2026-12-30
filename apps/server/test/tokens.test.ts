// US-H1.3/AC6 — personal API tokens: one workspace, a role no higher than the user's, shown once, stored hashed,
// sent as `Authorization: Bearer`.
import type { InjectOptions } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addUser, bearer, collection, fixture, importBytes, login, NB, setRole, sha256, startHub, withSession, type Hub, type Session } from "./hub";

const NOTEBOOK = fixture("example-get.json");
let hub: Hub;
let bob: Session;

beforeEach(async () => {
  hub = await startHub();
  await collection(hub.app);
  await collection(hub.app, "other", "c");
  await collection(hub.app, "third", "c");
  const res = await importBytes(hub.app, "example-get.json", NOTEBOOK);
  if (res.statusCode !== 201) throw new Error(res.body);
  const user = await addUser(hub, "bob@hub.test", "editor");
  await setRole(hub, user.email, "viewer", "other");
  bob = await login(hub.raw, user.email, user.password);
});
afterEach(() => hub.close());

const create = (body: Record<string, unknown>) => hub.raw(withSession(bob, { method: "POST", url: "/api/tokens", payload: body }));
const read = (): InjectOptions => ({ method: "GET", url: `${NB}/notebooks/example-get.json` });
const save = (): InjectOptions => ({
  method: "PUT", url: `${NB}/notebooks/example-get.json`, headers: { "content-type": "application/json", "if-match": `"${sha256(NOTEBOOK)}"` }, payload: NOTEBOOK,
});
const importAs = (file: string): InjectOptions => ({ method: "POST", url: `${NB}/notebooks?file=${file}`, headers: { "content-type": "application/json" }, payload: NOTEBOOK });

describe("US-H1.3/AC6 API tokens", () => {
  it("is scoped to one workspace, with a role no higher than the user's there", async () => {
    const res = await create({ name: "ci", workspace: "w", role: "editor" });
    expect(res.statusCode).toBe(201);
    expect(res.headers["x-api-id"]).toBe("API-TOKEN-CREATE");
    expect(res.json()).toMatchObject({ id: expect.stringMatching(/^[0-9a-f]{16}$/), name: "ci", workspace: "w", role: "editor" });
    expect((await create({ workspace: "w", role: "viewer" })).statusCode).toBe(201);
    expect((await create({ workspace: "w", role: "owner" })).statusCode).toBe(403);
    expect((await create({ workspace: "other", role: "editor" })).statusCode).toBe(403);
    expect((await create({ workspace: "other", role: "viewer" })).statusCode).toBe(201);
    expect((await create({ workspace: "third", role: "viewer" })).statusCode).toBe(404);
    expect((await create({ workspace: "nope", role: "viewer" })).statusCode).toBe(404);
    expect((await create({ workspace: "w", role: "admin" })).statusCode).toBe(400);
    expect((await create({ role: "viewer" })).statusCode).toBe(400);
  });

  it("is shown once and stored as an argon2id hash", async () => {
    const { id, token } = (await create({ name: "ci", workspace: "w", role: "viewer" })).json();
    expect(token).toMatch(/^bph_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    const secret = (token as string).slice("bph_".length + 16 + 1);
    const list = await hub.raw(withSession(bob, { method: "GET", url: "/api/tokens" }));
    expect(list.json().tokens).toEqual([{ id, name: "ci", workspace: "w", role: "viewer", createdAt: expect.any(String), lastUsedAt: null }]);
    expect(list.body).not.toContain(secret);
    const { db, t } = hub.app.store.database;
    const rows = await db.select().from(t.apiTokens);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.secretHash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(rows)).not.toContain(secret);
  });

  it("works as Authorization: Bearer in its workspace, up to its role, with no CSRF token", async () => {
    const viewer = (await create({ workspace: "w", role: "viewer" })).json().token as string;
    const editor = (await create({ workspace: "w", role: "editor" })).json().token as string;
    const other: InjectOptions = { method: "GET", url: "/api/workspaces/other/collections" };
    const got = await hub.raw(bearer(viewer, read()));
    expect(got.statusCode).toBe(200);
    expect(got.json().file).toBe("example-get.json");
    expect((await hub.raw(bearer(viewer, save()))).statusCode).toBe(403);
    expect((await hub.raw(bearer(editor, save()))).statusCode).toBe(200);
    expect((await hub.raw(bearer(editor, importAs("by-token.json")))).statusCode).toBe(201);
    expect((await hub.raw(withSession(bob, other))).statusCode).toBe(200);
    expect((await hub.raw(bearer(editor, other))).statusCode).toBe(404);
    const flipped = editor.slice(0, -1) + (editor.endsWith("A") ? "B" : "A");
    expect((await hub.raw(bearer(flipped, read()))).statusCode).toBe(401);
    expect((await hub.raw({ ...read(), headers: { authorization: "Bearer nonsense" } })).statusCode).toBe(401);
    expect((await hub.raw({ ...read(), headers: { authorization: `Basic ${editor}` } })).statusCode).toBe(401);
    expect((await hub.raw(bearer(editor, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "viewer" } }))).statusCode).toBe(403);
  });

  it("follows the user's role and membership, and stops once revoked", async () => {
    const { id, token } = (await create({ workspace: "w", role: "editor" })).json();
    expect((await hub.raw(bearer(token, importAs("one.json")))).statusCode).toBe(201);
    await setRole(hub, "bob@hub.test", "viewer");
    expect((await hub.raw(bearer(token, importAs("two.json")))).statusCode).toBe(403);
    expect((await hub.raw(bearer(token, read()))).statusCode).toBe(200);
    expect((await hub.app.inject({ method: "DELETE", url: "/api/workspaces/w/members/bob@hub.test" })).statusCode).toBe(204);
    expect((await hub.raw(bearer(token, read()))).statusCode).toBe(404);
    await setRole(hub, "bob@hub.test", "editor");
    expect((await hub.raw(bearer(token, importAs("three.json")))).statusCode).toBe(201);
    const revoked = await hub.raw(withSession(bob, { method: "DELETE", url: `/api/tokens/${id}` }));
    expect(revoked.statusCode).toBe(204);
    expect(revoked.headers["x-api-id"]).toBe("API-TOKEN-DELETE");
    expect((await hub.raw(bearer(token, read()))).statusCode).toBe(401);
  });
});

describe("H13.1 shared-only tokens (API-TOKEN-CREATE)", () => {
  const tokensOf = async (who: Session) => (await hub.raw(withSession(who, { method: "GET", url: "/api/tokens" }))).json().tokens;

  it("UC-001/AC9: a workspace that shares nothing with the user answers as a missing one, and no token is made", async () => {
    // Bob is in no group and not a member of third.
    const hidden = await create({ workspace: "third", role: "reader" });
    const missing = await create({ workspace: "nope", role: "reader" });
    expect(hidden.statusCode, hidden.body).toBe(404);
    expect(hidden.json()).toEqual({ error: "no workspace third" });
    expect(missing.statusCode, missing.body).toBe(404);
    expect(missing.json()).toEqual({ error: "no workspace nope" });
    expect(await tokensOf(bob)).toEqual([]);
  });

  it("UC-001/AC9: a group reader gets a shared-only token and is refused any role", async () => {
    const ok = async (opts: InjectOptions, code: number) => {
      const res = await hub.app.inject(opts);
      if (res.statusCode !== code) throw new Error(`${res.statusCode} ${res.body}`);
      return res;
    };
    const user = await addUser(hub, "pat@hub.test");
    const group = (await ok({ method: "POST", url: "/api/groups", payload: { name: "Partners" } }, 201)).json().id as string;
    await ok({ method: "PUT", url: `/api/groups/${group}/members/${user.email}` }, 200);
    await ok({ method: "PUT", url: "/api/workspaces/w/guides/intro", headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: "# Intro\n" }, 201);
    await ok({ method: "PUT", url: "/api/workspaces/w/audience", payload: { page: "intro", audience: "groups", groups: [group] } }, 200);
    const pat = await login(hub.raw, user.email, user.password);
    const ask = (role: string) => hub.raw(withSession(pat, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role } }));

    for (const role of ["viewer", "editor", "owner"]) {
      const res = await ask(role);
      expect(res.statusCode, `${role}: ${res.body}`).toBe(403);
    }
    expect(await tokensOf(pat)).toEqual([]);

    const made = await ask("reader");
    expect(made.statusCode, made.body).toBe(201);
    expect(made.json()).toMatchObject({ workspace: "w", role: "reader", token: expect.stringMatching(/^bph_/) });
    expect(await tokensOf(pat)).toEqual([expect.objectContaining({ id: made.json().id, workspace: "w", role: "reader" })]);
  });
});
