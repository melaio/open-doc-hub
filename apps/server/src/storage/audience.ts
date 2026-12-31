// US-H5.2: who reads each part of a workspace's docs portal (spec H5). An audience is set on a guide folder or page, an
// API (a collection with an OpenAPI document), an OpenAPI tag folder or an endpoint; one without its own takes the
// nearest ancestor's, else members. Rows live in doc_audiences keyed by (workspace, kind, path): a guide page is its
// path, a guide folder its path and `/`; an API is its collection's id (so a collection rename keeps them), a tag folder
// `<id>/tags/<folder path>` and an endpoint `<id>/ops/<METHOD /path>`. Guide and OpenAPI files on disk never change.
// US-H12.3: all of a workspace's guides have one too, the ancestor of every page and folder: its key is ALL_GUIDES.
import { and, eq, inArray, isNull, notLike } from "drizzle-orm";
import type { RefNode } from "@beepost-hub/openapi";
import type { Database, Statement, Tables } from "../db";
import { docKey, type SharedDocs } from "../search";
import { endpointId, type ApiRefStore } from "./apiref";
import { HubError } from "./errors";
import { publishEntries, type AudienceValue } from "./history";
import { guidePath, pagesOf, type GuideNode, type GuideStore } from "./guides";
import { checkName } from "./paths";
import { guideThreadsMoved, threadsResynced } from "./threads";

export type Audience = "members" | "groups" | "public";
export const AUDIENCES: readonly Audience[] = ["members", "groups", "public"];

/** What an audience is set on: a guide page or folder, an API, one of its tag folders or one of its endpoints. */
export type Target =
  | { type: "page" | "folder"; path: string }
  | { type: "api"; api: string }
  | { type: "tag" | "endpoint"; api: string; path: string };

/** US-H12.3: what an audience is set on, all of the workspace's guides included (nothing else hangs on those: no comment, no slug). */
export type AudienceTarget = Target | { type: "guides" };
/** US-H12.3: the key of all guides, last on every guide's path. A page's path is never empty, so none has it. */
const ALL_GUIDES = "";

export interface Setting { audience: Audience; groups: { id: string; name: string }[] }
/**
 * API-AUDIENCE-GET (AC2): the target's own setting, its effective one and the target that one comes from (null: default).
 * pages: for all guides only, how many pages take their audience (US-H12.3/AC5).
 */
export interface AudienceView { target: AudienceTarget; own: Setting | null; effective: Setting; from: AudienceTarget | null; pages?: number }
/** AC5: the API sidebar's marks: the API's effective audience, then the tag folders and endpoints not read by members. */
export interface RefMarks { api: Audience; tags: Record<string, Audience>; ops: Record<string, Audience> }

/**
 * US-H5.3: what a caller reads in a workspace: all of it (a member), or what the audiences share with them (a group
 * reader): `groups` audiences naming one of their groups, and `public` ones while HUB_PUBLIC_DOCS is on.
 */
export type Sight = { all: true } | { all: false; groups: ReadonlySet<string>; publicDocs: boolean };
export const ALL: Sight = { all: true };

/** US-H6.6/AC4: the pages of a tree: the kind of their threads and the page a thread's key is, undefined for any other key. */
export interface CommentTree { wsId: string; kind: string; pageOf(key: string): string | undefined }

type Row = Tables["docAudiences"]["$inferSelect"];
interface Located {
  wsId: string;
  kind: "guide" | "apiref";
  /** The target's key, then its ancestors' from the nearest. */
  keys: string[];
  opKey?: string;
  targetOf(key: string): AudienceTarget;
}

