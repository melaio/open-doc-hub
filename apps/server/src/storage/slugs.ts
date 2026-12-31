// US-H5.5: the public site's slugs and the redirects that keep old links working (spec H5, FR-H5.3).
//
// A workspace's site is its own slug (site_slugs, unique on the hub), else its name when that is a valid slug no other
// site holds. Renaming a workspace without its own slug pins its old name as its slug, so a rename never moves the site.
// Inside a site a guide page is `<folder slugs>/<page slug>`, a folder's own page `<folder slugs>` and an API
// `api/<slug>`. Without its own slug (doc_slugs) a page or folder has ODF's (US-H7.3) and an API its collection's name
// through urlSlug, with `-2`, `-3`… on a clash with a sibling. Each change of a URL (a slug set, a guide moved, a collection renamed) stores the old URL with what it named
// (a guide path, a collection id, a workspace id), never the new URL, so every old URL redirects in one hop to the
// current one; an old URL a page answers again is dropped.
// US-H12.5: a site may have its own domain (site_domains, unique on the hub), where its URLs have no `/<site>`.
import { and, eq, isNull } from "drizzle-orm";
import { urlSlug } from "@beepost-hub/format";
import type { Database, Statement } from "../db";
import { HubError } from "./errors";
import { guidePath, type GuideNode, type GuideStore } from "./guides";
import { publishEntries, type PublishTarget, type SlugValue } from "./history";
import { checkName } from "./paths";

/** First path segments of the hub itself: never a site slug (AC1). */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "w", "api", "admin", "account", "login", "logout", "setup", "trash", "assets", "health", "healthz", "public", "static",
  "llms.txt", "sitemap.xml", "robots.txt", "favicon.ico",
]);
const SITE_SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const PAGE_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
/** A site's own first segment after `/<site>/`: never a top-level guide's slug. */
const SITE_PATHS: ReadonlySet<string> = new Set(["api"]);

export interface Slug { slug: string; own: boolean }
export type SlugTarget = { type: "page" | "folder"; path: string } | { type: "api"; api: string };

/** A site's guide URLs, for every page whoever reads it. */
export interface GuideUrls {
  /** A page's path after `/<site>/`, by guide path. */
  pages: Map<string, string>;
  /** A page's guide path, by its path after `/<site>/`. */
  byUrl: Map<string, string>;
  /** Each page's and folder's slug, by key (a page's path; a folder's path and `/`). */
  slugs: Map<string, Slug>;
}

/** A site's API slugs. */
export interface ApiUrls {
  /** Each collection's slug and name, by collection id. */
  byId: Map<string, Slug & { name: string }>;
  /** A collection's slug, by its name. */
  byName: Map<string, string>;
  /** A collection's name, by its slug. */
  bySlug: Map<string, string>;
}

const now = () => new Date().toISOString();
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const parentOf = (path: string): string => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const enc = encodeURIComponent;

/** Whether a workspace's name may serve as its site until it sets its own slug. */
export const defaultSite = (name: string): boolean => SITE_SLUG.test(name) && !RESERVED_SLUGS.has(name);

/** A public URL path: `/<site>` or `/<site>/<rest>` (rest is slugs: URL-safe but for the letters ODF keeps, as 日本語). */
export const siteUrl = (site: string, rest = ""): string =>
  (rest ? `/${enc(site)}/${rest.replace(/[^\x00-\x7f]+/g, enc)}` : `/${enc(site)}`);
export const siteApiUrl = (site: string, api: string): string => `/${enc(site)}/api/${enc(api)}`;
export const siteEndpointUrl = (site: string, api: string, method: string, path: string): string =>
  `${siteApiUrl(site, api)}/${method.toUpperCase()}${path.split("/").map(enc).join("/")}`;

/** Two labels or more, so never `localhost`; the last one not a number, so never an IP address. */
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?!\d+$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** US-H12.5: whether `host` (hostOf) can be a site's domain. */
export const isDomain = (host: string): boolean => DOMAIN.test(host);
/** A Host header's name: no port, no final dot, lower-case. */
export const hostOf = (host: string): string => host.replace(/:\d+$/, "").replace(/\.$/, "").toLowerCase();
/** The host of the hub's own URL (HUB_PUBLIC_URL). */
export const hostOfUrl = (url?: string): string | undefined => (url && URL.canParse(url) ? hostOf(new URL(url).host) : undefined);
/** A site's domain as an origin: https when the hub's own URL or the request's is. */
export const domainOrigin = (domain: string, ...urls: (string | undefined)[]): string =>
  `${urls.some((u) => u?.startsWith("https:")) ? "https" : "http"}://${domain}`;
