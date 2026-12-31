// US-H5.4 — the public site: a workspace's public pages for signed-out visitors (spec H5, FR-H5.3). US-H5.5: the site
// is the workspace's site slug and a page's URL its slugs (storage/slugs.ts): a guide is `/<site>/<folder slugs>/<page
// slug>`, an API overview `/<site>/api/<api slug>`, an endpoint `/<site>/api/<api slug>/<METHOD>/<path>`; each plus
// `.md` is its Markdown (API-PUBLIC-MARKDOWN), `/<site>/llms.txt` lists them (API-PUBLIC-LLMS) and `/<site>/sitemap.xml`
// gives their canonical URLs (API-PUBLIC-SITEMAP), all three rewritten here by publicSiteUrl. An old site or page URL
// answers 301 to the current one in one hop (US-H5.5/AC3), only when that page is public.
// Every route is `public` in ACCESS and reads as an anonymous caller (AudienceStore.publicSight), never the session: a
// site answers 404 while HUB_PUBLIC_DOCS is off, when its workspace is missing or trashed, or when nothing in it is
// public (AC2, AC6); a private page answers the 404 of a missing one. Responses are cached for 60 s and set no cookie
// (AC4); with HUB_PUBLIC_RATE_LIMIT set, one IP gets that many requests a minute, then 429 (AC5).
// US-H12.1: a site's languages (storage/languages.ts) come from the tree its visitors see, so a private translation is
// in no list, alternate or sitemap; `/<site>` leads to the browser's language.
// US-H12.2: a page's HTML holds its text and links to the site's public pages (routes/pagehtml.ts).
// US-H12.5: a site with its own domain answers there without `/<site>` (siteDomains), and nothing else does; its URLs on
// the hub's host lead there. The site's API keeps its `/api/public/<site>` path on both.
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { parseFrontmatter } from "@beepost-hub/odf";
import type { RefNode } from "@beepost-hub/openapi";
import { PUBLIC_RATE_LIMIT, RateLimit } from "../auth/ratelimit";
import { plainOf, type SearchService } from "../search";
import type { ApiPage, ApiRefStore } from "../storage/apiref";
import type { AudienceStore, Sight } from "../storage/audience";
import { HubError } from "../storage/errors";
import { guideAssetPath, guidePath, type GuideNode, type GuideStore } from "../storage/guides";
import type { InsightStore } from "../storage/insights";
import { languagesOf, preferredLanguage, translationsOf } from "../storage/languages";
import { apiLinkKey, linksOf } from "../storage/linkcheck";
import { tagOf } from "../storage/store";
import type { BrandStore } from "../storage/brand";
import { domainOrigin, hostOf, hostOfUrl, isDomain, RESERVED_SLUGS, siteApiUrl, siteEndpointUrl, siteUrl, withoutSite, type SlugStore } from "../storage/slugs";
import { endpointsOf, guidePages, label, markdownUrl, pageOf, type PageRef } from "./markdown";
import { pageHtml, type SiteLink } from "./pagehtml";

/** First path segments that are the app's own, never a site (US-H5.5/AC1: never a site slug either). */
export const RESERVED_SITES: ReadonlySet<string> = RESERVED_SLUGS;
export const PUBLIC_CACHE = "public, max-age=60";

const enc = encodeURIComponent;
const xml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const originOf = (req: FastifyRequest): string => `${req.protocol}://${req.host}`;
const queryOf = (req: FastifyRequest): string => (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "");
/** US-H5.5/AC3: a 301 to `url`. */
const moved = (reply: FastifyReply, url: string) => reply.code(301).header("location", url).send();
/** US-H12.5/AC4, AC5: a 301 to the site's own domain, kept by no cache: a removed domain must not be opened again. */
const leave = (reply: FastifyReply, url: string) => moved(reply.header("cache-control", "no-store"), url);

/** `/<site>/<page>.md?q` → `/api/public/<site>/markdown/<page>?q`, `/<site>/llms.txt` → its route; any other URL as it is. */
export function publicSiteUrl(url: string): string {
  const q = url.indexOf("?");
  const path = q < 0 ? url : url.slice(0, q);
  const qs = q < 0 ? "" : url.slice(q);
  const m = /^\/([^/]+)\/(.+)$/.exec(path);
  if (!m || RESERVED_SITES.has(m[1]!.toLowerCase())) return url;
  if (m[2] === "llms.txt") return `/api/public/${m[1]}/llms.txt${qs}`;
  if (m[2] === "sitemap.xml") return `/api/public/${m[1]}/sitemap.xml${qs}`;
  if (m[2]!.length > 3 && m[2]!.endsWith(".md")) return `/api/public/${m[1]}/markdown/${m[2]!.slice(0, -3)}${qs}`;
  return url;
}

