// The guides' Markdown extras (US-H2.1), as a remark plugin for the sanitising renderer of US-H1.6: every heading gets
// an id from the slug function the search index shares (AC4), and `[label](api:METHOD /path)` links to that endpoint's
// API Reference page, or renders as plain text, with a warning only editors see, when the workspace has no such
// endpoint (AC7). The space after the method makes that form plain text to Markdown, so it is found in text nodes;
// `<api:METHOD /path>` and `api:METHOD%20/path` are real links and are read too.
// US-H7.3/AC5: a relative link opens the page the hub resolved it to; one that leads to nothing stays as it is written.
// US-H7.4/AC2: a relative image, or a link to a file the hub serves, loads through API-GUIDE-ASSET.
import { headingIds } from "@beepost-hub/format";
import { slugify } from "@beepost-hub/odf/frontmatter";
import { enc } from "../api";
import { guideAssetUrl, type GuideLink } from "./api";

interface MdData { hName?: string; hProperties?: Record<string, unknown> }
export interface MdNode {
  type: string; value?: string; url?: string; title?: string | null; depth?: number; children?: MdNode[]; data?: MdData;
  alt?: string | null; identifier?: string; lang?: string | null;
}

export interface GuideMarkdownOptions {
  ws: string;
  /** endpointKey of each endpoint the workspace has (API-GUIDE-ENDPOINTS). */
  endpoints: ReadonlySet<string>;
  editor: boolean;
  /** Where the page's links lead, by link as linksToResolve gives it (useGuideLinks). */
  links?: ReadonlyMap<string, GuideLink>;
  /** The URL a guide page opens at: the portal's or the editor's. */
  pageUrl?(path: string): string;
  /** US-H7.4/AC2: the page's guide path; its relative images and files are found from its folder. */
  page?: string;
  /**
   * SCR-PUBLIC-DOCS: the public URL of each link and image, as written, that API-PUBLIC-PAGE resolved; they go first. With
   * it, a relative link that has none (a private or missing page) is plain text.
   */
  urls?: ReadonlyMap<string, string>;
}

const trimPath = (path: string): string => {
  const p = path.split(/[?#]/)[0]!;
  return p.length > 1 ? p.replace(/\/+$/, "") || "/" : p;
};

export const endpointKey = (method: string, path: string): string => `${method.toUpperCase()} ${trimPath(path)}`;

/** The API Reference page of an endpoint (SCR-APIREF-ENDPOINT): `/w/<ws>/api/<METHOD>/<path>`. */
export const apiRefUrl = (ws: string, method: string, path: string): string =>
  `/w/${enc(ws)}/api/${method.toUpperCase()}${trimPath(path).split("/").map(enc).join("/")}`;

const API_URL = /^api:([A-Za-z]+)(?:\s|%20)+(\/\S*)$/;
const API_TEXT = /\[([^\]\n]+)\]\(<?api:([A-Za-z]+)\s+(\/[^\s)>]*)>?\)/g;

export const textOf = (n: MdNode): string => n.value ?? (n.children ?? []).map(textOf).join("");

/** `[text](target)` and `[name]: target`, the target with or without angle brackets. */
const INLINE = /\]\(\s*(?:<([^>\n]*)>|((?:[^\s()]|\([^\s()]*\))+))/g;
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]*)>|(\S+))/gm;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const apiLink = (method: string, path: string): string => `api:${method} ${path}`;

/**
 * The links of a page that the hub has to resolve: the relative ones, and the `api:` ones that are not a workspace
 * endpoint (those come first). A text in a code block that looks like one is asked too, which changes nothing.
 */
export function linksToResolve(markdown: string, endpoints: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  const addApi = (method: string, path: string) => {
    if (!endpoints.has(endpointKey(method, path))) out.add(apiLink(method, path));
  };
  for (const m of markdown.matchAll(API_TEXT)) addApi(m[2]!, m[3]!);
  for (const m of [...markdown.matchAll(INLINE), ...markdown.matchAll(DEFINITION)]) {
    const href = m[1] ?? m[2] ?? "";
    const api = API_URL.exec(href);
    if (api) addApi(api[1]!, api[2]!);
    else if (href && !href.startsWith("#") && !EXTERNAL.test(href)) out.add(href);
  }
  return [...out].slice(0, 1000);
}

/** US-H7.4: the files the hub serves next to the pages (API-GUIDE-ASSET). */
const ASSET = /\.(?:png|jpe?g|gif|webp|svg|pdf)$/i;

/**
 * US-H7.4/AC2: the path from the docs root of a relative link written in page `page` (a guide path, so its folder is the
 * page's); undefined for an anchor, an absolute or external link, and one that leads out of the docs.
 */