/** A `/<site>/…` URL as the site's own domain has it: without the site; any other URL as it is. */
export function withoutSite(site: string, url: string): string {
  const root = siteUrl(site);
  if (url === root) return "/";
  return url.startsWith(`${root}/`) ? url.slice(root.length) : url;
}

/** The target a request names: `page`, `folder` or `api`; 400 otherwise. */
export function slugTargetOf(input: unknown): SlugTarget {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const page = text(o.page), folder = text(o.folder), api = text(o.api);
  if ([page, folder, api].filter(Boolean).length !== 1) throw new HubError(400, "name one target: page, folder or api");
  if (page) return { type: "page", path: guidePath(page) };
  if (folder) return { type: "folder", path: guidePath(folder) };
  return { type: "api", api: checkName("collection", api) };
}

/** AC1: a site slug as sent; 409 for a word the hub uses, 400 for any other bad form. */
function checkSite(input: unknown): string {
  if (typeof input === "string" && RESERVED_SLUGS.has(input)) throw new HubError(409, `${input} is a path of the hub itself: pick another site slug`);
  if (typeof input !== "string" || !SITE_SLUG.test(input)) {
    throw new HubError(400, "a site slug is 3-40 characters of a-z, 0-9 and '-', starting and ending with a letter or digit");
  }
  return input;
}

/** AC2: a page's, folder's or API's slug as sent; 400 for a bad form. */
function checkPage(input: unknown): string {
  if (typeof input !== "string" || !PAGE_SLUG.test(input)) {
    throw new HubError(400, "a slug is 1-60 characters of a-z, 0-9 and '-', starting and ending with a letter or digit");
  }
  return input;
}

/** Own slugs claim first, in order; the others take `base`, then `-2`, `-3`… past the slugs taken. */
function claim<T>(items: T[], ownOf: (item: T) => string | undefined, baseOf: (item: T) => string, taken: Set<string>): Map<T, Slug> {
  const out = new Map<T, Slug>();
  for (const it of items) {
    const s = ownOf(it);
    if (s && !taken.has(s)) {
      taken.add(s);
      out.set(it, { slug: s, own: true });
    }
  }
  for (const it of items) {
    if (out.has(it)) continue;
    const base = baseOf(it);
    let s = base;
    for (let i = 2; taken.has(s); i++) s = `${base}-${i}`;
    taken.add(s);
    out.set(it, { slug: s, own: false });
  }
  return out;
}

/**
 * AC2: the URLs of a guide tree with its own slugs (by key); the others are ODF's (US-H7.3). `old`: as they were before
 * ODF, from the whole file name (`01-intro`, `start/index`), so that those links still lead somewhere.
 */
export function guideUrls(tree: GuideNode[], own: ReadonlyMap<string, string>, old = false): GuideUrls {
  const nameSlug = (path: string) => urlSlug(path.split("/").pop()!);
  const out: GuideUrls = { pages: new Map(), byUrl: new Map(), slugs: new Map() };
  const keyOf = (n: GuideNode) => (n.kind === "group" ? `${n.path}/` : n.path);
  const level = (nodes: GuideNode[], prefix: string) => {
    const chosen = claim(
      nodes,
      (n) => own.get(keyOf(n)),
      (n) => (old ? nameSlug(n.path) || (n.kind === "group" ? "folder" : "page") : n.slug),
      new Set(prefix ? [] : SITE_PATHS),
    );
    for (const n of nodes) {
      const s = chosen.get(n)!;
      const url = prefix ? `${prefix}/${s.slug}` : s.slug;
      out.slugs.set(keyOf(n), s);
      if (n.kind === "group") {
        if (n.page !== undefined) {
          const at = old ? `${url}/${nameSlug(n.page)}` : url;
          out.pages.set(n.page, at);
          out.byUrl.set(at, n.page);
        }
        level(n.children, url);
      } else {
        out.pages.set(n.path, url);
        out.byUrl.set(url, n.path);
      }
    }
  };
  level(tree, "");
  return out;
}

