// US-H1.3/AC1, AC2, AC3, AC7 — the first org admin, login, user management and CSRF.
import type { InjectOptions } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOGIN_WINDOW_MS } from "../src/auth/service";
import { configFromEnv } from "../src/config";
import { addUser, ADMIN, bearer, collection, login, setRole, sha256, startHub, withSession, type Hub, type StartOptions } from "./hub";

const hubs: Hub[] = [];
async function start(options?: StartOptions, dataDir?: string): Promise<Hub> {
  const hub = await startHub(dataDir, options);
  hubs.push(hub);
  return hub;
}
afterEach(async () => {
  vi.useRealTimers();
  for (const hub of hubs.splice(0)) await hub.close();
});

/** A Fastify logger that keeps its lines. */
function logLines() {
  const lines: string[] = [];
  return { lines, logger: { level: "info", stream: { write: (line: string) => void lines.push(line) } } };
}

const loginReq = (email: string, password: string): InjectOptions => ({ method: "POST", url: "/api/auth/login", payload: { email, password } });
const me: InjectOptions = { method: "GET", url: "/api/auth/me" };

describe("US-H1.3/AC1 first org admin", () => {
  it("reads HUB_ADMIN_EMAIL and HUB_ADMIN_PASSWORD", () => {
    expect(configFromEnv({ HUB_ADMIN_EMAIL: "root@hub.test", HUB_ADMIN_PASSWORD: "root-password" }))
      .toMatchObject({ adminEmail: "root@hub.test", adminPassword: "root-password" });
    expect(configFromEnv({}).adminEmail).toBeUndefined();
  });

  it("creates the first org admin from them on an empty database, with an argon2id password hash", async () => {
    const log = logLines();
    const hub = await start({ signIn: false, logger: log.logger });
    const session = await login(hub.raw, ADMIN.email, ADMIN.password);
    expect((await hub.raw(withSession(session, me))).json().user).toMatchObject({ email: ADMIN.email, admin: true, disabled: false });
    const { db, t } = hub.app.store.database;
    const rows = await db.select().from(t.users);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(log.lines.join("")).not.toContain("/setup?token=");
  });

  it("logs a one-time setup URL when they are not set; its token creates the first admin once", async () => {
    const log = logLines();
    const hub = await start({ signIn: false, adminEmail: undefined, adminPassword: undefined, publicUrl: "https://hub.example/", logger: log.logger });
    const line = log.lines.find((l) => l.includes("/setup?token="));
    expect(line).toContain("https://hub.example/setup?token=");
    const token = /setup\?token=([A-Za-z0-9_-]+)/.exec(line!)![1];
    const { db, t } = hub.app.store.database;
    expect(await db.select().from(t.users)).toHaveLength(0);
    const setup = (body: Record<string, unknown>) => hub.raw({ method: "POST", url: "/api/auth/setup", payload: body });
    expect((await setup({ token: "wrong", ...ADMIN })).statusCode).toBe(403);
    const ok = await setup({ token, ...ADMIN });
    expect(ok.statusCode).toBe(201);
    expect(ok.headers["x-api-id"]).toBe("API-AUTH-SETUP");
    expect(ok.json().user).toMatchObject({ email: ADMIN.email, admin: true });
    expect((await setup({ token, email: "second@hub.test", password: "second-password" })).statusCode).toBe(403);
    await login(hub.raw, ADMIN.email, ADMIN.password);
    expect((await db.select().from(t.users)).map((u) => u.email)).toEqual([ADMIN.email]);
  });

  it("does nothing on a database that already has users", async () => {
    const first = await startHub(undefined, { signIn: false });
    await first.app.close();
    const log = logLines();
    const hub = await start({ signIn: false, keepDatabase: true, adminEmail: "other@hub.test", adminPassword: "other-password", logger: log.logger }, first.dataDir);
    expect(log.lines.join("")).not.toContain("/setup?token=");
    const { db, t } = hub.app.store.database;
    expect((await db.select().from(t.users)).map((u) => u.email)).toEqual([ADMIN.email]);
  });
});

