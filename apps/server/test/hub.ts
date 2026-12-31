// Shared test helpers (US-H1.2, US-H1.3). With HUB_DATABASE_URL set (US-H1.2/AC8) every hub uses that database, emptied
// first. A hub starts with the org admin ADMIN and, unless `signIn: false`, `app.inject` sends the admin's session cookie and
// CSRF token on each request that has no Authorization or Cookie header of its own; `raw` sends requests as they are.
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { buildApp, type HubOptions } from "../src/app";
import type { Role } from "../src/auth/roles";
import { openDatabase } from "../src/db";
import type { Resolver } from "@beepost-hub/runner";

export { fixture, fixtures, GOLDEN, invalid } from "../../../packages/format/test/cases";

export const DATABASE_URL = process.env.HUB_DATABASE_URL || undefined;

async function emptyDatabase(url: string): Promise<void> {
  const d = await openDatabase(url);
  try {
    await d.migrate();
    await d.db.delete(d.t.envSecrets);
    await d.db.delete(d.t.workspaceEnv);
    await d.db.delete(d.t.secretReveals);
    await d.db.delete(d.t.publishEvents);
    await d.db.delete(d.t.comments);
    await d.db.delete(d.t.commentThreads);
    await d.db.delete(d.t.secretKeys);
    await d.db.delete(d.t.apiTokens);
    await d.db.delete(d.t.sessions);
    await d.db.delete(d.t.members);
    await d.db.delete(d.t.userGroupMembers);
    await d.db.delete(d.t.userGroups);
    await d.db.delete(d.t.notebooks);
    await d.db.delete(d.t.collections);
    await d.db.delete(d.t.workspaces);
    await d.db.delete(d.t.users);
    // US-H5.1: groups belong to the hub, not to a workspace or a user, so no cascade above reaches them.
    await d.db.delete(d.t.userGroups);
    // US-H2.5: the search index is another table; a shared Postgres database must not carry a test's rows.
    try { await d.exec("DELETE FROM search_docs"); } catch { /* the first hub makes the table */ }
    // US-H9.1: raw-SQL table, outside d.t.
    try { await d.exec("DELETE FROM page_feedback"); } catch { /* the first hub makes the table */ }
    // US-H9.3: raw-SQL tables, outside d.t.
    try { await d.exec("DELETE FROM page_views"); } catch { /* the first hub makes the table */ }
    try { await d.exec("DELETE FROM search_misses"); } catch { /* the first hub makes the table */ }
    // US-H10.2
    try { await d.exec("DELETE FROM workspace_brand"); } catch { /* the first hub makes the table */ }
    // US-H10.3
    try { await d.exec("DELETE FROM hub_brand"); } catch { /* the first hub makes the table */ }
  } finally {
    await d.close();
  }
}

export const ADMIN = { email: "admin@hub.test", password: "admin-password" };
/** HUB_SECRET_KEY of every test hub (US-H1.4): 32 bytes, base64. */
export const SECRET_KEY = Buffer.alloc(32, 7).toString("base64");

/** Sends one request (app.inject with options). */
export type Send = (opts: InjectOptions) => Promise<LightMyRequestResponse>;
/** A signed-in session: its Cookie header value and its CSRF token. */
export interface Session { cookie: string; csrf: string }

export interface Hub {
  app: FastifyInstance;
  dataDir: string;
  /** app.inject as it is: no session added. */
  raw: Send;
  /** The admin's session that `app.inject` adds (with `signIn`). */
  admin?: Session;
  close(): Promise<void>;
}

export interface StartOptions extends Partial<HubOptions> {
  /** Default true: `app.inject` sends the admin's session, so the US-H1.2 tests keep their calls. */
  signIn?: boolean;
  /** Keep the HUB_DATABASE_URL database as it is (a restart). */
  keepDatabase?: boolean;
}

/** Every host name resolves to 203.0.113.1 (TEST-NET-3): no DNS lookup in tests. */
const OFFLINE: Resolver = async () => [{ address: "203.0.113.1", family: 4 }];