const now = () => new Date().toISOString();
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** A row's group ids; [] for none or a bad value. */
export function idsOf(groupIds: string | undefined): string[] {
  if (!groupIds) return [];
  try {
    const v: unknown = JSON.parse(groupIds);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const audienceOf = (row?: { audience: string }): Audience =>
  row && (AUDIENCES as readonly string[]).includes(row.audience) ? (row.audience as Audience) : "members";
const sameSetting = (a?: Row, b?: Row): boolean =>
  audienceOf(a) === audienceOf(b) && idsOf(a?.groupIds).sort().join() === idsOf(b?.groupIds).sort().join();

/** US-H5.3: whether `sight` reads what an effective setting covers (none: members, which a reader never reads). */
export function sees(sight: Sight, setting?: { audience: string; groupIds: string }): boolean {
  if (sight.all) return true;
  const a = audienceOf(setting);
  if (a === "public") return sight.publicDocs;
  return a === "groups" && idsOf(setting?.groupIds).some((id) => sight.groups.has(id));
}

/** The target a request names: `page`, `folder`, `api`, `api` and `tag`, or `api` and `endpoint`; 400 otherwise. */
export function targetOf(input: unknown): Target {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const page = text(o.page), folder = text(o.folder), api = text(o.api), tag = text(o.tag), endpoint = text(o.endpoint);
  if ([page, folder, api].filter(Boolean).length !== 1 || ((tag || endpoint) && !api) || (tag && endpoint)) {
    throw new HubError(400, "name one target: page, folder, api, api and tag, or api and endpoint");
  }
  if (page) return { type: "page", path: guidePath(page) };
  if (folder) return { type: "folder", path: guidePath(folder) };
  const col = checkName("collection", api);
  if (tag) return { type: "tag", api: col, path: tag };
  if (endpoint) return { type: "endpoint", api: col, path: endpointId(endpoint) };
  return { type: "api", api: col };
}

/** US-H12.3/AC1: the target of an audience request: `guides` ("all") alone, or one of targetOf's; 400 otherwise. */
export function audienceTargetOf(input: unknown): AudienceTarget {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (o.guides === undefined) return targetOf(o);
  if (o.guides !== "all" || ["page", "folder", "api", "tag", "endpoint"].some((k) => o[k] !== undefined)) {
    throw new HubError(400, "guides is \"all\", and the only target");
  }
  return { type: "guides" };
}

/** The API, tag folder or endpoint whose key is `key`, in API `api` (collection `colId`). */
export function refTarget(api: string, colId: string, key: string): Target {
  const tags = `${colId}/tags/`;
  const ops = `${colId}/ops/`;
  return key.startsWith(tags) ? { type: "tag", api, path: key.slice(tags.length) }
    : key.startsWith(ops) ? { type: "endpoint", api, path: key.slice(ops.length) }
      : { type: "api", api };
}

/** US-H6.4/AC1: what a group reader is told of a hidden page and of a missing one: only what they asked for. */
function noPage(target: Target): string {
  if (!("api" in target)) return `no guide ${target.type === "page" ? "" : "folder "}${target.path}`;
  if (target.type === "api") return `no API ${target.api}`;
  return `no ${target.type === "tag" ? "tag folder" : "endpoint"} ${target.path} in API ${target.api}`;
}

/** A guide page's or folder's key, then its folders' from the nearest and all guides': page a/b/c → a/b/c, a/b/, a/, "". */
function guideKeys(type: "page" | "folder", path: string): string[] {
  const parts = path.split("/");
  const out = type === "page" ? [path] : [];
  for (let i = parts.length - (type === "page" ? 1 : 0); i >= 1; i--) out.push(`${parts.slice(0, i).join("/")}/`);
  return [...out, ALL_GUIDES];
}

const guideTarget = (key: string): AudienceTarget => (key === ALL_GUIDES ? { type: "guides" } : key.endsWith("/") ? { type: "folder", path: key.slice(0, -1) } : { type: "page", path: key });

export function hasFolder(nodes: GuideNode[], path: string): boolean {
  return nodes.some((n) => n.kind === "group" && (n.path === path || (path.startsWith(`${n.path}/`) && hasFolder(n.children, path))));
}

/** The pages under guide folder `folder`, at any depth. */
export function pagesUnder(nodes: GuideNode[], folder: string): string[] {
  return pagesOf(nodes).flatMap((p) => (p.path.startsWith(`${folder}/`) ? [p.path] : []));
}

/** The tag folder at `path` and its parents, nearest first; undefined when the tree has none. */
function refTrail(nodes: RefNode[], path: string): string[] | undefined {
  for (const n of nodes) {
    if (n.kind !== "group") continue;
    if (n.path === path) return [n.path];
    if (path.startsWith(`${n.path}/`)) {
      const t = refTrail(n.children, path);
      if (t) return [...t, n.path];
    }
  }
  return undefined;
}

export class AudienceStore {
  constructor(
    readonly database: Database,
    private readonly guides: GuideStore,
    private readonly apiref: ApiRefStore,
    /** HUB_PUBLIC_DOCS: whether `public` audiences are read by anyone (US-H5.3: by group readers so far). */
    private readonly publicDocs = false,
  ) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /** AC2, AC3 (API-AUDIENCE-GET): one query over the target and its ancestors. */
  async get(ws: unknown, target: AudienceTarget): Promise<AudienceView> {
    const at = await this.locate(ws, target);
    const rows = await this.rows(at.wsId, at.kind, at.keys);
    const by = new Map(rows.map((r) => [r.path, r]));
    const own = by.get(at.keys[0]!);
    const nearest = at.keys.find((k) => by.has(k));
    const names = await this.groupNames(rows.flatMap((r) => idsOf(r.groupIds)));
    const setting = (r: Row): Setting => ({
      audience: audienceOf(r),
      groups: idsOf(r.groupIds).flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])),
    });
    return {
      target,
      own: own ? setting(own) : null,
      effective: nearest !== undefined ? setting(by.get(nearest)!) : { audience: "members", groups: [] },
      from: nearest !== undefined ? at.targetOf(nearest) : null,
      ...(target.type === "guides" ? { pages: await this.followers(ws, at.wsId) } : {}),
    };
  }

  /**
   * AC1 (API-AUDIENCE-SET): stores members, groups (at least one known group id) or public; inherit clears the target's
   * own setting. Public while HUB_PUBLIC_DOCS is off answers 409. The caller's role is the route's to check.
   */
  async set(ws: unknown, target: AudienceTarget, body: Record<string, unknown>, opts: { publicDocs: boolean; user: string }): Promise<AudienceView> {
    const audience = body.audience;
    if (audience !== "inherit" && !(AUDIENCES as readonly unknown[]).includes(audience)) {
      throw new HubError(400, "audience is members, groups, public or inherit");
    }
    if (audience === "public" && !opts.publicDocs) {
      throw new HubError(409, "public docs are off on this hub: an org admin turns them on with HUB_PUBLIC_DOCS=on");
    }
    let groupIds: string[] = [];
    if (audience === "groups") {
      const raw = Array.isArray(body.groups) ? body.groups : [];
      groupIds = [...new Set(raw.filter((x): x is string => typeof x === "string" && !!x))];
      if (!groupIds.length || groupIds.length !== raw.length) throw new HubError(400, "a groups audience names at least one group, by id");
      const g = this.t.userGroups;
      const known = await this.db.select({ id: g.id }).from(g).where(inArray(g.id, groupIds));
      if (known.length !== groupIds.length) throw new HubError(400, "a group of that audience doesn't exist");
    }
    const at = await this.locate(ws, target);
    const key = at.keys[0]!;
    const [prev] = await this.rows(at.wsId, at.kind, [key]);
    const old: AudienceValue | null = prev ? { audience: audienceOf(prev), groups: idsOf(prev.groupIds) } : null;
    const next: AudienceValue | null = audience === "inherit" ? null : { audience: audience as Audience, groups: groupIds };
    // One transaction: a failure never leaves the target without its setting (it would inherit, maybe public).
    const statements: Statement[] = [{ sql: "DELETE FROM doc_audiences WHERE workspace_id = ? AND kind = ? AND path = ?", params: [at.wsId, at.kind, key] }];
    if (audience !== "inherit") {
      statements.push({
        sql: "INSERT INTO doc_audiences (workspace_id, kind, path, audience, group_ids, op_key, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        params: [at.wsId, at.kind, key, audience, JSON.stringify(groupIds), at.opKey ?? null, opts.user, now()],
      });
    }
    // US-H5.6/AC1: the change's history entry, in the same transaction (none when nothing changes).
    statements.push(...publishEntries({ workspaceId: at.wsId, userId: opts.user, kind: "audience", target: { ...target }, old, next }));
    await this.database.batch(statements);
    return this.get(ws, target);
  }

  /**
   * API-GUIDE-MOVE: whether moving guide page or folder `target` to `to` changes its effective audience (it keeps its own
   * setting; without one it would take the new place's).
   */
  async moveChanges(ws: unknown, target: { type: "page" | "folder"; path: string }, to: string): Promise<boolean> {
    const at = await this.locate(ws, target);
    const toKeys = guideKeys(target.type, to).slice(1);
    const rows = await this.rows(at.wsId, "guide", [...new Set([...at.keys, ...toKeys])]);
    const by = new Map(rows.map((r) => [r.path, r]));
    if (by.has(at.keys[0]!)) return false;
    const near = (keys: string[]) => keys.map((k) => by.get(k)).find(Boolean);
    return !sameSetting(near(at.keys.slice(1)), near(toKeys));
  }

  /**
   * AC4: the settings of a moved guide page, or of a folder and everything in it, go with it (one transaction), and so do
   * its comment threads (US-H6.3/AC2, AC4).
   */
  async movedGuide(ws: string, from: string, to: string, folder: boolean): Promise<void> {
    const wsId = await this.workspaceId(checkName("workspace", ws));
    const da = this.t.docAudiences;
    const rows = await this.db.select({ path: da.path }).from(da).where(and(eq(da.workspaceId, wsId), eq(da.kind, "guide")));
    const fromKey = folder ? `${from}/` : from;
    const toKey = folder ? `${to}/` : to;
    const hit = (path: string, key: string) => (folder ? path.startsWith(key) : path === key);
    const statements: Statement[] = [];
    // Settings left at the new place by a page removed on disk go first.
    for (const r of rows) {
      if (hit(r.path, toKey)) statements.push({ sql: "DELETE FROM doc_audiences WHERE workspace_id = ? AND kind = 'guide' AND path = ?", params: [wsId, r.path] });
    }
    for (const r of rows) {
      if (!hit(r.path, fromKey)) continue;
      statements.push({
        sql: "UPDATE doc_audiences SET path = ? WHERE workspace_id = ? AND kind = 'guide' AND path = ?",
        params: [`${toKey}${r.path.slice(fromKey.length)}`, wsId, r.path],
      });
    }
    statements.push(guideThreadsMoved(wsId, from, to, folder));
    await this.database.batch(statements);
  }

  /**
   * H14.6: while a page moves between two repositories it is at both paths: page `to` gets the own audience of page `from`,
   * which keeps it, so neither copy is ever read under its folder's. Without `from`, `to` loses its own. One transaction.
   */
  async copiedGuide(ws: string, from: string | undefined, to: string): Promise<void> {
    const wsId = await this.workspaceId(checkName("workspace", ws));
    const statements: Statement[] = [{ sql: "DELETE FROM doc_audiences WHERE workspace_id = ? AND kind = 'guide' AND path = ?", params: [wsId, to] }];
    if (from !== undefined) {
      statements.push({
        sql: "INSERT INTO doc_audiences (workspace_id, kind, path, audience, group_ids, op_key, updated_by, updated_at) "
          + "SELECT workspace_id, kind, CAST(? AS TEXT), audience, group_ids, op_key, updated_by, updated_at FROM doc_audiences WHERE workspace_id = ? AND kind = 'guide' AND path = ?",
        params: [to, wsId, from],
      });
    }
    await this.database.batch(statements);
  }

  /**
   * AC4: after an OpenAPI re-sync of `col`, an endpoint's setting follows its operation by key (operationId), else by
   * method and path; the settings of endpoints that left the API are dropped. One transaction. US-H6.3/AC3: its comment
   * threads follow it the same way; those of endpoints that left are orphaned.
   */
  async resynced(ws: string, col: string, ops: { key: string; method: string; path: string }[]): Promise<void> {
    const wsId = await this.workspaceId(checkName("workspace", ws));
    const colId = await this.collectionId(wsId, checkName("collection", col));
    const prefix = `${colId}/ops/`;
    const da = this.t.docAudiences;
    const rows = (await this.db.select().from(da).where(and(eq(da.workspaceId, wsId), eq(da.kind, "apiref")))).filter((r) => r.path.startsWith(prefix));
    const byKey = new Map(ops.map((o) => [o.key, o]));
    const byId = new Map(ops.map((o) => [`${o.method.toUpperCase()} ${o.path}`, o]));
    const find = (opKey: string | null, id: string) => (opKey ? byKey.get(opKey) : undefined) ?? byId.get(id);
    const statements: Statement[] = await threadsResynced(this.database, wsId, colId, find);
    for (const r of rows) statements.push({ sql: "DELETE FROM doc_audiences WHERE workspace_id = ? AND kind = 'apiref' AND path = ?", params: [wsId, r.path] });
    const kept = new Set<string>();
    for (const r of rows) {
      const op = find(r.opKey, r.path.slice(prefix.length));
      if (!op) continue;
      const path = `${prefix}${op.method.toUpperCase()} ${op.path}`;
      if (kept.has(path)) continue;
      kept.add(path);
      statements.push({
        sql: "INSERT INTO doc_audiences (workspace_id, kind, path, audience, group_ids, op_key, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        params: [wsId, "apiref", path, r.audience, r.groupIds, op.key, r.updatedBy, r.updatedAt],
      });
    }
    if (statements.length) await this.database.batch(statements);
  }

  /**
   * AC5 (API-APIREF-GET): the API's effective audience, and that of each tag folder (by path) and endpoint (by id) whose
   * audience is not members: the API sidebar's marks.
   */
  async refMarks(ws: unknown, col: unknown, tree: RefNode[]): Promise<RefMarks> {
    const { colId, own: rows } = await this.apiRows(ws, col);
    const own = new Map([...rows].map(([path, r]) => [path, audienceOf(r)]));
    const out: RefMarks = { api: own.get(colId) ?? "members", tags: {}, ops: {} };
    const walk = (nodes: RefNode[], inherited: Audience) => {
      for (const n of nodes) {
        if (n.kind === "group") {
          const a = own.get(`${colId}/tags/${n.path}`) ?? inherited;
          if (a !== "members") out.tags[n.path] = a;
          walk(n.children, a);
        } else {
          const a = own.get(`${colId}/ops/${n.id}`) ?? inherited;
          if (a !== "members") out.ops[n.id] = a;
        }
      }
    };
    walk(tree, out.api);
    return out;
  }

  /**
   * US-H5.3/AC1: what of API `col` `sight` reads: undefined for all of it, else a test on "METHOD /path"; the 404 of a
   * collection without a document when it reads none of it.
   */
  async apiKeep(ws: unknown, col: unknown, sight: Sight): Promise<((id: string) => boolean) | undefined> {
    if (sight.all) return undefined;
    const ops = await this.visibleOps(ws, col, sight);
    if (!ops.size) throw new HubError(404, `collection ${String(col)} has no OpenAPI document: import one first`);
    return (id) => ops.has(id);
  }

  /** US-H5.3/AC1: the endpoints of API `col` whose effective audience `sight` reads, by id. */
  async visibleOps(ws: unknown, col: unknown, sight: Sight): Promise<Set<string>> {
    const { ref } = await this.apiref.endpoints(ws, col);
    const { colId, own } = await this.apiRows(ws, col);
    const out = new Set<string>();
    const walk = (nodes: RefNode[], inherited?: Row) => {
      for (const n of nodes) {
        if (n.kind === "group") walk(n.children, own.get(`${colId}/tags/${n.path}`) ?? inherited);
        else if (sees(sight, own.get(`${colId}/ops/${n.id}`) ?? inherited)) out.add(n.id);
      }
    };
    walk(ref.tree, own.get(colId));
    return out;
  }

  /**
   * US-H5.3: a signed-in non-member's sight in workspace `ws`; undefined when no audience there shares anything with
   * them (the workspace then answers them 404, as to anyone outside it). H13: a shared-only token's too, whatever role
   * its user has.
   */
  async readerSight(userId: string, ws: unknown): Promise<Sight | undefined> {
    return this.sightIn(ws, () => this.sightOf(userId));
  }

  /**
   * US-H5.4: a signed-out visitor's sight in workspace `ws`: its public audiences while HUB_PUBLIC_DOCS is on;
   * undefined (the site's 404) when it is off, when `ws` is missing or in the trash, or when nothing in it is public.
   */
  async publicSight(ws: unknown): Promise<Sight | undefined> {
    if (!this.publicDocs) return undefined;
    return this.sightIn(ws, async () => ({ all: false, groups: new Set<string>(), publicDocs: true }));
  }

  /** `sight` in workspace `ws` when some audience there shares something with it, else undefined. */
  private async sightIn(ws: unknown, sightOf: () => Promise<Sight>): Promise<Sight | undefined> {
    if (typeof ws !== "string") return undefined;
    const w = this.t.workspaces;
    const [row] = await this.db.select({ id: w.id }).from(w).where(and(eq(w.name, ws), isNull(w.deletedAt)));
    if (!row) return undefined;
    const sight = await sightOf();
    const da = this.t.docAudiences;
    // US-H4.6: not a trashed guide's (path `~<id>`): it shares nothing until it is restored.
    const rows = await this.db.select({ audience: da.audience, groupIds: da.groupIds }).from(da).where(and(eq(da.workspaceId, row.id), notLike(da.path, "~%")));
    return rows.some((r) => sees(sight, r)) ? sight : undefined;
  }

  /** US-H5.3/AC2: the workspaces whose audiences share something with non-member `userId`, by name. */
  async readerWorkspaces(userId: string): Promise<Set<string>> {
    const sight = await this.sightOf(userId);
    const da = this.t.docAudiences;
    const w = this.t.workspaces;
    const rows = await this.db.select({ name: w.name, audience: da.audience, groupIds: da.groupIds }).from(da)
      .innerJoin(w, eq(w.id, da.workspaceId)).where(and(isNull(w.deletedAt), notLike(da.path, "~%")));
    return new Set(rows.filter((r) => sees(sight, r)).map((r) => r.name));
  }

  /**
   * US-H5.3/AC3: the search reach of non-member `userId` outside workspaces `skip` (theirs): the guide pages and endpoints
   * the audiences share with them, as search keys.
   */
  async sharedDocs(userId: string, skip: ReadonlySet<string>): Promise<SharedDocs> {
    const out: SharedDocs = { guides: [], endpoints: [] };
    for (const ws of [...(await this.readerWorkspaces(userId))].sort()) {
      if (skip.has(ws)) continue;
      const sight = await this.readerSight(userId, ws);
      if (!sight) continue;
      const docs = await this.docsIn(ws, sight);
      out.guides.push(...docs.guides);
      out.endpoints.push(...docs.endpoints);
    }
    return out;
  }

  /** US-H5.3/AC3, US-H5.4/AC3: the guide pages and endpoints of `ws` that `sight` reads, as search keys. */
  async docsIn(ws: string, sight: Sight): Promise<SharedDocs> {
    const out: SharedDocs = { guides: [], endpoints: [] };
    for (const p of pagesOf(await this.visibleGuides(ws, await this.guides.tree(ws).catch(() => []), sight))) out.guides.push(docKey(ws, p.path));
    for (const api of await this.apiref.list([ws])) {
      const ops = await this.visibleOps(ws, api.collection, sight).catch(() => new Set<string>());
      for (const id of ops) out.endpoints.push(docKey(ws, api.collection, id));
    }
    return out;
  }

  /** US-H5.3/AC2: the guide tree as `sight` reads it: the visible pages and the folders on their path. */
  async visibleGuides(ws: unknown, tree: GuideNode[], sight: Sight): Promise<GuideNode[]> {
    if (sight.all) return tree;
    const wsId = await this.workspaceId(checkName("workspace", ws));
    const da = this.t.docAudiences;
    const rows = await this.db.select().from(da).where(and(eq(da.workspaceId, wsId), eq(da.kind, "guide")));
    const own = new Map(rows.map((r) => [r.path, r]));
    const walk = (nodes: GuideNode[], inherited?: Row): GuideNode[] => nodes.flatMap((n): GuideNode[] => {
      if (n.kind === "page") return sees(sight, own.get(n.path) ?? inherited) ? [n] : [];
      const setting = own.get(`${n.path}/`) ?? inherited;
      const children = walk(n.children, setting);
      // US-H7.3/AC3: the folder's own page is a page like the others.
      const { page, ...group } = n;
      const shown = page !== undefined && sees(sight, own.get(page) ?? setting);
      return shown || children.length ? [{ ...group, ...(shown ? { page } : {}), children }] : [];
    });
    return walk(tree, own.get(ALL_GUIDES));
  }

  /** US-H5.3/AC1, AC3: the 404 of a missing page when `sight` doesn't read guide page `path` (an existing one). */
  async checkGuide(ws: unknown, path: string, sight: Sight): Promise<void> {
    if (sight.all) return;
    const wsId = await this.workspaceId(checkName("workspace", ws));
    const keys = guideKeys("page", path);
    const by = new Map((await this.rows(wsId, "guide", keys)).map((r) => [r.path, r]));
    if (!sees(sight, keys.map((k) => by.get(k)).find(Boolean))) throw new HubError(404, `no guide ${path}`);
  }

  /** AC5: the effective audience of every guide folder and page whose audience is not members, by path (the tree's marks). */
  async guideMarks(ws: unknown, tree: GuideNode[]): Promise<Record<string, Audience>> {
    const wsId = await this.workspaceId(checkName("workspace", ws));
    const da = this.t.docAudiences;
    const rows = await this.db.select().from(da).where(and(eq(da.workspaceId, wsId), eq(da.kind, "guide")));
    const own = new Map(rows.map((r) => [r.path, audienceOf(r)]));
    const out: Record<string, Audience> = {};
    const walk = (nodes: GuideNode[], inherited: Audience) => {
      for (const n of nodes) {
        const a = own.get(n.kind === "group" ? `${n.path}/` : n.path) ?? inherited;
        if (a !== "members") out[n.path] = a;
        if (n.kind !== "group") continue;
        const ownPage = n.page === undefined ? "members" : own.get(n.page) ?? a;
        if (n.page !== undefined && ownPage !== "members") out[n.page] = ownPage;
        walk(n.children, a);
      }
    };
    walk(tree, own.get(ALL_GUIDES) ?? "members");
    return out;
  }

  // Helpers

  /** US-H12.3/AC5: how many pages take the audience of all guides: those with no setting of their own or of a folder. */
  private async followers(ws: unknown, wsId: string): Promise<number> {
    const da = this.t.docAudiences;
    const rows = await this.db.select({ path: da.path }).from(da).where(and(eq(da.workspaceId, wsId), eq(da.kind, "guide")));
    const own = new Set(rows.map((r) => r.path));
    return pagesOf(await this.guides.tree(ws)).filter((p) => guideKeys("page", p.path).every((k) => k === ALL_GUIDES || !own.has(k))).length;
  }

  /**
   * US-H6.1: the key `target`'s setting has, for the comment threads on it (storage/comments.ts); 404 when it is missing.
   * US-H6.3: and an endpoint's operation key. US-H6.4/AC1: a group reader gets one same 404 for a missing page and for one
   * whose comments aren't for them.
   */
  async keyOf(ws: unknown, target: Target, sight: Sight): Promise<{ wsId: string; kind: "guide" | "apiref"; key: string; opKey: string | undefined }> {
    let at: Located | undefined;
    try {
      at = await this.locate(ws, target);
    } catch (e) {
      if (sight.all || !(e instanceof HubError)) throw e;
    }
    if (!at || !(await this.commentable(ws, target, at, sight))) throw new HubError(404, noPage(target));
    return { wsId: at.wsId, kind: at.kind, key: at.keys[0]!, opKey: at.opKey };
  }

  /**
   * US-H6.5/AC1: the users who comment on `target` through a group its effective audience names, by id (members of the
   * workspace among them or not); none when it is missing.
   */
  async readersOf(ws: unknown, target: Target): Promise<string[]> {
    let at: Located;
    try {
      at = await this.locate(ws, target);
    } catch (e) {
      if (e instanceof HubError) return [];
      throw e;
    }
    const setting = await this.effectiveRow(at);
    const named = audienceOf(setting) === "groups" ? idsOf(setting?.groupIds) : [];
    if (!named.length) return [];
    const m = this.t.userGroupMembers;
    const rows = await this.db.select({ userId: m.userId, groupId: m.groupId }).from(m)
      .where(inArray(m.userId, this.db.select({ id: m.userId }).from(m).where(inArray(m.groupId, named))));
    const groupsOf = new Map<string, string[]>();
    for (const r of rows) groupsOf.set(r.userId, [...(groupsOf.get(r.userId) ?? []), r.groupId]);
    // Users in the same groups read the same.
    const checked = new Map<string, boolean>();
    const out: string[] = [];
    for (const [userId, groups] of groupsOf) {
      const key = groups.sort().join();
      if (!checked.has(key)) checked.set(key, await this.commentable(ws, target, at, { all: false, groups: new Set(groups), publicDocs: this.publicDocs }));
      if (checked.get(key)) out.push(userId);
    }
    return out;
  }

  /**
   * US-H6.6/AC4: the guides, or the pages of API `api`, whose comments `sight` reads (see commentable): a guide by its path,
   * an endpoint by its id, the API's overview by "". A group reader gets one same 404 for a missing API and one hidden from them.
   */
  async commentTree(ws: unknown, { api }: { api?: string }, sight: Sight): Promise<CommentTree> {
    const wsId = await this.workspaceId(checkName("workspace", ws));
    const groupsOnly: Sight = sight.all ? sight : { ...sight, publicDocs: false };
    if (api === undefined) {
      const da = this.t.docAudiences;
      const rows = sight.all ? [] : await this.db.select().from(da).where(and(eq(da.workspaceId, wsId), eq(da.kind, "guide")));
      const own = new Map(rows.map((r) => [r.path, r]));
      const reads = (path: string) => sees(groupsOnly, guideKeys("page", path).map((k) => own.get(k)).find(Boolean));
      return { wsId, kind: "guide", pageOf: (key) => (reads(key) ? key : undefined) };
    }
    const none = (e: unknown): undefined => {
      if (sight.all || !(e instanceof HubError)) throw e;
      return undefined;
    };
    const target: Target = { type: "api", api };
    const overview = await this.keyOf(ws, target, sight).catch(none);
    const ops = sight.all ? undefined : await this.visibleOps(ws, api, groupsOnly).catch(none);
    if (!overview && !ops?.size) throw new HubError(404, noPage(target));
    const colId = await this.collectionId(wsId, api);
    const prefix = `${colId}/ops/`;
    return {
      wsId,
      kind: "apiref",
      pageOf: (key) => {
        if (key === colId) return overview && "";
        const id = key.startsWith(prefix) ? key.slice(prefix.length) : undefined;
        return id !== undefined && (sight.all || ops?.has(id)) ? id : undefined;
      },
    };
  }

  /**
   * H14.2 (API-SOURCE-SET): who beyond the members would read pages shown at guide folder `folder`, whether it is there yet
   * or not: by its effective audience, or by one a folder that was in it left behind. undefined: members only.
   */
  async sharedAt(ws: unknown, folder: string): Promise<{ audience: "groups" | "public"; groups: string[] } | undefined> {
    const wsId = await this.workspaceId(checkName("workspace", ws));
    const a = this.t.docAudiences;
    const rows = await this.db.select().from(a).where(and(eq(a.workspaceId, wsId), eq(a.kind, "guide")));
    const by = new Map(rows.map((r) => [r.path, r]));
    const nearest = guideKeys("folder", folder).map((k) => by.get(k)).find(Boolean);
    const inIt = rows.filter((r) => r.path.endsWith("/") && r.path.startsWith(`${folder}/`) && r !== nearest);
    const shared = [...(nearest ? [nearest] : []), ...inIt].filter((r) => audienceOf(r) !== "members");
    if (!shared.length) return undefined;
    if (shared.some((r) => audienceOf(r) === "public")) return { audience: "public", groups: [] };
    return { audience: "groups", groups: [...(await this.groupNames(shared.flatMap((r) => idsOf(r.groupIds)))).values()] };
  }

  /** The row of the target's effective audience; undefined: none, so members. */
  private async effectiveRow(at: Located): Promise<Row | undefined> {
    const by = new Map((await this.rows(at.wsId, at.kind, at.keys)).map((r) => [r.path, r]));
    return at.keys.map((k) => by.get(k)).find(Boolean);
  }

  /**
   * US-H6.4/AC2: whether `sight` reads and writes comments on `target`: a member everywhere, anyone else where the effective
   * audience names one of their groups. A public page's comments are for members only, whoever reads the page.
   */
  private async commentable(ws: unknown, target: Target, at: Located, sight: Sight): Promise<boolean> {
    if (sight.all) return true;
    if (!sees({ ...sight, publicDocs: false }, await this.effectiveRow(at))) return false;
    if (target.type !== "api" && target.type !== "tag") return true;
    // An API or tag folder with every endpoint hidden isn't shown to them either (apiKeep).
    const ops = [...(await this.visibleOps(ws, target.api, sight))];
    if (target.type === "api") return ops.length > 0;
    const { ref } = await this.apiref.endpoints(ws, target.api);
    return ops.some((id) => `${ref.endpoint(id)?.folder.join("/") ?? ""}/`.startsWith(`${target.path}/`));
  }

  /** The target's keys, checked to exist (404 like any missing page). */
  private async locate(wsIn: unknown, target: AudienceTarget): Promise<Located> {
    const ws = checkName("workspace", wsIn);
    const wsId = await this.workspaceId(ws);
    if (target.type === "guides") return { wsId, kind: "guide", keys: [ALL_GUIDES], targetOf: guideTarget };
    if (target.type === "page" || target.type === "folder") {
      if (target.type === "page") await this.guides.get(ws, target.path);
      else if (!hasFolder(await this.guides.tree(ws), target.path)) throw new HubError(404, `no guide folder ${target.path}`);
      return { wsId, kind: "guide", keys: guideKeys(target.type, target.path), targetOf: guideTarget };
    }
    const { api } = target as Extract<Target, { api: string }>;
    const colId = await this.collectionId(wsId, api);
    const tags = `${colId}/tags/`;
    const ops = `${colId}/ops/`;
    const targetOf = (key: string): Target => refTarget(api, colId, key);
    if (target.type === "api") {
      await this.apiref.document(ws, api);
      return { wsId, kind: "apiref", keys: [colId], targetOf };
    }
    const { ref } = await this.apiref.endpoints(ws, api);
    if (target.type === "tag") {
      const trail = refTrail(ref.tree, target.path);
      if (!trail) throw new HubError(404, `${api} has no tag folder ${target.path}`);
      return { wsId, kind: "apiref", keys: [...trail.map((p) => `${tags}${p}`), colId], targetOf };
    }
    const page = ref.endpoint(target.path);
    if (!page) throw new HubError(404, `${api} has no endpoint ${target.path}`);
    // The folders it sits in, joined as the reference's tree joins them (treeOf), nearest first.
    const folders = page.folder.map((_, i) => page.folder.slice(0, i + 1).join("/")).reverse();
    return { wsId, kind: "apiref", keys: [`${ops}${page.id}`, ...folders.map((p) => `${tags}${p}`), colId], opKey: page.key, targetOf };
  }

  private async rows(wsId: string, kind: string, keys: string[]): Promise<Row[]> {
    if (!keys.length) return [];
    const da = this.t.docAudiences;
    return this.db.select().from(da).where(and(eq(da.workspaceId, wsId), eq(da.kind, kind), inArray(da.path, keys)));
  }

  /** The audience rows of API `col` (its own, its tag folders' and its endpoints'), by key. */
  private async apiRows(ws: unknown, col: unknown): Promise<{ colId: string; own: Map<string, Row> }> {
    const wsId = await this.workspaceId(checkName("workspace", ws));
    const colId = await this.collectionId(wsId, checkName("collection", col));
    const da = this.t.docAudiences;
    const rows = (await this.db.select().from(da).where(and(eq(da.workspaceId, wsId), eq(da.kind, "apiref"))))
      .filter((r) => r.path === colId || r.path.startsWith(`${colId}/`));
    return { colId, own: new Map(rows.map((r) => [r.path, r])) };
  }

  /** A non-member's sight: their groups (none for a user in no group) and HUB_PUBLIC_DOCS. */
  private async sightOf(userId: string): Promise<Sight> {
    const m = this.t.userGroupMembers;
    const rows = await this.db.select({ id: m.groupId }).from(m).where(eq(m.userId, userId));
    return { all: false, groups: new Set(rows.map((r) => r.id)), publicDocs: this.publicDocs };
  }

  private async groupNames(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const g = this.t.userGroups;
    const rows = await this.db.select({ id: g.id, name: g.name }).from(g).where(inArray(g.id, unique));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async workspaceId(ws: string): Promise<string> {
    const w = this.t.workspaces;
    const [row] = await this.db.select({ id: w.id }).from(w).where(and(eq(w.name, ws), isNull(w.deletedAt)));
    if (!row) throw new HubError(404, `no workspace ${ws}`);
    return row.id;
  }

  private async collectionId(wsId: string, col: string): Promise<string> {
    const c = this.t.collections;
    const [row] = await this.db.select({ id: c.id }).from(c).where(and(eq(c.workspaceId, wsId), eq(c.name, col), isNull(c.deletedAt)));
    if (!row) throw new HubError(404, `no collection ${col}`);
    return row.id;
  }
}