describe("US-H1.3/AC2 login", () => {
  it("sets an HttpOnly session cookie for the right password; the session is kept server-side", async () => {
    const hub = await start({ signIn: false });
    const res = await hub.raw(loginReq(ADMIN.email, ADMIN.password));
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-AUTH-LOGIN");
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/^hub_session=[A-Za-z0-9_-]{43}; /);
    expect(cookie).toContain("; HttpOnly");
    expect(cookie).toContain("; SameSite=Lax");
    expect(res.json()).toMatchObject({ user: { email: ADMIN.email }, csrfToken: expect.any(String) });
    const sid = cookie.slice("hub_session=".length, cookie.indexOf(";"));
    const { db, t } = hub.app.store.database;
    expect((await db.select().from(t.sessions)).map((s) => s.id)).toEqual([sha256(sid)]);
    const session = { cookie: cookie.split(";")[0]!, csrf: res.json().csrfToken };
    expect((await hub.raw(withSession(session, me))).statusCode).toBe(200);
    expect((await hub.raw(me)).statusCode).toBe(401);
    expect((await hub.raw(withSession(session, { method: "POST", url: "/api/auth/logout" }))).statusCode).toBe(204);
    expect((await hub.raw(withSession(session, me))).statusCode).toBe(401);
  });

  it("answers 401 to a wrong password and 429 after 10 failures in 15 minutes for one account", async () => {
    const hub = await start();
    const bob = await addUser(hub, "bob@hub.test");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    for (let i = 0; i < 10; i++) expect((await hub.raw(loginReq(ADMIN.email, "wrong-password"))).statusCode).toBe(401);
    const locked = await hub.raw(loginReq(ADMIN.email, ADMIN.password));
    expect(locked.statusCode).toBe(429);
    expect(locked.headers["set-cookie"]).toBeUndefined();
    expect((await hub.raw(loginReq(" Admin@Hub.test ", ADMIN.password))).statusCode).toBe(429);
    expect((await hub.raw(loginReq("nobody@hub.test", "wrong-password"))).statusCode).toBe(401);
    expect((await hub.raw(loginReq(bob.email, bob.password))).statusCode).toBe(200);
    vi.setSystemTime(Date.now() + LOGIN_WINDOW_MS + 1000);
    expect((await hub.raw(loginReq(ADMIN.email, ADMIN.password))).statusCode).toBe(200);
  });
});