/** AC2: the slugs of a workspace's APIs (its collections, by name order) with their own slugs (by collection id). */
export function apiUrls(cols: { id: string; name: string }[], own: ReadonlyMap<string, string>): ApiUrls {
  const sorted = [...cols].sort((a, b) => a.name.localeCompare(b.name));
  const chosen = claim(sorted, (c) => own.get(c.id), (c) => urlSlug(c.name) || "api", new Set());
  const out: ApiUrls = { byId: new Map(), byName: new Map(), bySlug: new Map() };
  for (const c of sorted) {
    const s = chosen.get(c)!;
    out.byId.set(c.id, { ...s, name: c.name });
    out.byName.set(c.name, s.slug);
    out.bySlug.set(s.slug, c.name);
  }
  return out;
}

export class SlugStore {
  constructor(readonly database: Database, private readonly guides: GuideStore) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  // Sites

  /** API-SITE-SLUG-GET: the workspace's site slug (null: none yet) and whether it is its own. */
  async site(ws: unknown): Promise<{ slug: string | null; own: boolean }> {
    const { id, name } = await this.workspace(ws);
    return this.siteOfId(id, name);
  }

  /**
   * A public URL's first segment: the live workspace it names and that workspace's current site (AC3: a redirect when
   * it is not `s`); undefined for none. Its own slug first, then a workspace's name, then an old slug.
   */
  async resolveSite(s: string): Promise<{ ws: string; site: string } | undefined> {
    const { workspaces: w, siteSlugs: ss, siteRedirects: sr } = this.t;
    const [own] = await this.db.select({ name: w.name }).from(ss).innerJoin(w, eq(w.id, ss.workspaceId)).where(and(eq(ss.slug, s), isNull(w.deletedAt)));
    if (own) return { ws: own.name, site: s };
    const at = async (row?: { id: string; name: string }) => {
      if (!row) return undefined;
      const { slug } = await this.siteOfId(row.id, row.name);
      return slug ? { ws: row.name, site: slug } : undefined;
    };
    const [named] = await this.db.select({ id: w.id, name: w.name }).from(w).where(and(eq(w.name, s), isNull(w.deletedAt)));
    const byName = await at(named);
    if (byName) return byName;
    const [old] = await this.db.select({ id: w.id, name: w.name }).from(sr).innerJoin(w, eq(w.id, sr.workspaceId)).where(and(eq(sr.slug, s), isNull(w.deletedAt)));
    return at(old);
  }

  /**
   * AC1 (API-SITE-SLUG-SET): sets the workspace's site slug, or clears it with null or "" (back to its name when that
   * may serve). A reserved word or a slug another site holds answers 409. The old site redirects to the new one (AC3).
   */
  async setSite(ws: unknown, input: unknown, user: string): Promise<{ slug: string | null; own: boolean }> {
    const { id, name } = await this.workspace(ws);
    const prior = await this.siteOfId(id, name);
    const before = prior.slug;
    const slug = input === null || input === "" ? null : checkSite(input);
    if (slug !== null) await this.checkSiteFree(slug, id);
    const fallback = defaultSite(name) && !(await this.ownedBy(name)) ? name : null;
    const after = slug ?? fallback;
    const statements: Statement[] = [{ sql: "DELETE FROM site_slugs WHERE workspace_id = ?", params: [id] }];
    if (slug !== null) statements.push({ sql: "INSERT INTO site_slugs (workspace_id, slug, updated_by, updated_at) VALUES (?, ?, ?, ?)", params: [id, slug, user, now()] });
    // An old slug another site takes redirects no more.
    if (after) statements.push({ sql: "DELETE FROM site_redirects WHERE slug = ?", params: [after] });
    if (before && before !== after) {
      statements.push(
        { sql: "DELETE FROM site_redirects WHERE slug = ?", params: [before] },
        { sql: "INSERT INTO site_redirects (slug, workspace_id, created_at) VALUES (?, ?, ?)", params: [before, id, now()] },
      );
    }
    // US-H5.6/AC1: the change's history entry, in the same transaction.
    statements.push(...publishEntries({
      workspaceId: id, userId: user, kind: "site", target: { type: "site" }, old: { slug: prior.slug, own: prior.own }, next: { slug: after, own: slug !== null },
    }));
    await this.database.batch(statements);
    return { slug: after, own: slug !== null };
  }

  /** US-H12.5: the workspace's own domain; null for none. */
  async domain(ws: unknown): Promise<string | null> {
    const { id } = await this.workspace(ws);
    const sd = this.t.siteDomains;
    const [row] = await this.db.select({ domain: sd.domain }).from(sd).where(eq(sd.workspaceId, id));
    return row?.domain ?? null;
  }

