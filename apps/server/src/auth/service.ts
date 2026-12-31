// Local users, sessions, API tokens and workspace members (US-H1.3). Passwords and token secrets are stored as
// argon2id hashes; a session id is 256 random bits, kept server-side as its sha256.
import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database, Tables } from "../db";
import type { AudienceStore } from "../storage/audience";
import { HubError } from "../storage/errors";
import { Locks } from "../storage/files";
import { isRole, isTokenRole, lowerOf, rank, type Role, type TokenRole } from "./roles";
import { hashSecret, randomToken, sameText, sha256, verifySecret } from "./secrets";

export const SESSION_COOKIE = "hub_session";
export const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
/** AC2: this many failed logins for one account within LOGIN_WINDOW_MS answer 429. */
export const LOGIN_LIMIT = 10;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 1024;
/** `bph_<16 hex id>_<43 base64url secret>`: the id finds the row, the secret is checked against its hash. */
const TOKEN = /^bph_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;
/** US-H3.4: a token's last use is written at most this often. */
const TOUCH_MS = 60 * 1000;

type UserRow = Tables["users"]["$inferSelect"];
type UserSet = Partial<Tables["users"]["$inferInsert"]>;

export interface User { id: string; email: string; name: string; admin: boolean; disabled: boolean; createdAt: string }
export interface Principal {
  user: User;
  via: "session" | "token";
  /** A session's stored id (the sha256 of the cookie's) and its CSRF token (AC7). */
  session?: { id: string; csrf: string };
  /** A token's id, workspace and role (AC6). */
  token?: { id: string; workspaceId: string; role: TokenRole };
}
/** id: the user's id, which API-WORKSPACE-TRANSFER names (US-H3.1/AC4). */
export interface Member { id: string; email: string; name: string; role: Role }
export interface TokenInfo { id: string; name: string; workspace: string; role: TokenRole; createdAt: string; lastUsedAt: string | null }
/** US-H3.3/AC1 (API-USER-WORKSPACES): where a user has access. */
export interface UserAccess { workspaces: { name: string; role: Role }[]; tokens: number }
export interface AuthLog { info(message: string): void; warn(message: string): void }

const now = () => new Date().toISOString();
const userOf = (r: UserRow): User => ({
  id: r.id, email: r.email, name: r.name, admin: r.orgRole === "admin", disabled: r.disabledAt !== null, createdAt: r.createdAt,
});

function emailOf(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) throw new HubError(400, "a valid email is required");
  return email;
}

function passwordOf(value: unknown): string {
  if (typeof value !== "string" || value.length < MIN_PASSWORD || value.length > MAX_PASSWORD) {
    throw new HubError(400, `the password needs ${MIN_PASSWORD} to ${MAX_PASSWORD} characters`);
  }
  return value;
}

function nameOf(value: unknown, fallback: string): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string" || !value.trim()) throw new HubError(400, "the name must be a non-empty string");
  return value.trim().slice(0, 200);
}

function flagOf(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") throw new HubError(400, `${what} must be true or false`);
  return value;
}

/** A cookie's value in a Cookie header. */
export function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(";") ?? []) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim() || undefined;
  }
  return undefined;
}

export class AuthService {
  private readonly locks = new Locks();
  /** AC2: failed login times per email (lower case). */
  private readonly failures = new Map<string, number[]>();
  /** Checked when the email is unknown, so a wrong email takes as long as a wrong password. */
  private dummy?: Promise<string>;
  /** AC1: the one-time setup token, while the hub has no user and no admin env vars. */
  private setupToken?: string;

  constructor(readonly database: Database) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  // First org admin (AC1)

  async bootstrap(opts: { adminEmail?: string; adminPassword?: string; publicUrl: string }, log: AuthLog): Promise<void> {
    if (await this.hasUsers()) return;
    if (opts.adminEmail && opts.adminPassword) {
      const admin = await this.createUser({ email: opts.adminEmail, password: opts.adminPassword, admin: true });
      log.info(`created the first org admin ${admin.email} from HUB_ADMIN_EMAIL`);
      return;
    }
    this.setupToken = randomToken();
    log.warn(`no user yet: open ${opts.publicUrl.replace(/\/+$/, "")}/setup?token=${this.setupToken} to create the first org admin (the link works once)`);
  }