describe("US-H1.3/AC3 users", () => {
  it("an org admin creates, lists, resets and disables users; a disabled user's sessions and tokens stop at once", async () => {
    const hub = await start();
    await collection(hub.app);
    const create = (payload: Record<string, unknown>) => hub.app.inject({ method: "POST", url: "/api/users", payload });
    const created = await create({ email: " Bob@Hub.test ", password: "bob-password", name: "Bob" });
    expect(created.statusCode).toBe(201);
    expect(created.headers["x-api-id"]).toBe("API-USER-CREATE");
    const bob = created.json();
    expect(bob).toEqual({ id: expect.any(String), email: "bob@hub.test", name: "Bob", admin: false, disabled: false, createdAt: expect.any(String) });
    expect((await create({ email: "bob@hub.test", password: "other-password" })).statusCode).toBe(409);
    expect((await create({ email: "not-an-email", password: "bob-password" })).statusCode).toBe(400);
    expect((await create({ email: "short@hub.test", password: "short" })).statusCode).toBe(400);
    const list = await hub.app.inject({ method: "GET", url: "/api/users" });
    expect(list.json().users.map((u: { email: string }) => u.email)).toEqual([ADMIN.email, "bob@hub.test"]);
    expect(list.body).not.toContain("argon2");

    await setRole(hub, "bob@hub.test", "editor");
    const session = await login(hub.raw, "bob@hub.test", "bob-password");
    const token = (await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "editor" } }))).json().token as string;
    const cols: InjectOptions = { method: "GET", url: "/api/workspaces/w/collections" };
    expect((await hub.raw(withSession(session, cols))).statusCode).toBe(200);
    expect((await hub.raw(bearer(token, cols))).statusCode).toBe(200);

    const update = (payload: Record<string, unknown>) => hub.app.inject({ method: "PATCH", url: `/api/users/${bob.id}`, payload });
    const reset = await update({ password: "new-bob-password" });
    expect(reset.statusCode).toBe(200);
    expect(reset.headers["x-api-id"]).toBe("API-USER-UPDATE");
    expect((await hub.raw(withSession(session, cols))).statusCode).toBe(401);
    expect((await hub.raw(loginReq("bob@hub.test", "bob-password"))).statusCode).toBe(401);
    const again = await login(hub.raw, "bob@hub.test", "new-bob-password");

    const disabled = await update({ disabled: true });
    expect(disabled.json()).toMatchObject({ disabled: true });
    expect((await hub.raw(withSession(again, cols))).statusCode).toBe(401);
    expect((await hub.raw(bearer(token, cols))).statusCode).toBe(401);
    expect((await hub.raw(loginReq("bob@hub.test", "new-bob-password"))).statusCode).toBe(401);

    expect((await update({ disabled: false })).json()).toMatchObject({ disabled: false });
    await login(hub.raw, "bob@hub.test", "new-bob-password");
    expect((await hub.raw(bearer(token, cols))).statusCode).toBe(401);
    expect((await hub.app.inject({ method: "PATCH", url: "/api/users/nope", payload: { disabled: true } })).statusCode).toBe(404);
  });

  it("only an org admin's session manages users", async () => {
    const hub = await start();
    await collection(hub.app);
    const bob = await addUser(hub, "bob@hub.test", "owner");
    const session = await login(hub.raw, bob.email, bob.password);
    const token = (await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "owner" } }))).json().token as string;
    const adminToken = (await hub.app.inject({ method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "owner" } })).json().token as string;
    const calls: InjectOptions[] = [
      { method: "GET", url: "/api/users" },
      { method: "POST", url: "/api/users", payload: { email: "eve@hub.test", password: "eve-password" } },
      { method: "PATCH", url: `/api/users/${bob.id}`, payload: { admin: true } },
    ];
    for (const call of calls) {
      expect((await hub.raw(call)).statusCode).toBe(401);
      expect((await hub.raw(withSession(session, call))).statusCode).toBe(403);
      expect((await hub.raw(bearer(token, call))).statusCode).toBe(403);
      expect((await hub.raw(bearer(adminToken, call))).statusCode).toBe(403);
    }
  });

  it("keeps one active org admin", async () => {
    const hub = await start();
    const self = (await hub.app.inject(me)).json().user;
    expect((await hub.app.inject({ method: "PATCH", url: `/api/users/${self.id}`, payload: { disabled: true } })).statusCode).toBe(409);
    expect((await hub.app.inject({ method: "PATCH", url: `/api/users/${self.id}`, payload: { admin: false } })).statusCode).toBe(409);
  });
});

describe("US-H1.3/AC7 CSRF", () => {
  it("refuses cookie-authenticated writes without the session's CSRF token; reads and Bearer writes need none", async () => {
    const hub = await start();
    await collection(hub.app);
    const admin = hub.admin!;
    const other = await login(hub.raw, ADMIN.email, ADMIN.password);
    const create = (name: string, headers: Record<string, string>): InjectOptions => ({ method: "POST", url: "/api/workspaces/w/collections", headers, payload: { name } });
    expect((await hub.raw(create("a", { cookie: admin.cookie }))).statusCode).toBe(403);
    expect((await hub.raw(create("b", { cookie: admin.cookie, "x-csrf-token": "wrong" }))).statusCode).toBe(403);
    expect((await hub.raw(create("f", { cookie: admin.cookie, "x-csrf-token": other.csrf }))).statusCode).toBe(403);
    expect((await hub.raw({ method: "DELETE", url: "/api/workspaces/w/collections/c/notebooks/x.json", headers: { cookie: admin.cookie } })).statusCode).toBe(403);
    expect((await hub.raw(create("d", { cookie: admin.cookie, "x-csrf-token": admin.csrf }))).statusCode).toBe(201);
    expect((await hub.raw({ method: "GET", url: "/api/workspaces/w/collections", headers: { cookie: admin.cookie } })).statusCode).toBe(200);
    const token = (await hub.app.inject({ method: "POST", url: "/api/tokens", payload: { workspace: "w", role: "editor" } })).json().token as string;
    expect((await hub.raw(create("e", { authorization: `Bearer ${token}` }))).statusCode).toBe(201);
    const names = (await hub.app.inject({ method: "GET", url: "/api/workspaces/w/collections" })).json().collections.map((c: { name: string }) => c.name);
    expect(names).toEqual(["c", "d", "e"]);
  });
});