  /**
   * US-H12.5: the site whose domain `host` is; undefined when it is nobody's. Its slug is null while the workspace is in
   * the trash or has no slug: the domain then answers nothing, and never the hub.
   */
  async ofDomain(host: string): Promise<{ site: string | null } | undefined> {
    const { workspaces: w, siteDomains: sd } = this.t;
    const [row] = await this.db.select({ id: w.id, name: w.name, deletedAt: w.deletedAt }).from(sd).innerJoin(w, eq(w.id, sd.workspaceId)).where(eq(sd.domain, host));
    if (!row) return undefined;
    return { site: row.deletedAt ? null : (await this.siteOfId(row.id, row.name)).slug };
  }

  /**
   * US-H12.5/AC1 (API-SITE-DOMAIN-SET): sets the workspace's domain, or removes it with null or "". 400 for a bad host
   * name, 409 for one of the hub's own hosts (`hubHosts`) or a domain another workspace has, in the trash too.
   */
  async setDomain(ws: unknown, input: unknown, user: string, hubHosts: (string | undefined)[]): Promise<void> {
    const { id } = await this.workspace(ws);
    const domain = input === null || input === "" ? null : typeof input === "string" ? input.toLowerCase() : "";
    const statements: Statement[] = [{ sql: "DELETE FROM site_domains WHERE workspace_id = ?", params: [id] }];
    if (domain !== null) {
      if (!isDomain(domain)) throw new HubError(400, "a domain is a host name such as docs.example.com: no https://, port or path");
      if (hubHosts.includes(domain)) throw new HubError(409, `${domain} is the hub's own host: pick another domain`);
      const sd = this.t.siteDomains;
      const [owner] = await this.db.select({ id: sd.workspaceId }).from(sd).where(eq(sd.domain, domain));
      if (owner && owner.id !== id) throw new HubError(409, `another workspace has the domain ${domain}`);
      statements.push({ sql: "INSERT INTO site_domains (workspace_id, domain, updated_by, updated_at) VALUES (?, ?, ?, ?)", params: [id, domain, user, now()] });
    }
    await this.database.batch(statements);
  }

  /** Every live workspace that has a site, with its current slug and its domain, whoever reads it. */
  async sites(): Promise<{ ws: string; site: string; domain: string | null }[]> {
    const { workspaces: w, siteDomains: sd } = this.t;
    const out: { ws: string; site: string; domain: string | null }[] = [];
    const rows = await this.db.select({ id: w.id, name: w.name, domain: sd.domain }).from(w).leftJoin(sd, eq(sd.workspaceId, w.id)).where(isNull(w.deletedAt));
    for (const { id, name, domain } of rows) {
      const { slug } = await this.siteOfId(id, name);
      if (slug) out.push({ ws: name, site: slug, domain });
    }
    return out.sort((a, b) => a.site.localeCompare(b.site));
  }

  /** Implementation note: renaming a workspace keeps its site: without its own slug, its old name becomes its slug. */
  async renamedWorkspace(to: string, from: string): Promise<void> {
    const { id } = await this.workspace(to);
    const ss = this.t.siteSlugs;
    if ((await this.db.select({ slug: ss.slug }).from(ss).where(eq(ss.workspaceId, id))).length) return;
    if (!defaultSite(from) || (await this.ownedBy(from))) return;
    await this.database.batch([
      { sql: "INSERT INTO site_slugs (workspace_id, slug, updated_by, updated_at) VALUES (?, ?, ?, ?)", params: [id, from, null, now()] },
      { sql: "DELETE FROM site_redirects WHERE slug = ?", params: [from] },
    ]);
  }

  // Pages, folders and APIs

  /** The URLs of every guide page of `ws`, whoever reads it. */
  async guideUrls(ws: unknown): Promise<GuideUrls> {
    const { id, name } = await this.workspace(ws);
    return guideUrls(await this.guides.tree(name), await this.own(id, "guide"));
  }

  /** The slugs of the APIs of `ws` (each collection of it). */
  async apiUrls(ws: unknown): Promise<ApiUrls> {
    const { id } = await this.workspace(ws);
    const c = this.t.collections;
    const cols = await this.db.select({ id: c.id, name: c.name }).from(c).where(and(eq(c.workspaceId, id), isNull(c.deletedAt)));
    return apiUrls(cols, await this.own(id, "api"));
  }