export function assetPathOf(page: string, href: string): string | undefined {
  if (!href || href.startsWith("#") || href.startsWith("/") || EXTERNAL.test(href)) return undefined;
  const parts = page.split("/").slice(0, -1);
  for (const raw of href.split(/[?#]/)[0]!.split("/")) {
    let part = raw;
    try {
      part = decodeURIComponent(raw);
    } catch {
      // keep it as it is written
    }
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return undefined;
  }
  return parts.length ? parts.join("/") : undefined;
}

/** An image's or a file's URL through API-GUIDE-ASSET, when it is a relative link to a file the hub serves. */
function assetUrl(href: string, { ws, page }: GuideMarkdownOptions): string | undefined {
  const path = page === undefined ? undefined : assetPathOf(page, href);
  return path && ASSET.test(path) ? guideAssetUrl(ws, path) : undefined;
}

function openAt(href: string, opts: GuideMarkdownOptions): string {
  const url = opts.urls?.get(href);
  if (url) return url;
  const to = opts.links?.get(href);
  if (to?.kind === "page" && opts.pageUrl) return `${opts.pageUrl(to.path)}${to.anchor ? `#${enc(to.anchor)}` : ""}`;
  return assetUrl(href, opts) ?? href;
}

function endpointNodes(label: MdNode[], method: string, path: string, { ws, endpoints, editor, links, urls }: GuideMarkdownOptions): MdNode[] {
  const key = endpointKey(method, path);
  const url = urls?.get(apiLink(method, path)) ?? (endpoints.has(key) ? apiRefUrl(ws, method, path) : undefined);
  if (url) {
    return [{ type: "link", url, title: null, children: label, data: { hProperties: { className: ["api-link"], dataEndpoint: key } } }];
  }
  const plain: MdNode = { type: "emphasis", children: label, data: { hName: "span", hProperties: { className: ["api-unknown"] } } };
  if (!editor) return [plain];
  const found = links?.get(apiLink(method, path));
  const why = found?.kind === "operation"
    ? `⚠ ${key} is only in ${found.path}: import that file into a collection to give it a page`
    : `⚠ No endpoint ${key} in this workspace`;
  const warning: MdNode = {
    type: "emphasis",
    children: [{ type: "text", value: why }],
    data: { hName: "span", hProperties: { className: ["api-warn"], role: "note" } },
  };
  return [plain, warning];
}

function splitText(value: string, opts: GuideMarkdownOptions): MdNode[] {
  const out: MdNode[] = [];
  let last = 0;
  for (const m of value.matchAll(API_TEXT)) {
    if (m.index > last) out.push({ type: "text", value: value.slice(last, m.index) });
    out.push(...endpointNodes([{ type: "text", value: m[1]! }], m[2]!, m[3]!, opts));
    last = m.index + m[0].length;
  }
  if (!out.length) return [{ type: "text", value }];
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

function apiLinks(node: MdNode, opts: GuideMarkdownOptions): void {
  if (!node.children) return;
  const out: MdNode[] = [];
  for (const child of node.children) {
    const m = child.type === "link" && child.url ? API_URL.exec(child.url) : null;
    if (m) out.push(...endpointNodes(child.children ?? [], m[1]!, m[2]!, opts));
    else if (child.type === "text" && child.value?.includes("](")) out.push(...splitText(child.value, opts));
    else {
      if (child.type === "image" && child.url) child.url = opts.urls?.get(child.url) ?? assetUrl(child.url, opts) ?? child.url;
      if ((child.type === "link" || child.type === "definition") && child.url) child.url = openAt(child.url, opts);
      apiLinks(child, opts);
      out.push(child);
    }
  }
  node.children = out;
}

/** The target of each `[name]: target`, by name; the first one counts, as in Markdown. */
function definitions(node: MdNode, out = new Map<string, string>()): Map<string, string> {
  if (node.type === "definition" && node.identifier && node.url && !out.has(node.identifier)) out.set(node.identifier, node.url);
  for (const c of node.children ?? []) definitions(c, out);
  return out;
}

/** On the public site, a relative link without a public URL becomes its text: a visitor would only get a 404. */
function plainLinks(node: MdNode, urls: ReadonlyMap<string, string>, defs: ReadonlyMap<string, string>): void {
  for (const c of node.children ?? []) {
    plainLinks(c, urls, defs);
    const href = c.type === "link" ? c.url : c.type === "linkReference" ? defs.get(c.identifier ?? "") : undefined;
    if (!href || href.startsWith("#") || EXTERNAL.test(href) || urls.has(href)) continue;
    c.type = "emphasis";
    c.data = { hName: "span" };
  }
}

function headings(node: MdNode, out: MdNode[] = []): MdNode[] {
  if (node.type === "heading") out.push(node);
  for (const c of node.children ?? []) headings(c, out);
  return out;
}

/** `#with-npm` names the first heading with that ODF slug, whatever longer id the portal gives it. */
function ownAnchors(node: MdNode, ids: ReadonlyMap<string, string>): void {
  if ((node.type === "link" || node.type === "definition") && node.url?.startsWith("#")) {
    let anchor = node.url.slice(1);
    try {
      anchor = decodeURIComponent(anchor);
    } catch {
      // keep it as it is
    }
    const id = ids.get(anchor);
    if (id) node.url = `#${enc(id)}`;
  }
  for (const c of node.children ?? []) ownAnchors(c, ids);
}

/** The remark plugin: `remarkPlugins={[[guideMarkdown, options]]}`. */
export function guideMarkdown(opts: GuideMarkdownOptions) {
  return (tree: MdNode): void => {
    if (opts.urls) plainLinks(tree, opts.urls, definitions(tree));
    apiLinks(tree, opts);
    const found = headings(tree);
    const ids = headingIds(found.map((h) => ({ depth: h.depth ?? 1, text: textOf(h) })));
    found.forEach((h, i) => {
      h.data = { ...h.data, hProperties: { ...h.data?.hProperties, id: ids[i] } };
    });
    const bySlug = new Map<string, string>();
    found.forEach((h, i) => {
      const slug = slugify(textOf(h));
      if (!bySlug.has(slug)) bySlug.set(slug, ids[i]!);
    });
    ownAnchors(tree, bySlug);
  };
}