  /** API-AUTH-SETUP: the setup token creates the first org admin, once. */
  async setup(token: unknown, email: unknown, password: unknown, name?: unknown): Promise<User> {
    const expected = this.setupToken;
    if (!expected || typeof token !== "string" || !sameText(token, expected)) throw new HubError(403, "the setup link is wrong or already used");
    return this.locks.run("setup", async () => {
      if (this.setupToken !== expected || (await this.hasUsers())) throw new HubError(403, "the setup link is wrong or already used");
      const user = await this.createUser({ email, password, name, admin: true });
      this.setupToken = undefined;
      return user;
    });
  }

  // Users (AC3)

  async listUsers(): Promise<User[]> {
    const rows = await this.db.select().from(this.t.users).orderBy(asc(this.t.users.email));
    return rows.map(userOf);
  }

  async createUser(input: { email: unknown; password: unknown; name?: unknown; admin?: unknown }): Promise<User> {
    const email = emailOf(input.email);
    const password = passwordOf(input.password);
    const name = nameOf(input.name, email.slice(0, email.indexOf("@")));
    const admin = input.admin === undefined ? false : flagOf(input.admin, "admin");
    return this.locks.run("users", async () => {
      if (await this.userByEmail(email)) throw new HubError(409, `user ${email} already exists`);
      const row: UserRow = {
        id: randomUUID(), email, name, passwordHash: await hashSecret(password), orgRole: admin ? "admin" : "member", disabledAt: null, createdAt: now(),
      };
      await this.db.insert(this.t.users).values(row);
      return userOf(row);
    });
  }

  /**
   * API-USER-UPDATE: rename, change the email (US-H3.3/AC2: 409 when taken), reset the password, disable or enable, make
   * or unmake an org admin.
   */
  async updateUser(id: string, patch: Record<string, unknown>): Promise<User> {
    return this.locks.run("users", async () => {
      const row = await this.userById(id);
      if (!row) throw new HubError(404, `no user ${id}`);
      const set: UserSet = {};
      if (patch.name !== undefined) set.name = nameOf(patch.name, row.name);
      if (patch.email !== undefined) {
        const email = emailOf(patch.email);
        if (email !== row.email) {
          if (await this.userByEmail(email)) throw new HubError(409, `user ${email} already exists`);
          set.email = email;
        }
      }
      if (patch.password !== undefined) set.passwordHash = await hashSecret(passwordOf(patch.password));
      if (patch.disabled !== undefined) set.disabledAt = flagOf(patch.disabled, "disabled") ? (row.disabledAt ?? now()) : null;
      if (patch.admin !== undefined) set.orgRole = flagOf(patch.admin, "admin") ? "admin" : "member";
      const next: UserRow = {
        ...row,
        name: set.name ?? row.name,
        email: set.email ?? row.email,
        passwordHash: set.passwordHash ?? row.passwordHash,
        orgRole: set.orgRole ?? row.orgRole,
        disabledAt: set.disabledAt === undefined ? row.disabledAt : set.disabledAt,
      };
      const wasActiveAdmin = row.orgRole === "admin" && row.disabledAt === null;
      const isActiveAdmin = next.orgRole === "admin" && next.disabledAt === null;
      if (wasActiveAdmin && !isActiveAdmin && (await this.activeAdmins()) <= 1) throw new HubError(409, "the hub needs at least one active org admin");
      if (Object.keys(set).length) await this.db.update(this.t.users).set(set).where(eq(this.t.users.id, id));
      // AC3: a disabled user is signed out and loses their tokens at once; a new password signs out every session, and
      // so does a new email (US-H3.3/AC2).
      if (next.disabledAt !== null || set.passwordHash || set.email) await this.db.delete(this.t.sessions).where(eq(this.t.sessions.userId, id));
      if (next.disabledAt !== null) await this.db.delete(this.t.apiTokens).where(eq(this.t.apiTokens.userId, id));
      return userOf(next);
    });
  }