  /**
   * AC2 (API-PAGE-SLUG-SET): sets a guide page's, folder's or API's own slug, or clears it with null or "" (back to its
   * name's). 409 when a sibling (another API) has that slug, or for `api` at the top of the guides. The URLs it moves
   * redirect to the new ones (AC3).
   */
  async setSlug(ws: unknown, target: SlugTarget, input: unknown, user: string): Promise<Slug> {
    const { id, name } = await this.workspace(ws);
    const slug = input === null || input === "" ? null : checkPage(input);
    const put = (kind: string, key: string): Statement[] => [
      { sql: "DELETE FROM doc_slugs WHERE workspace_id = ? AND kind = ? AND path = ?", params: [id, kind, key] },
      ...(slug === null ? [] : [{ sql: "INSERT INTO doc_slugs (workspace_id, kind, path, slug, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)", params: [id, kind, key, slug, user, now()] }]),
    ];
    if (target.type === "api") {
      const before = await this.apiUrls(name);
      const colId = [...before.byId].find(([, a]) => a.name === target.api)?.[0];
      if (!colId) throw new HubError(404, `no collection ${target.api}`);
      if (slug !== null && [...before.byId].some(([cid, a]) => cid !== colId && a.slug === slug)) {
        throw new HubError(409, `another API of ${name} has the slug ${slug}`);
      }
      await this.database.batch(put("api", colId));
      await this.recordApis(name, before);
      const s = (await this.apiUrls(name)).byId.get(colId)!;
      const old = before.byId.get(colId)!;
      await this.recordChange(id, user, { type: "api", api: target.api }, { slug: old.slug, own: old.own }, { slug: s.slug, own: s.own });
      return { slug: s.slug, own: s.own };
    }
    const key = target.type === "folder" ? `${target.path}/` : target.path;
    const before = await this.guideUrls(name);
    if (!before.slugs.has(key)) throw new HubError(404, target.type === "folder" ? `no guide folder ${target.path}` : `no guide ${target.path}`);
    if (slug !== null) {
      const parent = parentOf(target.path);
      if (!parent && SITE_PATHS.has(slug)) throw new HubError(409, `${slug} is the API Reference's path in a site: pick another slug`);
      for (const [k, s] of before.slugs) {
        const path = k.replace(/\/$/, "");
        if (k !== key && parentOf(path) === parent && s.slug === slug) {
          throw new HubError(409, `${path} already has the slug ${slug}: slugs are unique among a folder's pages and folders`);
        }
      }
    }
    await this.database.batch(put("guide", key));
    await this.recordGuides(name, before);
    const current = (await this.guideUrls(name)).slugs.get(key)!;
    const old = before.slugs.get(key)!;
    await this.recordChange(id, user, { type: target.type, path: target.path }, { slug: old.slug, own: old.own }, { slug: current.slug, own: current.own });
    return current;
  }

  /** US-H5.6/AC1: a page, folder or API slug change's history entry (none when it stays the same). */
  private async recordChange(wsId: string, user: string, target: PublishTarget, old: SlugValue, next: SlugValue): Promise<void> {
    const statements = publishEntries({ workspaceId: wsId, userId: user, kind: "slug", target, old, next });
    if (statements.length) await this.database.batch(statements);
  }

  /**
   * AC3: after a change, each page whose URL moved gets a redirect from its old URL (`before`) to its guide path
   * (`renamed` gives a moved page's new path); an old URL a page answers now redirects no more. One transaction.
   */
  async recordGuides(ws: string, before: GuideUrls, renamed: (path: string) => string | undefined = () => undefined): Promise<void> {
    const { id } = await this.workspace(ws);
    const after = await this.guideUrls(ws);
    const moved = new Map<string, string>();
    for (const [path, url] of before.pages) {
      const to = renamed(path) ?? path;
      const next = after.pages.get(to);
      if (next && next !== url && !after.byUrl.has(url)) moved.set(url, to);
    }
    const statements: Statement[] = [];
    for (const [from, to] of moved) {
      statements.push(
        { sql: "DELETE FROM doc_redirects WHERE workspace_id = ? AND kind = 'guide' AND from_path = ?", params: [id, from] },
        { sql: "INSERT INTO doc_redirects (workspace_id, kind, from_path, to_path, created_at) VALUES (?, 'guide', ?, ?, ?)", params: [id, from, to, now()] },
      );
    }
    for (const from of await this.redirectsFrom(id, "guide")) {
      if (after.byUrl.has(from)) statements.push({ sql: "DELETE FROM doc_redirects WHERE workspace_id = ? AND kind = 'guide' AND from_path = ?", params: [id, from] });
    }
    if (statements.length) await this.database.batch(statements);
  }

