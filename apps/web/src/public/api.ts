// US-H5.4: the public site's API (API-PUBLIC-TREE, API-PUBLIC-PAGE, API-PUBLIC-SEARCH) and its URLs. US-H5.5: the
// site is its slug and a page's URL its slugs, which the hub gives: each guide page's in the tree's `pages`, each API's
// slug, each page's canonical `url` (an old URL answers 301 to it); an endpoint is `<API URL>/<METHOD>/<path>`.
import { enc, send } from "../api";
import type { GuideNode } from "../portal/api";
import type { ApiPage } from "../portal/apiref/api";
import type { SearchAnswer, SearchScope } from "../portal/search/api";

/** First path segments that are the app's own (the server's RESERVED_SLUGS, storage/slugs.ts). */
export const RESERVED_SITES: ReadonlySet<string> = new Set([
  "w", "api", "admin", "account", "login", "logout", "setup", "trash", "assets", "health", "healthz", "public", "static",
  "llms.txt", "sitemap.xml", "robots.txt", "favicon.ico",
]);

export interface PublicApi { collection: string; title: string; version: string; category: string | null; slug: string; url: string }
/** US-H12.1: tag, the language's top folder; name, in that language; url, its first public page. */
export interface PublicLanguage { tag: string; name: string; url: string }
/** pages: each visible guide page's public URL, by guide path. */
/** US-H10.2: brand, the site's logo, name and colour (null fields: the hub's default). */
/** US-H12.1: languages, none for a site in one language. */
export interface PublicTree { site: string; guides: GuideNode[]; pages: Record<string, string>; apis: PublicApi[]; languages?: PublicLanguage[]; brand?: import("../api").Brand | null }
/** links: a guide's links and images that lead somewhere public, as written, with their URLs (a file: API-PUBLIC-ASSET). */
export type PublicPage = (
  | { kind: "guide"; path: string; title: string; description: string; body: string; markdown: string; links?: Record<string, string> }
  | ({ kind: "api"; title: string; description: string } & ApiPage)
) & { url: string };

const seg = (path: string): string => path.split("/").map(enc).join("/");
export const publicGuideUrl = (site: string, path: string): string => `/${enc(site)}/${seg(path)}`;
/** A site's API Reference: its public APIs. No page has this URL, the hub keeps the slug `api` for it. */
export const publicApisUrl = (site: string): string => `/${enc(site)}/api`;
/** An API's public URL from its slug. */
export const publicApiUrl = (site: string, slug: string): string => `/${enc(site)}/api/${enc(slug)}`;
/** An endpoint's, from its API's URL. */
export const publicEndpointUrl = (apiUrl: string, method: string, path: string): string => `${apiUrl}/${method.toUpperCase()}${seg(path)}`;

// API-PUBLIC-TREE
export async function getPublicTree(site: string): Promise<PublicTree> {
  return (await send("GET", `/api/public/${enc(site)}`)).json() as Promise<PublicTree>;
}

// API-PUBLIC-PAGE — path: the page's URL after /<site>/
export async function getPublicPage(site: string, path: string): Promise<PublicPage> {
  return (await send("GET", `/api/public/${enc(site)}/page?path=${enc(path)}`)).json() as Promise<PublicPage>;
}

// API-PUBLIC-SEARCH — lang: the pages of that language and of none (US-H12.1/AC3)
export async function searchPublic(site: string, q: string, scope: SearchScope = "all", lang?: string): Promise<SearchAnswer> {
  return (await send("GET", `/api/public/${enc(site)}/search?q=${enc(q)}&scope=${scope}${lang ? `&lang=${enc(lang)}` : ""}`)).json() as Promise<SearchAnswer>;
}