  /** US-H3.3/AC1 (API-USER-WORKSPACES): the workspaces the user is a member of, with the role, and their token count. */
  async userAccess(id: string): Promise<UserAccess> {
    if (!(await this.userById(id))) throw new HubError(404, `no user ${id}`);
    const rows = await this.db.select({ name: this.t.workspaces.name, role: this.t.members.role }).from(this.t.members)
      .innerJoin(this.t.workspaces, eq(this.t.workspaces.id, this.t.members.workspaceId))
      .where(and(eq(this.t.members.userId, id), isNull(this.t.workspaces.deletedAt)))
      .orderBy(asc(this.t.workspaces.name));
    const tokens = await this.db.select({ id: this.t.apiTokens.id }).from(this.t.apiTokens).where(eq(this.t.apiTokens.userId, id));
    return { workspaces: rows.flatMap((r) => (isRole(r.role) ? [{ name: r.name, role: r.role }] : [])), tokens: tokens.length };
  }

  /**
   * US-H3.3/AC3, AC4 (API-USER-OFFBOARD): disables the user and deletes their sessions, API tokens, memberships and
   * group memberships (US-H5.1/AC4) and forge accounts (US-H11.7/AC5) in one transaction. Refused with 409, nothing changed, while they are the only owner of a workspace (listed in
   * `workspaces`) or the last active org admin. The row stays, so notebooks they saved keep their name (AC5).
   */
  async offboard(id: string): Promise<User> {
    return this.locks.run("users", async () => {
      const row = await this.userById(id);
      if (!row) throw new HubError(404, `no user ${id}`);
      const sole = await this.soleOwnerOf(id);
      if (sole.length) {
        throw new HubError(409, `${row.email} is the only owner of ${sole.join(", ")}: transfer ${sole.length > 1 ? "them" : "it"} first`, { workspaces: sole });
      }
      if (row.orgRole === "admin" && row.disabledAt === null && (await this.activeAdmins()) <= 1) {
        throw new HubError(409, "the hub needs at least one active org admin");
      }
      const disabledAt = row.disabledAt ?? now();
      await this.database.batch([
        { sql: "UPDATE users SET disabled_at = ? WHERE id = ?", params: [disabledAt, id] },
        { sql: "DELETE FROM sessions WHERE user_id = ?", params: [id] },
        { sql: "DELETE FROM api_tokens WHERE user_id = ?", params: [id] },
        { sql: "DELETE FROM members WHERE user_id = ?", params: [id] },
        // US-H5.1/AC4: and their group memberships.
        { sql: "DELETE FROM user_group_members WHERE user_id = ?", params: [id] },
        // US-H11.7/AC5: and their GitHub and GitLab tokens.
        { sql: "DELETE FROM forge_accounts WHERE user_id = ?", params: [id] },
      ]);
      return userOf({ ...row, disabledAt });
    });
  }

  // Sessions (AC2, AC7)

  /** API-AUTH-LOGIN: a new session for the right password; 401 for a wrong one, 429 after LOGIN_LIMIT failures. */
  async login(emailIn: unknown, password: unknown): Promise<{ sid: string; csrf: string; user: User }> {
    if (typeof emailIn !== "string" || typeof password !== "string") throw new HubError(400, "send email and password");
    const email = emailIn.trim().toLowerCase();
    if (this.recentFailures(email) >= LOGIN_LIMIT) throw new HubError(429, "too many failed logins for this account: try again later");
    const row = await this.userByEmail(email);
    const ok = row && row.disabledAt === null
      ? await verifySecret(row.passwordHash, password)
      : (await verifySecret(await this.dummyHash(), password)) && false;
    if (!ok || !row) {
      this.failures.set(email, [...(this.failures.get(email) ?? []), Date.now()]);
      throw new HubError(401, "wrong email or password");
    }
    this.failures.delete(email);
    const sid = randomToken();
    const csrf = randomToken();
    const at = Date.now();
    await this.db.insert(this.t.sessions).values({
      id: sha256(sid), userId: row.id, csrf, createdAt: new Date(at).toISOString(), expiresAt: new Date(at + SESSION_MS).toISOString(),
    });
    return { sid, csrf, user: userOf(row) };
  }