/** US-H12.5: the requests on a site's own domain: the site, and the hub's URL of what they ask for. */
const onDomain = new WeakMap<object, { site: string; url: string }>();
/** The site whose own domain `req` came to; undefined on the hub's own host. */
export const ownSite = (req: FastifyRequest): string | undefined => onDomain.get(req.raw)?.site;

/** Fastify's rewriteUrl: the route's URL of a request. */
export const hubUrl = (raw: { url?: string }): string => onDomain.get(raw)?.url ?? publicSiteUrl(markdownUrl(raw.url ?? "/"));

/**
 * US-H12.5/AC2, AC3: the hub's URL of `url` on the domain of `site`: under `/<site>`, so that nothing of the hub itself can be
 * named, but for the site's public API, robots.txt and the web UI's own files.
 */
function domainUrl(site: string, url: string): string {
  const path = url.split("?")[0]!;
  const api = `/api/public/${enc(site)}`;
  if (path === api || path.startsWith(`${api}/`) || path === "/robots.txt" || path === "/favicon.svg" || path.startsWith("/assets/")) return url;
  return publicSiteUrl(`${siteUrl(site)}${url}`);
}

/**
 * US-H12.5: sends a request on a site's domain to that site. The host is req.host, which reads X-Forwarded-Host from a
 * trusted proxy only and is known once Fastify has picked a route, so the request is routed again with its URL on the hub.
 * Read from the database each time: a domain removed stops at once (AC5). Register it before any other onRequest hook.
 */
export function siteDomains(app: FastifyInstance, slugs: SlugStore, publicUrl?: string): void {
  const hub = hostOfUrl(publicUrl);
  app.addHook("onRequest", async (req, reply) => {
    if (onDomain.has(req.raw)) return; // routed again
    const host = hostOf(req.host);
    if (host === hub || !isDomain(host)) return;
    const found = await slugs.ofDomain(host);
    if (!found) return;
    if (!found.site || (req.method !== "GET" && req.method !== "HEAD")) throw new HubError(404, "not found");
    onDomain.set(req.raw, { site: found.site, url: domainUrl(found.site, req.originalUrl) });
    reply.hijack();
    app.routing(req.raw, reply.raw);
  });
}

const segments = (path: string): string => path.split("/").map(enc).join("/");
/** The URL of asset `path` (from the docs root) as public page `page` shows it (API-PUBLIC-ASSET). */
export const publicAssetUrl = (site: string, path: string, page: string): string =>
  `/api/public/${enc(site)}/asset/${segments(path)}?page=${enc(page)}`;

/** A site's links: each guide page's path after `/<site>/` (by guide path) and each API's slug (by collection). */
export interface SiteLinks { guides: ReadonlyMap<string, string>; apis: ReadonlyMap<string, string> }

/** A search hit's member URL (`/w/<ws>/…`) as the public site's, with its anchor. */
export function publicHitUrl(site: string, ws: string, url: string, links: SiteLinks): string {
  const hash = url.indexOf("#");
  const path = hash < 0 ? url : url.slice(0, hash);
  const anchor = hash < 0 ? "" : url.slice(hash);
  const w = `/w/${enc(ws)}`;
  if (path.startsWith(`${w}/guides/`)) {
    const rest = links.guides.get(decodeURIComponent(path.slice(w.length + "/guides/".length)));
    if (rest) return `${siteUrl(site, rest)}${anchor}`;
  }
  if (path.startsWith(`${w}/c/`)) {
    const rest = path.slice(w.length + "/c/".length);
    const at = rest.indexOf("/api");
    const slug = at > 0 ? links.apis.get(decodeURIComponent(rest.slice(0, at))) : undefined;
    if (slug) return `${siteApiUrl(site, slug)}${rest.slice(at + "/api".length)}${anchor}`;
  }
  return url;
}

const describe = (markdown: string): string => {
  const text = plainOf(markdown);
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
};

type PageBody =
  | { kind: "guide"; path: string; title: string; description: string; body: string; markdown: string }
  | ({ kind: "api"; title: string; description: string } & ApiPage);
/**
 * API-PUBLIC-PAGE: a guide (no editor, no frontmatter) or an API page (no notebook, no import source), with its
 * canonical public URL path (US-H5.5).
 */
export type PublicPage = PageBody & { url: string };

/** Whether `/<path>`'s first segment names a site rather than one of the app's own paths. */
export function isSitePath(path: string): boolean {
  const first = path.replace(/^\/+/, "").split("/")[0] ?? "";
  return !!first && !RESERVED_SITES.has(first.toLowerCase());
}

