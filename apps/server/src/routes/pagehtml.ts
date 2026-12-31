// US-H12.2 — a public page as HTML, for readers that run no JavaScript: search engines, link previews, AI assistants.
// It goes into index.html's #root (routes/web.ts), where the web UI (SCR-PUBLIC-DOCS) then replaces it.
// The Markdown goes through the web UI's own renderer with its rules (apps/web: Markdown.tsx, portal/markdown.ts):
// react-markdown drops raw HTML, a heading has its headingIds id and a link the public URL API-PUBLIC-PAGE gives it. A
// link that leads to a private or missing page, or to an unsafe target, is its text.
import { createHash } from "node:crypto";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { headingIds } from "@beepost-hub/format";
import { slugify } from "@beepost-hub/odf";

export interface SiteLink { title: string; url: string }
export interface PageText {
  title: string;
  /** Its text without the title. */
  markdown: string;
  /** The public URL of each link and image, as written (PublicSite.linkUrls). */
  links: Record<string, string>;
}

interface MdNode {
  type: string; value?: string; url?: string; depth?: number; identifier?: string; children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

const API_URL = /^api:([A-Za-z]+)(?:\s|%20)+(\/\S*)$/;
/** `[label](api:METHOD /path)`: its space makes it plain text to Markdown. */
const API_TEXT = /\[([^\]\n]+)\]\(<?api:([A-Za-z]+)\s+(\/[^\s)>]*)>?\)/g;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

const textOf = (n: MdNode): string => n.value ?? (n.children ?? []).map(textOf).join("");
const all = (node: MdNode, type: string): MdNode[] => [...(node.type === type ? [node] : []), ...(node.children ?? []).flatMap((c) => all(c, type))];

/** Where a link or an image leads for a visitor; undefined for nowhere public, or an unsafe target. */
function targetOf(href: string, links: ReadonlyMap<string, string>): string | undefined {
  const api = API_URL.exec(href);
  if (api) return links.get(`api:${api[1]} ${api[2]}`);
  if (href.startsWith("#")) return href;
  return EXTERNAL.test(href) ? defaultUrlTransform(href) || undefined : links.get(href);
}

const linkOf = (url: string | undefined, children: MdNode[]): MdNode =>
  url ? { type: "link", url, children } : { type: "emphasis", children, data: { hName: "span" } };

/** The remark plugin: the page's links and images as a visitor gets them, and the ids of its headings. */
function publicMarkdown(links: ReadonlyMap<string, string>) {
  return (tree: MdNode): void => {
    // The first definition of a name counts, as in Markdown.
    const named = new Map(all(tree, "definition").reverse().map((d) => [d.identifier, d.url]));
    const visit = (node: MdNode): MdNode[] => {
      const children = node.children?.flatMap(visit);
      const url = node.url ?? named.get(node.identifier) ?? "";
      if (node.type === "link" || node.type === "linkReference") return [linkOf(targetOf(url, links), children ?? [])];
      if (node.type === "image" || node.type === "imageReference") {
        const src = targetOf(url, links);
        return src ? [{ ...node, type: "image", url: src }] : [];
      }
      if (node.type !== "text" || !node.value?.includes("](")) return [children ? { ...node, children } : node];
      const out: MdNode[] = [];
      let last = 0;
      for (const m of node.value.matchAll(API_TEXT)) {
        out.push({ type: "text", value: node.value.slice(last, m.index) }, linkOf(links.get(`api:${m[2]} ${m[3]}`), [{ type: "text", value: m[1] }]));
        last = m.index + m[0].length;
      }
      return [...out, { type: "text", value: node.value.slice(last) }];
    };
    tree.children = (tree.children ?? []).flatMap(visit);

    const headings = all(tree, "heading");
    const ids = headingIds(headings.map((n) => ({ depth: n.depth ?? 1, text: textOf(n) })));
    const bySlug = new Map<string, string>();
    headings.forEach((n, i) => {
      n.data = { ...n.data, hProperties: { id: ids[i] } };
      const slug = slugify(textOf(n));
      if (!bySlug.has(slug)) bySlug.set(slug, ids[i]!);
    });
    // `#with-npm` names the first heading with that slug, whatever longer id it has.
    for (const a of all(tree, "link")) {
      if (!a.url?.startsWith("#")) continue;
      let anchor = a.url.slice(1);
      try {
        anchor = decodeURIComponent(anchor);
      } catch {
        // keep it as it is
      }
      const id = bySlug.get(anchor);
      if (id) a.url = `#${encodeURIComponent(id)}`;
    }
  };
}

const render = ({ markdown, links }: PageText): string => renderToStaticMarkup(h(ReactMarkdown, {
  skipHtml: true, remarkPlugins: [[remarkGfm, { singleTilde: false }], [publicMarkdown, new Map(Object.entries(links))]], children: markdown,
}));

/** Characters of HTML kept: a page of 100 KB takes longer to render than the spec's 100 ms. */
const MAX_KEPT = 20_000_000;
const kept = new Map<string, string>();
let size = 0;

/** The page's Markdown as HTML, kept by all it is made from, so a changed page or link is rendered again. */
function textHtml(page: PageText): string {
  const key = createHash("sha256").update(JSON.stringify([page.markdown, page.links])).digest("base64");
  const html = kept.get(key) ?? render(page);
  if (!kept.delete(key)) size += html.length;
  kept.set(key, html); // last: the pages read longest ago go first
  for (const [old, text] of kept) {
    if (size <= MAX_KEPT) break;
    kept.delete(old);
    size -= text.length;
  }
  return html;
}

/** What #root holds: the page's title and text, then the links that lead a crawler to the site's other pages (AC4). */
export function pageHtml(page: PageText, nav: SiteLink[]): string {
  return renderToStaticMarkup(h("div", null,
    h("main", null, h("article", { className: "doc" },
      h("h1", null, page.title),
      h("div", { className: "markdown", dangerouslySetInnerHTML: { __html: textHtml(page) } }),
    )),
    h("nav", { "aria-label": "All pages" }, h("ul", null, nav.map((l) => h("li", { key: l.url }, h("a", { href: l.url }, l.title))))),
  ));
}