  async logout(p: Principal): Promise<void> {
    if (p.session) await this.db.delete(this.t.sessions).where(eq(this.t.sessions.id, p.session.id));
  }

  /** Who sends a request: `Authorization: Bearer <token>` first, else the session cookie; 401 for neither. */
  async principal(authorization: string | undefined, cookies: string | undefined): Promise<Principal> {
    if (authorization !== undefined) {
      const m = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
      const p = m ? await this.byToken(m[1]!) : undefined;
      if (!p) throw new HubError(401, "the API token is wrong or revoked, or its user is disabled");
      return p;
    }
    const sid = cookieValue(cookies, SESSION_COOKIE);
    const p = sid ? await this.bySession(sid) : undefined;
    if (!p) throw new HubError(401, "sign in first");
    return p;
  }

  /** AC7: a write signed in by cookie must carry the session's CSRF token; a Bearer request needs none. */
  checkCsrf(p: Principal, header: unknown): void {
    if (!p.session) return;
    if (typeof header !== "string" || !sameText(header, p.session.csrf)) throw new HubError(403, "send the session's CSRF token in X-CSRF-Token");
  }

  // Workspace roles and members (AC4, AC5)

  /** `p`'s role in workspace `wsName`: an org admin's session is owner everywhere; a token is capped by its role, and a shared-only one has none. */
  async roleIn(p: Principal, wsName: unknown): Promise<Role | undefined> {
    const ws = typeof wsName === "string" ? await this.workspaceByName(wsName) : undefined;
    if (p.token) {
      if (p.token.role === "reader" || !ws || ws.id !== p.token.workspaceId) return undefined;
      const own = p.user.admin ? "owner" : await this.memberRole(ws.id, p.user.id);
      return own && lowerOf(own, p.token.role);
    }
    if (p.user.admin) return "owner";
    return ws && (await this.memberRole(ws.id, p.user.id));
  }

  /** The workspaces `p` sees in API-WORKSPACE-LIST; undefined means all of them (an org admin's session). */
  async visibleWorkspaces(p: Principal): Promise<Set<string> | undefined> {
    if (p.token) {
      const ws = await this.tokenWorkspace(p.token);
      return new Set(ws && (await this.roleIn(p, ws)) ? [ws] : []);
    }
    if (p.user.admin) return undefined;
    const rows = await this.db.select({ name: this.t.workspaces.name }).from(this.t.members)
      .innerJoin(this.t.workspaces, eq(this.t.workspaces.id, this.t.members.workspaceId))
      .where(and(eq(this.t.members.userId, p.user.id), isNull(this.t.workspaces.deletedAt)));
    return new Set(rows.map((r) => r.name));
  }

  /** The name of a token's workspace; undefined once that is in the trash. */
  async tokenWorkspace(token: { workspaceId: string }): Promise<string | undefined> {
    const [ws] = await this.db.select({ name: this.t.workspaces.name }).from(this.t.workspaces)
      .where(and(eq(this.t.workspaces.id, token.workspaceId), isNull(this.t.workspaces.deletedAt)));
    return ws?.name;
  }

  /** A new workspace's creator is its first owner. */
  async addOwner(wsName: string, userId: string): Promise<void> {
    const ws = await this.workspaceOrThrow(wsName);
    await this.db.insert(this.t.members).values({ workspaceId: ws.id, userId, role: "owner" });
  }

  async members(wsName: string): Promise<Member[]> {
    const ws = await this.workspaceOrThrow(wsName);
    const rows = await this.db.select({ id: this.t.users.id, email: this.t.users.email, name: this.t.users.name, role: this.t.members.role })
      .from(this.t.members)
      .innerJoin(this.t.users, eq(this.t.users.id, this.t.members.userId))
      .where(eq(this.t.members.workspaceId, ws.id))
      .orderBy(asc(this.t.users.email));
    return rows.map((r) => ({ id: r.id, email: r.email, name: r.name, role: r.role as Role }));
  }