/** US-H12.1/AC5: a page in one language: the language's tag and the page's URL. */
export interface Alternate { lang: string; url: string }
/**
 * AC1: a page's HTML head; US-H5.5/AC4: with its canonical URL; US-H12.1/AC5: with its language and its alternates
 * (itself and its public translations), for a page in a language. body: the HTML of its text (US-H12.2).
 */
export interface SiteHead { title: string; description: string; canonical: string; body: string; lang?: string; alternates?: Alternate[] }
/** Where a site path leads instead; byLanguage: chosen by the visitor's Accept-Language (US-H12.1/AC6), so not for good. away: to the site's own domain (US-H12.5), which no cache may keep. */
export interface SiteRedirect { redirect: string; byLanguage?: boolean; away?: boolean }

/**
 * A site as a public URL names it: its workspace, its current slug, the visitor's sight and whether `s` is an old slug.
 * US-H12.5: domain, its own one; own, whether the request came to it.
 */
export interface SiteAt { ws: string; site: string; sight: Sight; moved: boolean; domain: string | null; own: boolean }
/** US-H12.5/AC2: a `/<site>/…` URL as links on the host asked write it: without the site on its own domain. */
const shown = (at: SiteAt, url: string): string => (at.own ? withoutSite(at.site, url) : url);

export interface PublicDeps { guides: GuideStore; apiref: ApiRefStore; audiences: AudienceStore; slugs: SlugStore }

/** The public site's reads, shared by its routes and by the web UI's HTML head (AC1), with one rate limit (AC5). */
export class PublicSite {
  readonly limit: RateLimit;
  /** HUB_PUBLIC_URL: the base of canonical URLs, llms.txt and the sitemap; else the request's origin. */
  readonly publicUrl?: string;

  constructor(readonly deps: PublicDeps, opts: { rateLimit?: number; publicUrl?: string } = {}) {
    this.limit = new RateLimit(opts.rateLimit ?? PUBLIC_RATE_LIMIT);
    this.publicUrl = opts.publicUrl;
  }

  base(origin: string): string {
    return (this.publicUrl || origin).replace(/\/+$/, "");
  }

  /** US-H12.5/AC4: a `/<site>/…` URL with its origin: the site's domain, without the site, when it has one. */
  absolute(at: Pick<SiteAt, "site" | "domain">, origin: string, url: string): string {
    return at.domain ? `${domainOrigin(at.domain, this.publicUrl, origin)}${withoutSite(at.site, url)}` : `${this.base(origin)}${url}`;
  }

  /**
   * The site `s` names and a signed-out visitor's sight in it; the site's 404 when there is none (AC2, AC6), checked
   * before an old slug redirects. own: the site whose domain the request came to (ownSite).
   */
  async siteOf(s: string, own?: string): Promise<SiteAt> {
    const found = await this.deps.slugs.resolveSite(s);
    const sight = found && (await this.deps.audiences.publicSight(found.ws));
    if (!found || !sight) throw new HubError(404, `no public site ${s}`);
    return { ws: found.ws, site: found.site, sight, moved: found.site !== s, domain: await this.deps.slugs.domain(found.ws), own: own === found.site };
  }

  /** The slug and domain of every site with something public; none while HUB_PUBLIC_DOCS is off. */
  async sites(): Promise<{ site: string; domain: string | null }[]> {
    const out: { site: string; domain: string | null }[] = [];
    for (const { ws, site, domain } of await this.deps.slugs.sites()) if (await this.deps.audiences.publicSight(ws)) out.push({ site, domain });
    return out;
  }

  async links(ws: string): Promise<SiteLinks> {
    const [g, a] = await Promise.all([this.deps.slugs.guideUrls(ws), this.deps.slugs.apiUrls(ws)]);
    return { guides: g.pages, apis: a.byName };
  }

  /**
   * US-H5.5: a page from its path after `/<site>/` (`api/<api slug>[/<METHOD>/<path>]`, else a guide's slugs), its
   * current path there, and whether `rest` is an old URL of it (AC3); 404 for none.
   */
  async locate(at: SiteAt, restIn: string): Promise<{ ref: PageRef; rest: string; moved: boolean }> {
    const { slugs } = this.deps;
    const rest = restIn.replace(/^\/+|\/+$/g, "");
    const parts = rest.split("/");
    if (parts[0] === "api" && parts[1]) {
      const apis = await slugs.apiUrls(at.ws);
      const col = apis.bySlug.get(parts[1]) ?? (await slugs.apiRedirect(at.ws, parts[1]));
      const slug = col && apis.byName.get(col);
      if (!col || !slug) throw new HubError(404, `no collection ${parts[1]}`);
      const tail = parts.slice(2);
      return { ref: pageOf(["c", col, "api", ...tail].join("/")), rest: ["api", slug, ...tail].join("/"), moved: slug !== parts[1] };
    }
    const urls = await slugs.guideUrls(at.ws);
    const path = urls.byUrl.get(rest);
    if (path) return { ref: { kind: "guide", path }, rest, moved: false };
    const to = rest ? await slugs.guideRedirect(at.ws, rest) : undefined;
    const current = to && urls.pages.get(to);
    if (!to || !current) throw new HubError(404, `no guide ${rest}`);
    return { ref: { kind: "guide", path: to }, rest: current, moved: true };
  }