/** A hub on `dataDir` (a new temp folder by default) whose first org admin is ADMIN. */
export async function startHub(dataDir?: string, options: StartOptions = {}): Promise<Hub> {
  const { signIn = true, keepDatabase = false, ...rest } = options;
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), "beepost-hub-")));
  if (DATABASE_URL && !keepDatabase) await emptyDatabase(DATABASE_URL);
  // US-H1.5: a test hub's runs never reach the network — no DNS (every name is a TEST-NET address) and no public
  // address; a test that runs against its own mock server passes `run` with that address allowed.
  const run = { denyPublic: true, resolve: OFFLINE };
  const app = await buildApp({ dataDir: dir, databaseUrl: DATABASE_URL, dev: true, adminEmail: ADMIN.email, adminPassword: ADMIN.password, secretKey: SECRET_KEY, run, ...rest });
  const inject = app.inject.bind(app) as unknown as Send;
  const hub: Hub = {
    app,
    dataDir: dir,
    raw: (opts) => inject(opts),
    async close() {
      await app.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
  if (signIn) {
    const admin = await login(hub.raw, ADMIN.email, ADMIN.password);
    hub.admin = admin;
    (app as unknown as { inject: Send }).inject = (opts) => {
      const headers = (opts.headers ?? {}) as Record<string, unknown>;
      return inject(headers.authorization !== undefined || headers.cookie !== undefined ? opts : withSession(admin, opts));
    };
  }
  return hub;
}

/** API-AUTH-LOGIN; throws unless it answers 200. */
export async function login(send: Send, email: string, password: string): Promise<Session> {
  const res = await send({ method: "POST", url: "/api/auth/login", payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`login ${email}: ${res.statusCode} ${res.body}`);
  return { cookie: String(res.headers["set-cookie"]).split(";")[0]!, csrf: res.json().csrfToken };
}

const headersOf = (opts: InjectOptions) => (opts.headers ?? {}) as Record<string, string>;

/** `opts` sent with `session`'s cookie and CSRF token. */
export const withSession = (session: Session, opts: InjectOptions): InjectOptions =>
  ({ ...opts, headers: { cookie: session.cookie, "x-csrf-token": session.csrf, ...headersOf(opts) } });

/** `opts` sent with `Authorization: Bearer <token>`. */
export const bearer = (token: string, opts: InjectOptions): InjectOptions =>
  ({ ...opts, headers: { authorization: `Bearer ${token}`, ...headersOf(opts) } });

/** Creates a user as the admin (password `<email>-password`) and, with `role`, makes them a member of `ws`. */
export async function addUser(hub: Hub, email: string, role?: Role, ws = "w"): Promise<{ id: string; email: string; password: string }> {
  const password = `${email}-password`;
  const res = await hub.app.inject({ method: "POST", url: "/api/users", payload: { email, password } });
  if (res.statusCode !== 201) throw new Error(res.body);
  if (role) await setRole(hub, email, role, ws);
  return { id: res.json().id, email, password };
}

/** API-MEMBER-SET as the admin. */
export async function setRole(hub: Hub, email: string, role: Role, ws = "w"): Promise<void> {
  const res = await hub.app.inject({ method: "PUT", url: `/api/workspaces/${ws}/members/${email}`, payload: { role } });
  if (res.statusCode !== 200) throw new Error(res.body);
}

export const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** The URL of collection `c` in workspace `w`. */
export const NB = "/api/workspaces/w/collections/c";

export async function collection(app: FastifyInstance, ws = "w", col = "c"): Promise<void> {
  const a = await app.inject({ method: "POST", url: "/api/workspaces", payload: { name: ws } });
  if (a.statusCode !== 201) throw new Error(a.body);
  const b = await app.inject({ method: "POST", url: `/api/workspaces/${ws}/collections`, payload: { name: col } });
  if (b.statusCode !== 201) throw new Error(b.body);
}

/** API-NOTEBOOK-IMPORT with a raw JSON body. */
export const importBytes = (app: FastifyInstance, file: string, bytes: string | Buffer) =>
  app.inject({ method: "POST", url: `${NB}/notebooks?file=${encodeURIComponent(file)}`, headers: { "content-type": "application/json" }, payload: bytes });

/** API-NOTEBOOK-IMPORT with a multipart file. */
export function importMultipart(app: FastifyInstance, filename: string, bytes: Buffer) {
  const boundary = "----beepost-hub-test";
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/json\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return app.inject({ method: "POST", url: `${NB}/notebooks`, headers: { "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
}

/** Every file under `dir` (hidden ones too), `/`-separated, except the default SQLite database. */
export async function filesUnder(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (!prefix && e.name.startsWith(".hub.sqlite")) continue;
    if (e.isDirectory()) out.push(...(await filesUnder(dir, rel)));
    else out.push(rel);
  }
  return out.sort();
}