  /** API-MEMBER-SET: adds the user or changes their role; the last owner can't step down (409). */
  async setMember(wsName: string, emailIn: unknown, role: unknown): Promise<Member> {
    if (!isRole(role)) throw new HubError(400, "role must be owner, editor or viewer");
    const wanted: Role = role;
    const ws = await this.workspaceOrThrow(wsName);
    const email = emailOf(emailIn);
    const user = await this.userByEmail(email);
    if (!user) throw new HubError(404, `no user ${email}`);
    return this.locks.run(`members:${ws.id}`, async () => {
      const current = await this.memberRole(ws.id, user.id);
      if (current === "owner" && wanted !== "owner") await this.keepAnOwner(ws.id);
      if (current) {
        await this.db.update(this.t.members).set({ role: wanted })
          .where(and(eq(this.t.members.workspaceId, ws.id), eq(this.t.members.userId, user.id)));
      } else {
        await this.db.insert(this.t.members).values({ workspaceId: ws.id, userId: user.id, role: wanted });
      }
      return { id: user.id, email: user.email, name: user.name, role: wanted };
    });
  }

  /** API-MEMBER-REMOVE: the last owner can't be removed (409). */
  async removeMember(wsName: string, emailIn: unknown): Promise<void> {
    const ws = await this.workspaceOrThrow(wsName);
    const email = emailOf(emailIn);
    const user = await this.userByEmail(email);
    await this.locks.run(`members:${ws.id}`, async () => {
      const current = user && (await this.memberRole(ws.id, user.id));
      if (!user || !current) throw new HubError(404, `${email} is not a member of ${ws.name}`);
      if (current === "owner") await this.keepAnOwner(ws.id);
      await this.db.delete(this.t.members).where(and(eq(this.t.members.workspaceId, ws.id), eq(this.t.members.userId, user.id)));
    });
  }

  /**
   * US-H3.1/AC4 (API-WORKSPACE-TRANSFER): member `userId` becomes an owner and the caller an editor, in one UPDATE (so
   * one transaction on both databases). A target who isn't a member, or is the caller, is refused with 400. An org admin
   * who isn't a member only promotes the target.
   */
  async transfer(p: Principal, wsName: string, userId: unknown): Promise<Member[]> {
    if (typeof userId !== "string" || !userId) throw new HubError(400, "userId is required");
    if (userId === p.user.id) throw new HubError(400, "pick another member: you can't transfer a workspace to yourself");
    const ws = await this.workspaceOrThrow(wsName);
    await this.locks.run(`members:${ws.id}`, async () => {
      if (!(await this.memberRole(ws.id, userId))) throw new HubError(400, `that user is not a member of ${ws.name}: add them first`);
      const m = this.t.members;
      await this.db.update(m)
        .set({ role: sql`CASE WHEN "user_id" = ${userId} THEN 'owner' ELSE 'editor' END` })
        .where(and(eq(m.workspaceId, ws.id), inArray(m.userId, [userId, p.user.id])));
    });
    return this.members(ws.name);
  }

  // API tokens (AC6)