  /** A public page, read before any redirect so an old URL never names a private page's new one (AC3). */
  async page(at: SiteAt, rest: string): Promise<{ page: PublicPage; rest: string; moved: boolean }> {
    const found = await this.locate(at, rest);
    const body = await this.read(at.ws, found.ref, at.sight);
    return { page: { ...body, url: shown(at, siteUrl(at.site, found.rest)) }, rest: found.rest, moved: at.moved || found.moved };
  }

  async read(ws: string, ref: PageRef, sight: Sight): Promise<PageBody> {
    const { guides, apiref, audiences } = this.deps;
    if (ref.kind === "guide") {
      const g = await guides.get(ws, ref.path);
      await audiences.checkGuide(ws, g.path, sight);
      // The author's own description, else the start of the page.
      const description = parseFrontmatter(g.text).keys.description?.trim() || describe(g.body);
      return { kind: "guide", path: g.path, title: g.title, description, body: g.body, markdown: `# ${g.title}\n\n${g.body}` };
    }
    const keep = await audiences.apiKeep(ws, ref.col, sight);
    const p = await apiref.page(ws, ref.col, ref.endpoint, keep);
    const title = p.page.kind === "endpoint" ? p.page.name : p.api.title;
    const page = p.page.kind === "endpoint" ? { ...p.page, notebook: null } : p.page;
    return { kind: "api", title, description: describe(p.page.description ?? "") || title, ...p, api: { ...p.api, source: null }, page };
  }