  /** AC3: as recordGuides, for the APIs of `ws` (a slug set, a collection renamed). */
  async recordApis(ws: string, before: ApiUrls): Promise<void> {
    const { id } = await this.workspace(ws);
    const after = await this.apiUrls(ws);
    const statements: Statement[] = [];
    for (const [colId, a] of before.byId) {
      const b = after.byId.get(colId);
      if (!b || b.slug === a.slug || after.bySlug.has(a.slug)) continue;
      statements.push(
        { sql: "DELETE FROM doc_redirects WHERE workspace_id = ? AND kind = 'api' AND from_path = ?", params: [id, a.slug] },
        { sql: "INSERT INTO doc_redirects (workspace_id, kind, from_path, to_path, created_at) VALUES (?, 'api', ?, ?, ?)", params: [id, a.slug, colId, now()] },
      );
    }
    for (const from of await this.redirectsFrom(id, "api")) {
      if (after.bySlug.has(from)) statements.push({ sql: "DELETE FROM doc_redirects WHERE workspace_id = ? AND kind = 'api' AND from_path = ?", params: [id, from] });
    }
    if (statements.length) await this.database.batch(statements);
  }

  /**
   * API-GUIDE-MOVE: the own slugs of a moved page, or of a folder and everything in it, go with it, and the redirects
   * to them follow (one transaction). Called before the files move, and the other way round when that fails.
   */
  async movedGuide(ws: string, from: string, to: string, folder: boolean): Promise<void> {
    const { id } = await this.workspace(ws);
    const ds = this.t.docSlugs;
    const dr = this.t.docRedirects;
    const slugRows = await this.db.select({ path: ds.path }).from(ds).where(and(eq(ds.workspaceId, id), eq(ds.kind, "guide")));
    const redirects = await this.db.select({ from: dr.fromPath, to: dr.toPath }).from(dr).where(and(eq(dr.workspaceId, id), eq(dr.kind, "guide")));
    const fromKey = folder ? `${from}/` : from;
    const toKey = folder ? `${to}/` : to;
    const hit = (path: string, key: string) => (folder ? path.startsWith(key) : path === key);
    const statements: Statement[] = [];
    for (const r of slugRows) {
      if (hit(r.path, toKey)) statements.push({ sql: "DELETE FROM doc_slugs WHERE workspace_id = ? AND kind = 'guide' AND path = ?", params: [id, r.path] });
    }
    for (const r of slugRows) {
      if (!hit(r.path, fromKey)) continue;
      statements.push({ sql: "UPDATE doc_slugs SET path = ? WHERE workspace_id = ? AND kind = 'guide' AND path = ?", params: [`${toKey}${r.path.slice(fromKey.length)}`, id, r.path] });
    }
    for (const r of redirects) {
      // A redirect names a page: a moved page, or a page in a moved folder.
      const next = folder ? (r.to.startsWith(fromKey) ? `${toKey}${r.to.slice(fromKey.length)}` : undefined) : r.to === from ? to : undefined;
      if (next !== undefined) statements.push({ sql: "UPDATE doc_redirects SET to_path = ? WHERE workspace_id = ? AND kind = 'guide' AND from_path = ?", params: [next, id, r.from] });
    }
    if (statements.length) await this.database.batch(statements);
  }

  /** AC3: the guide path an old URL path of `ws` (after `/<site>/`) names; undefined for none. US-H7.3: its URL before ODF too. */
  async guideRedirect(ws: string, rest: string): Promise<string | undefined> {
    const { id, name } = await this.workspace(ws);
    const dr = this.t.docRedirects;
    const [row] = await this.db.select({ to: dr.toPath }).from(dr).where(and(eq(dr.workspaceId, id), eq(dr.kind, "guide"), eq(dr.fromPath, rest)));
    return row?.to ?? guideUrls(await this.guides.tree(name), await this.own(id, "guide"), true).byUrl.get(rest);
  }