  /**
   * API-TOKEN-CREATE: one workspace, a role no higher than the user's there; the token is in this answer only. H13: whoever
   * reads the workspace's docs, as a member or through `readers`, may make a shared-only (`reader`) one.
   */
  async createToken(p: Principal, input: Record<string, unknown>, readers: Pick<AudienceStore, "readerSight">): Promise<TokenInfo & { token: string }> {
    const role = input.role;
    if (!isTokenRole(role)) throw new HubError(400, "role must be owner, editor, viewer or reader");
    if (typeof input.workspace !== "string" || !input.workspace) throw new HubError(400, "workspace is required");
    const name = nameOf(input.name, "token");
    const ws = await this.workspaceByName(input.workspace);
    const own = ws && (await this.roleIn(p, ws.name));
    if (!ws || !(own || (await readers.readerSight(p.user.id, ws.name)))) throw new HubError(404, `no workspace ${input.workspace}`);
    if (role !== "reader" && !own) throw new HubError(403, `${ws.name} shares only its docs with you: the token's role can only be reader`);
    if (role !== "reader" && own && rank(role) > rank(own)) throw new HubError(403, `your role in ${ws.name} is ${own}: a token can't have more`);
    const id = randomBytes(8).toString("hex");
    const secret = randomToken();
    const createdAt = now();
    await this.db.insert(this.t.apiTokens).values({
      id, userId: p.user.id, workspaceId: ws.id, name, role, secretHash: await hashSecret(secret), createdAt,
    });
    return { id, name, workspace: ws.name, role, createdAt, lastUsedAt: null, token: `bph_${id}_${secret}` };
  }

  /** API-TOKEN-LIST: the user's tokens, without their secrets. */
  async listTokens(userId: string): Promise<TokenInfo[]> {
    const rows = await this.db.select({
      id: this.t.apiTokens.id, name: this.t.apiTokens.name, workspace: this.t.workspaces.name, role: this.t.apiTokens.role, createdAt: this.t.apiTokens.createdAt,
      lastUsedAt: this.t.apiTokens.lastUsedAt,
    })
      .from(this.t.apiTokens)
      .innerJoin(this.t.workspaces, eq(this.t.workspaces.id, this.t.apiTokens.workspaceId))
      .where(and(eq(this.t.apiTokens.userId, userId), isNull(this.t.workspaces.deletedAt)))
      .orderBy(asc(this.t.apiTokens.createdAt));
    return rows.map((r) => ({ ...r, role: r.role as TokenRole }));
  }

  /** API-TOKEN-DELETE: revokes one of the user's tokens. */
  async deleteToken(userId: string, id: string): Promise<void> {
    const mine = () => and(eq(this.t.apiTokens.id, id), eq(this.t.apiTokens.userId, userId));
    const [row] = await this.db.select({ id: this.t.apiTokens.id }).from(this.t.apiTokens).where(mine());
    if (!row) throw new HubError(404, `no token ${id}`);
    await this.db.delete(this.t.apiTokens).where(mine());
  }

  // Helpers

  private async hasUsers(): Promise<boolean> {
    return (await this.db.select({ id: this.t.users.id }).from(this.t.users).limit(1)).length > 0;
  }

  private async activeAdmins(): Promise<number> {
    const rows = await this.db.select({ disabledAt: this.t.users.disabledAt }).from(this.t.users).where(eq(this.t.users.orgRole, "admin"));
    return rows.filter((r) => r.disabledAt === null).length;
  }

  private async userByEmail(email: string): Promise<UserRow | undefined> {
    const [row] = await this.db.select().from(this.t.users).where(eq(this.t.users.email, email));
    return row;
  }

  private async userById(id: string): Promise<UserRow | undefined> {
    const [row] = await this.db.select().from(this.t.users).where(eq(this.t.users.id, id));
    return row;
  }

  private async workspaceByName(name: string): Promise<{ id: string; name: string } | undefined> {
    const [row] = await this.db.select({ id: this.t.workspaces.id, name: this.t.workspaces.name }).from(this.t.workspaces)
      .where(and(eq(this.t.workspaces.name, name), isNull(this.t.workspaces.deletedAt)));
    return row;
  }

  /** US-H3.2: whether `p` may see, restore or purge the trashed items of workspace `workspaceId`: an org admin or an owner. */
  async ownsWorkspaceId(p: Principal, workspaceId: string): Promise<boolean> {
    if (p.user.admin && !p.token) return true;
    return (await this.memberRole(workspaceId, p.user.id)) === "owner";
  }

  /** US-H4.6/AC3: whether `p` may see and restore the trashed notebooks and guides of workspace `workspaceId`: an org admin, an owner or an editor. */
  async editsWorkspaceId(p: Principal, workspaceId: string): Promise<boolean> {
    if (p.user.admin && !p.token) return true;
    const role = await this.memberRole(workspaceId, p.user.id);
    return role !== undefined && rank(role) >= rank("editor");
  }