  /**
   * Where the links of public guide `path` lead for a visitor, by link as written: a public page's URL with its anchor, a
   * file's through API-PUBLIC-ASSET, or a public endpoint's page for `api:METHOD /path`. One that leads to something
   * private or to nothing is left out.
   */
  async linkUrls(at: SiteAt, path: string, body: string): Promise<Record<string, string>> {
    const { guides, audiences } = this.deps;
    const hrefs = linksOf(body);
    if (!hrefs.length) return {};
    const reads = async (page: string): Promise<boolean> => {
      try {
        await audiences.checkGuide(at.ws, page, at.sight);
        return true;
      } catch (e) {
        if (e instanceof HubError && e.status === 404) return false;
        throw e;
      }
    };
    const [pages, assets, urls] = await Promise.all([
      guides.links(at.ws, path, hrefs, reads), guides.assetLinks(at.ws, path, hrefs), this.links(at.ws),
    ]);
    const toPages = Object.entries(pages).flatMap(([href, to]): [string, string][] => {
      const rest = to.kind === "page" ? urls.guides.get(to.path) : undefined;
      if (to.kind !== "page" || !rest) return [];
      return [[href, `${shown(at, siteUrl(at.site, rest))}${to.anchor ? `#${enc(to.anchor)}` : ""}`]];
    });
    const toAssets = Object.entries(assets).map(([href, asset]): [string, string] => [href, publicAssetUrl(at.site, asset, path)]);
    return Object.fromEntries([...toPages, ...toAssets, ...(await this.endpointUrls(at, hrefs, urls))]);
  }

  /** The public page of the endpoint each `api:METHOD /path` link names, in the first API that has it public. */
  private async endpointUrls(at: SiteAt, hrefs: string[], urls: SiteLinks): Promise<[string, string][]> {
    const wanted = hrefs.flatMap((href): [string, string][] => {
      const key = apiLinkKey(href);
      return key ? [[href, key]] : [];
    });
    if (!wanted.length) return [];
    const { apiref, audiences } = this.deps;
    const found = new Map<string, string>();
    for (const api of await apiref.list([at.ws])) {
      const slug = urls.apis.get(api.collection);
      if (!slug) continue;
      const ops = await audiences.visibleOps(at.ws, api.collection, at.sight).catch(() => new Set<string>());
      for (const [href, key] of wanted) {
        if (found.has(href) || !ops.has(key)) continue;
        const space = key.indexOf(" ");
        found.set(href, shown(at, siteEndpointUrl(at.site, slug, key.slice(0, space), key.slice(space + 1))));
      }
    }
    return [...found];
  }

  async guideTree(ws: string, sight: Sight) {
    return this.deps.audiences.visibleGuides(ws, await this.deps.guides.tree(ws).catch(() => []), sight);
  }

  /** The site's APIs with a public endpoint, each with its URL. */
  async apis(at: SiteAt, links: SiteLinks) {
    const out: { collection: string; title: string; version: string; category: string | null; slug: string; url: string }[] = [];
    for (const a of await this.deps.apiref.list([at.ws])) {
      const ops = await this.deps.audiences.visibleOps(at.ws, a.collection, at.sight).catch(() => new Set<string>());
      const slug = links.apis.get(a.collection);
      if (ops.size && slug) out.push({ collection: a.collection, title: a.title, version: a.version, category: a.category, slug, url: shown(at, siteApiUrl(at.site, slug)) });
    }
    return out;
  }

  /**
   * US-H12.2/AC4: links to every public guide and API of the site; on an API's page to its public endpoints too, so each
   * page is one or two links away and a big API is not listed on every page.
   */
  private async nav(at: SiteAt, tree: GuideNode[], links: SiteLinks, page?: PublicPage): Promise<SiteLink[]> {
    const guides = guidePages(tree).flatMap((g) => {
      const rest = links.guides.get(g.path);
      return rest ? [{ title: g.title, url: shown(at, siteUrl(at.site, rest)) }] : [];
    });
    const slug = page?.kind === "api" ? links.apis.get(page.api.collection) : undefined;
    const endpoints = page?.kind === "api" && slug
      ? endpointsOf(page.tree).map((e) => ({ title: e.name, url: shown(at, siteEndpointUrl(at.site, slug, e.method, e.path)) }))
      : [];
    return [...guides, ...(await this.apis(at, links)).map(({ title, url }) => ({ title, url })), ...endpoints];
  }

  /** US-H12.1/AC5: the alternates of a guide page of the site, by guide path; none for a page in no language. */
  alternates(at: SiteAt, origin: string, tree: GuideNode[], links: SiteLinks): (path: string) => Alternate[] {
    const languages = languagesOf(tree);
    const pages = new Set(guidePages(tree).map((g) => g.path));
    return (path) => translationsOf(languages, pages, path).flatMap((t) => {
      const rest = links.guides.get(t.path);
      return rest ? [{ lang: t.tag, url: this.absolute(at, origin, siteUrl(at.site, rest)) }] : [];
    });
  }

  /**
   * AC1: the HTML head of a site path (`<site>/<page path>`): the page's title, description and canonical URL
   * (US-H5.5/AC4), and its text (US-H12.2); a redirect for an old site or page URL (AC3), and from the site itself to the
   * first page of the language `accept` (Accept-Language) asks for (US-H12.1/AC6); null for the 404 of a private or
   * missing page or site. US-H12.5/AC4: on the hub's host a public page of a site with a domain redirects to it; own: the
   * site whose domain the request came to.
   * Call it for site paths only (isSitePath).
   */
  async head(path: string, origin: string, accept?: string, own?: string): Promise<SiteHead | SiteRedirect | null> {
    const parts = path.replace(/^\/+|\/+$/g, "").split("/");
    try {
      const at = await this.siteOf(parts[0]!, own);
      const away = at.domain !== null && !at.own;
      const rest = parts.slice(1).join("/");
      if (!rest) {
        if (away) return { redirect: this.absolute(at, origin, siteUrl(at.site)), away };
        if (at.moved) return { redirect: siteUrl(at.site) };
        const [tree, links] = await Promise.all([this.guideTree(at.ws, at.sight), this.links(at.ws)]);
        const language = preferredLanguage(languagesOf(tree), accept);
        const first = language && links.guides.get(language.first);
        if (first) return { redirect: shown(at, siteUrl(at.site, first)), byLanguage: true };
        const description = `The public docs of ${at.site}.`;
        const body = pageHtml({ title: at.site, markdown: "", links: {} }, await this.nav(at, tree, links));
        return { title: at.site, description, canonical: this.absolute(at, origin, siteUrl(at.site)), body };
      }
      const p = await this.page(at, rest);
      const canonical = this.absolute(at, origin, siteUrl(at.site, p.rest));
      if (away) return { redirect: canonical, away };
      if (p.moved) return { redirect: p.page.url };
      const [tree, links] = await Promise.all([this.guideTree(at.ws, at.sight), this.links(at.ws)]);
      const alternates = p.page.kind === "guide" ? this.alternates(at, origin, tree, links)(p.page.path) : [];
      const text = p.page.kind === "guide"
        ? { markdown: p.page.body, links: await this.linkUrls(at, p.page.path, p.page.body) }
        : { markdown: p.page.markdown.replace(/^# .*\n/, ""), links: {} };
      const body = pageHtml({ title: p.page.title, ...text }, await this.nav(at, tree, links, p.page));
      const lang = alternates.find((a) => a.url === canonical)?.lang;
      return { title: `${p.page.title} · ${at.site}`, description: p.page.description, canonical, body, ...(lang ? { lang, alternates } : {}) };
    } catch (e) {
      if (e instanceof HubError && e.status < 500) return null;
      throw e;
    }
  }
}

export interface PublicOptions {
  pub: PublicSite;
  search: SearchService;
  /** US-H9.3: counts the public searches that found nothing. */
  insights?: InsightStore;
  /** US-H10.2: the site's logo, name and colour, in API-PUBLIC-TREE. */
  brand?: BrandStore;
}

export const publicRoutes: FastifyPluginAsync<PublicOptions> = async (app, { pub, search, insights, brand }) => {
  const { apiref, audiences, guides } = pub.deps;

  // AC5: before anything is read. These hooks reach this plugin's routes only.
  app.addHook("onRequest", async (req, reply) => {
    const wait = pub.limit.take(req.ip);
    if (wait) return reply.code(429).header("retry-after", String(wait)).send({ error: `too many requests: try again in ${wait} s` });
  });
  // AC4: cached for a minute, and never a cookie.
  app.addHook("onSend", async (_req, reply, payload) => {
    if (reply.statusCode < 400 && !reply.hasHeader("cache-control")) reply.header("cache-control", PUBLIC_CACHE);
    reply.removeHeader("set-cookie");
    return payload;
  });

  /** The public APIs of a site: each with the tree a visitor reads; skipped when nothing in it is public. */
  const publicApis = async (at: SiteAt) => {
    const out: { api: Awaited<ReturnType<typeof apiref.list>>[number]; tree: RefNode[] }[] = [];
    for (const api of await apiref.list([at.ws])) {
      try {
        out.push({ api, tree: (await apiref.page(at.ws, api.collection, undefined, await audiences.apiKeep(at.ws, api.collection, at.sight))).tree });
      } catch {
        // nothing public in it, or a document that no longer parses
      }
    }
    return out;
  };

  // API-PUBLIC-TREE — the site's public guides with their URLs, and the APIs with a public endpoint (AC1). US-H12.1/AC1:
  // and its languages, each with its first page's URL.
  app.get<{ Params: { site: string } }>("/api/public/:site", { config: { apiId: "API-PUBLIC-TREE" } }, async (req, reply) => {
    const at = await pub.siteOf(req.params.site, ownSite(req));
    if (at.moved) return moved(reply, `/api/public/${enc(at.site)}`);
    const links = await pub.links(at.ws);
    const guides = await pub.guideTree(at.ws, at.sight);
    const pages = Object.fromEntries(guidePages(guides).flatMap((g) => {
      const rest = links.guides.get(g.path);
      return rest ? [[g.path, shown(at, siteUrl(at.site, rest))]] : [];
    }));
    const languages = languagesOf(guides).flatMap(({ tag, name, first }) => (pages[first] ? [{ tag, name, url: pages[first] }] : []));
    const apis = await pub.apis(at, links);
    // US-H10.2/AC4: the site's brand, so a signed-out visitor sees its logo and colour.
    return { site: at.site, guides, pages, languages, apis, brand: brand ? await brand.get(at.ws) : null };
  });

  // API-PUBLIC-PAGE — ?path=<the page's path after /<site>/> (AC1, AC2); an old URL answers 301 (US-H5.5/AC3). A guide
  // comes with `links`: the public URL of each of its links that leads somewhere public.
  app.get<{ Params: { site: string }; Querystring: { path?: unknown } }>("/api/public/:site/page", { config: { apiId: "API-PUBLIC-PAGE" } }, async (req, reply) => {
    const at = await pub.siteOf(req.params.site, ownSite(req));
    const p = await pub.page(at, typeof req.query.path === "string" ? req.query.path : "");
    if (p.moved) return moved(reply, `/api/public/${enc(at.site)}/page?path=${enc(p.rest)}`);
    if (p.page.kind !== "guide") return p.page;
    return { ...p.page, links: await pub.linkUrls(at, p.page.path, p.page.body) };
  });

  // API-PUBLIC-ASSET — an image or a PDF of the docs, ?page=<the guide path of the public page that shows it>: only a file
  // that page links to, so a private page's files stay private in a public folder too; else the 404 of a missing one. An
  // SVG runs no script (CSP sandbox) and no file is sniffed as another type, as in API-GUIDE-ASSET.
  app.get<{ Params: { site: string; "*": string }; Querystring: { page?: unknown } }>("/api/public/:site/asset/*", { config: { apiId: "API-PUBLIC-ASSET" } }, async (req, reply) => {
    const at = await pub.siteOf(req.params.site);
    const path = guideAssetPath(req.params["*"]);
    const page = await guides.get(at.ws, guidePath(req.query.page));
    await audiences.checkGuide(at.ws, page.path, at.sight);
    if (at.moved) return moved(reply, publicAssetUrl(at.site, path, page.path));
    const shown = await guides.assetLinks(at.ws, page.path, linksOf(page.body));
    if (!Object.values(shown).includes(path)) throw new HubError(404, `no asset ${path}`);
    const asset = await guides.asset(at.ws, path);
    reply.header("content-type", asset.type).header("etag", `"${asset.version}"`).header("x-content-type-options", "nosniff");
    if (asset.type === "image/svg+xml") reply.header("content-security-policy", "sandbox");
    if (tagOf(req.headers["if-none-match"]) === asset.version) return reply.code(304).send();
    return reply.send(asset.bytes);
  });

  // API-PUBLIC-SEARCH — ?q=…&scope=all|guides|api: the public pages and endpoints only, filtered in SQL (AC3)
  // US-H12.1/AC3: &lang=<tag> leaves out the pages of the site's other languages; one the site doesn't have changes nothing
  app.get<{ Params: { site: string }; Querystring: { q?: unknown; scope?: unknown; lang?: unknown } }>("/api/public/:site/search", { config: { apiId: "API-PUBLIC-SEARCH" } }, async (req, reply) => {
    const at = await pub.siteOf(req.params.site, ownSite(req));
    if (at.moved) return moved(reply, `/api/public/${enc(at.site)}/search${queryOf(req)}`);
    const languages = req.query.lang ? languagesOf(await pub.guideTree(at.ws, at.sight)).map((l) => l.tag) : [];
    const others = languages.some((tag) => tag === req.query.lang) ? languages.filter((tag) => tag !== req.query.lang) : [];
    const answer = await search.answer(new Set(), { q: req.query.q, scope: req.query.scope, ws: at.ws }, await audiences.docsIn(at.ws, at.sight), others);
    // US-H9.3/AC2: a public search that found nothing is counted too.
    if (insights && answer.total === 0) await insights.miss(at.ws, req.query.q).catch(() => undefined);
    const links = await pub.links(at.ws);
    for (const g of answer.groups) for (const h of g.hits) h.url = shown(at, publicHitUrl(at.site, at.ws, h.url, links));
    return answer;
  });

  // API-PUBLIC-MARKDOWN — `/<site>/<page>.md`, rewritten here (AC3); an old URL answers 301 to the new `.md`
  app.get<{ Params: { site: string; "*": string } }>("/api/public/:site/markdown/*", { config: { apiId: "API-PUBLIC-MARKDOWN" } }, async (req, reply) => {
    const at = await pub.siteOf(req.params.site, ownSite(req));
    const p = await pub.page(at, req.params["*"]);
    if (at.domain && !at.own) return leave(reply, `${pub.absolute(at, originOf(req), siteUrl(at.site, p.rest))}.md`);
    if (p.moved) return moved(reply, `${p.page.url}.md`);
    return reply.type("text/markdown; charset=utf-8").send(p.page.markdown);
  });

  // API-PUBLIC-LLMS — `/<site>/llms.txt`: the title and .md URL of every public page (AC3)
  app.get<{ Params: { site: string } }>("/api/public/:site/llms.txt", { config: { apiId: "API-PUBLIC-LLMS" } }, async (req, reply) => {
    const at = await pub.siteOf(req.params.site, ownSite(req));
    const { site } = at;
    const urlOf = (url: string) => pub.absolute(at, originOf(req), url);
    if (at.domain && !at.own) return leave(reply, urlOf(siteUrl(site, "llms.txt")));
    if (at.moved) return moved(reply, `${siteUrl(site)}/llms.txt`);
    const links = await pub.links(at.ws);
    const lines = [`# ${site}`, "", `> The public docs of ${site}: guides and API Reference, each as Markdown.`, ""];
    const pages = guidePages(await pub.guideTree(at.ws, at.sight)).filter((g) => links.guides.has(g.path));
    if (pages.length) lines.push("## Guides", "", ...pages.map((g) => `- [${label(g.title)}](${urlOf(siteUrl(site, links.guides.get(g.path)!))}.md)`), "");
    for (const { api, tree } of await publicApis(at)) {
      const slug = links.apis.get(api.collection);
      if (!slug) continue;
      lines.push(`## API Reference · ${api.title}`, "", `- [${label(api.title)}](${urlOf(siteApiUrl(site, slug))}.md): API overview, version ${api.version}`);
      for (const e of endpointsOf(tree)) lines.push(`- [${label(e.name)}](${urlOf(siteEndpointUrl(site, slug, e.method, e.path))}.md): ${e.method} ${e.path}`);
      lines.push("");
    }
    return reply.type("text/plain; charset=utf-8").send(lines.join("\n"));
  });

  // API-PUBLIC-ROBOTS — `/robots.txt`: crawlers read the public sites and what their pages load, never the app; nothing
  // while no site is public. US-H12.5/AC2: on a site's domain, all of it: its API Reference is under /api/ there
  app.get("/robots.txt", { config: { apiId: "API-PUBLIC-ROBOTS" } }, async (req, reply) => {
    const own = ownSite(req);
    if (own !== undefined) {
      const sitemap = pub.absolute(await pub.siteOf(own, own), originOf(req), siteUrl(own, "sitemap.xml"));
      return reply.type("text/plain; charset=utf-8").send(`User-agent: *\nAllow: /\n\nSitemap: ${sitemap}\n`);
    }
    const lines = (await pub.sites()).length
      ? ["User-agent: *", "Allow: /api/public/", "Disallow: /api/", "Disallow: /w/", "", `Sitemap: ${pub.base(originOf(req))}/sitemap.xml`]
      : ["User-agent: *", "Disallow: /"];
    return reply.type("text/plain; charset=utf-8").send(`${lines.join("\n")}\n`);
  });

  // API-PUBLIC-SITEMAPS — `/sitemap.xml`: an index of the public sites' sitemaps; 404 while no site is public
  app.get("/sitemap.xml", { config: { apiId: "API-PUBLIC-SITEMAPS" } }, async (req, reply) => {
    const sites = await pub.sites();
    if (!sites.length) throw new HubError(404, "no public site");
    const body = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...sites.map((s) => `  <sitemap><loc>${xml(pub.absolute(s, originOf(req), siteUrl(s.site, "sitemap.xml")))}</loc></sitemap>`),
      "</sitemapindex>",
      "",
    ].join("\n");
    return reply.type("application/xml; charset=utf-8").send(body);
  });

  // API-PUBLIC-SITEMAP — `/<site>/sitemap.xml`: the canonical URL and last change of each public page (US-H5.5/AC4), with its
  // translations (US-H12.1/AC5)
  app.get<{ Params: { site: string } }>("/api/public/:site/sitemap.xml", { config: { apiId: "API-PUBLIC-SITEMAP" } }, async (req, reply) => {
    const at = await pub.siteOf(req.params.site, ownSite(req));
    const urlOf = (url: string) => pub.absolute(at, originOf(req), url);
    if (at.domain && !at.own) return leave(reply, urlOf(siteUrl(at.site, "sitemap.xml")));
    if (at.moved) return moved(reply, `${siteUrl(at.site)}/sitemap.xml`);
    const links = await pub.links(at.ws);
    const tree = await pub.guideTree(at.ws, at.sight);
    const alternates = pub.alternates(at, originOf(req), tree, links);
    const entries: { loc: string; lastmod: string; alternates?: Alternate[] }[] = [];
    for (const g of guidePages(tree)) {
      const rest = links.guides.get(g.path);
      if (rest) entries.push({ loc: urlOf(siteUrl(at.site, rest)), lastmod: (await guides.get(at.ws, g.path)).updatedAt, alternates: alternates(g.path) });
    }
    for (const { api, tree } of await publicApis(at)) {
      const slug = links.apis.get(api.collection);
      if (!slug) continue;
      entries.push({ loc: urlOf(siteApiUrl(at.site, slug)), lastmod: api.syncedAt });
      for (const e of endpointsOf(tree)) entries.push({ loc: urlOf(siteEndpointUrl(at.site, slug, e.method, e.path)), lastmod: api.syncedAt });
    }
    const body = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${entries.some((e) => e.alternates?.length) ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : ""}>`,
      ...entries.map((e) => {
        const links = (e.alternates ?? []).map((a) => `<xhtml:link rel="alternate" hreflang="${xml(a.lang)}" href="${xml(a.url)}" />`).join("");
        return `  <url><loc>${xml(e.loc)}</loc><lastmod>${xml(e.lastmod)}</lastmod>${links}</url>`;
      }),
      "</urlset>",
      "",
    ].join("\n");
    return reply.type("application/xml; charset=utf-8").send(body);
  });
};