  /** AC3: the collection an old API slug of `ws` names, by name; undefined for none (or a collection gone). */
  async apiRedirect(ws: string, slug: string): Promise<string | undefined> {
    const { id } = await this.workspace(ws);
    const dr = this.t.docRedirects;
    const c = this.t.collections;
    const [row] = await this.db.select({ name: c.name }).from(dr).innerJoin(c, eq(c.id, dr.toPath))
      .where(and(eq(dr.workspaceId, id), eq(dr.kind, "api"), eq(dr.fromPath, slug), isNull(c.deletedAt)));
    return row?.name;
  }

  /**
   * AC5 (SCR-AUDIENCE-DIALOG): an audience target's slug (pages, folders and APIs) and its page's public URL path (pages,
   * APIs and endpoints, while the workspace has a site); null where there is none.
   */
  async linkOf(ws: unknown, target: { type: string; path?: string; api?: string }): Promise<{ slug: Slug | null; url: string | null }> {
    const { slug: site } = await this.site(ws);
    if (target.type === "page" || target.type === "folder") {
      const urls = await this.guideUrls(ws);
      const slug = urls.slugs.get(target.type === "folder" ? `${target.path}/` : target.path!) ?? null;
      const rest = target.type === "page" ? urls.pages.get(target.path!) : undefined;
      return { slug, url: site && rest ? siteUrl(site, rest) : null };
    }
    if (target.type !== "api" && target.type !== "endpoint") return { slug: null, url: null };
    const apis = await this.apiUrls(ws);
    const entry = [...apis.byId.values()].find((a) => a.name === target.api);
    if (!entry) return { slug: null, url: null };
    if (target.type === "api") return { slug: { slug: entry.slug, own: entry.own }, url: site ? siteApiUrl(site, entry.slug) : null };
    const [method, ...path] = (target.path ?? "").split(" ");
    return { slug: null, url: site && method ? siteEndpointUrl(site, entry.slug, method, path.join(" ")) : null };
  }

  // Helpers

  private async siteOfId(id: string, name: string): Promise<{ slug: string | null; own: boolean }> {
    const ss = this.t.siteSlugs;
    const [row] = await this.db.select({ slug: ss.slug }).from(ss).where(eq(ss.workspaceId, id));
    if (row) return { slug: row.slug, own: true };
    return { slug: defaultSite(name) && !(await this.ownedBy(name)) ? name : null, own: false };
  }

  /** Whether some workspace (live or in the trash) has `slug` as its own site slug. */
  private async ownedBy(slug: string): Promise<boolean> {
    const ss = this.t.siteSlugs;
    return (await this.db.select({ id: ss.workspaceId }).from(ss).where(eq(ss.slug, slug))).length > 0;
  }

  /** AC1: 409 when another workspace holds `slug`: as its own slug, or as its name while it serves as its site. */
  private async checkSiteFree(slug: string, id: string): Promise<void> {
    const ss = this.t.siteSlugs;
    const [owner] = await this.db.select({ id: ss.workspaceId }).from(ss).where(eq(ss.slug, slug));
    if (owner && owner.id !== id) throw new HubError(409, `the site slug ${slug} is taken`);
    const w = this.t.workspaces;
    const [named] = await this.db.select({ id: w.id, name: w.name }).from(w).where(and(eq(w.name, slug), isNull(w.deletedAt)));
    if (named && named.id !== id && (await this.siteOfId(named.id, named.name)).slug === slug) {
      throw new HubError(409, `the site slug ${slug} is taken`);
    }
  }

  private async own(wsId: string, kind: "guide" | "api"): Promise<Map<string, string>> {
    const ds = this.t.docSlugs;
    const rows = await this.db.select({ path: ds.path, slug: ds.slug }).from(ds).where(and(eq(ds.workspaceId, wsId), eq(ds.kind, kind)));
    return new Map(rows.map((r) => [r.path, r.slug]));
  }

  private async redirectsFrom(wsId: string, kind: "guide" | "api"): Promise<string[]> {
    const dr = this.t.docRedirects;
    return (await this.db.select({ from: dr.fromPath }).from(dr).where(and(eq(dr.workspaceId, wsId), eq(dr.kind, kind)))).map((r) => r.from);
  }

  private async workspace(ws: unknown): Promise<{ id: string; name: string }> {
    const name = checkName("workspace", ws);
    const w = this.t.workspaces;
    const [row] = await this.db.select({ id: w.id }).from(w).where(and(eq(w.name, name), isNull(w.deletedAt)));
    if (!row) throw new HubError(404, `no workspace ${name}`);
    return { id: row.id, name };
  }
}