  private async workspaceOrThrow(name: string): Promise<{ id: string; name: string }> {
    const ws = await this.workspaceByName(name);
    if (!ws) throw new HubError(404, `no workspace ${name}`);
    return ws;
  }

  private async memberRole(workspaceId: string, userId: string): Promise<Role | undefined> {
    const [row] = await this.db.select({ role: this.t.members.role }).from(this.t.members)
      .where(and(eq(this.t.members.workspaceId, workspaceId), eq(this.t.members.userId, userId)));
    return row && isRole(row.role) ? row.role : undefined;
  }

  /** US-H3.3/AC4: the workspaces whose only owner is `userId`, by name. */
  private async soleOwnerOf(userId: string): Promise<string[]> {
    const m = this.t.members;
    const owned = await this.db.select({ workspaceId: m.workspaceId, name: this.t.workspaces.name }).from(m)
      .innerJoin(this.t.workspaces, eq(this.t.workspaces.id, m.workspaceId))
      .where(and(eq(m.userId, userId), eq(m.role, "owner"), isNull(this.t.workspaces.deletedAt)));
    const out: string[] = [];
    for (const w of owned) {
      const owners = await this.db.select({ userId: m.userId }).from(m).where(and(eq(m.workspaceId, w.workspaceId), eq(m.role, "owner")));
      if (owners.length <= 1) out.push(w.name);
    }
    return out.sort();
  }

  /** AC4: 409 unless the workspace keeps another owner. */
  private async keepAnOwner(workspaceId: string): Promise<void> {
    const owners = await this.db.select({ userId: this.t.members.userId }).from(this.t.members)
      .where(and(eq(this.t.members.workspaceId, workspaceId), eq(this.t.members.role, "owner")));
    if (owners.length <= 1) throw new HubError(409, "a workspace needs at least one owner");
  }

  /** AC2: the failures of the last LOGIN_WINDOW_MS for `email`; older ones are dropped. */
  private recentFailures(email: string): number {
    const since = Date.now() - LOGIN_WINDOW_MS;
    const recent = (this.failures.get(email) ?? []).filter((at) => at > since);
    if (recent.length) this.failures.set(email, recent);
    else this.failures.delete(email);
    return recent.length;
  }

  private dummyHash(): Promise<string> {
    return (this.dummy ??= hashSecret(randomToken()));
  }

  private async bySession(sid: string): Promise<Principal | undefined> {
    const id = sha256(sid);
    const [s] = await this.db.select().from(this.t.sessions).where(eq(this.t.sessions.id, id));
    if (!s) return undefined;
    if (s.expiresAt <= now()) {
      await this.db.delete(this.t.sessions).where(eq(this.t.sessions.id, id));
      return undefined;
    }
    const row = await this.userById(s.userId);
    if (!row || row.disabledAt !== null) return undefined;
    return { user: userOf(row), via: "session", session: { id, csrf: s.csrf } };
  }

  private async byToken(text: string): Promise<Principal | undefined> {
    const m = TOKEN.exec(text);
    if (!m) return undefined;
    const [tok] = await this.db.select().from(this.t.apiTokens).where(eq(this.t.apiTokens.id, m[1]!));
    if (!tok || !isTokenRole(tok.role)) return undefined;
    const row = await this.userById(tok.userId);
    if (!row || row.disabledAt !== null || !(await verifySecret(tok.secretHash, m[2]!))) return undefined;
    // US-H3.4: SCR-ACCOUNT-TOKENS shows when the token was last used.
    if (!tok.lastUsedAt || Date.parse(tok.lastUsedAt) < Date.now() - TOUCH_MS) {
      await this.db.update(this.t.apiTokens).set({ lastUsedAt: now() }).where(eq(this.t.apiTokens.id, tok.id));
    }
    return { user: userOf(row), via: "token", token: { id: tok.id, workspaceId: tok.workspaceId, role: tok.role } };
  }
}
