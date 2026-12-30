// The spec files' Markdown extras (US-H11.4), as a remark plugin for the sanitising renderer the guides use (Markdown.tsx):
// links lead where linkTo says (AC3), an image is a link (AC6), a task's box shows ticked or not (AC2), an assumed answer of
// Decisions gets its label (AC4), and a heading has the id the forge gives it, for links such as spec.md#decisions.
import { textOf, type MdNode } from "../portal/markdown";
import { linkTo, type Place } from "./links";

export interface SpecMarkdownOptions extends Place {
  /** Put before the page's anchors: two files shown on one page keep theirs apart. */
  anchors?: string;
}

const BOX = /^\[([ xX])\](?:\s+|$)/;
/** AC4: the answer is what follows the first arrow. */
const ASSUMED = /^([^→]*→\s*)Assumed:/;
/** AC6: what can make a diagram load something from a host: an HTML tag other than <br>, a node's `img`, or CSS that loads. */
const LOADS = /<(?!br\s*\/?>)[/!?a-z]|\bimg\b|\b(?:url|image-set)\s*\(|@import\b/i;
/** A letter or a bracket written as an escape, in YAML, JSON or CSS. */
const ESCAPED = /\\[xu]?0*[2-7][0-9a-f]/i;

/** AC6: whether a Mermaid source is drawn; one that could contact a host is shown as code. */
function drawable(source: string): boolean {
  if (ESCAPED.test(source)) return false;
  // `<<interface>>` of a class diagram is no tag; a backslash can split a word that is read whole.
  return !LOADS.test(source.replace(/<<\s*[\w-]+\s*>>/g, " ").replace(/\\(?:\r?\n[ \t]*)?/g, ""));
}

const text = (value: string): MdNode => ({ type: "text", value });
/** An element Markdown has no node for. */
const element = (hName: string, hProperties: Record<string, unknown>, children: MdNode[] = []): MdNode =>
  ({ type: "emphasis", children, data: { hName, hProperties } });

/** The page's title is shown by the screen, so the one at the top of the file is left out. */
export const withoutTitle = (body: string): string => body.replace(/^\s*# .*\n?/, "");

function definitions(node: MdNode, out = new Map<string, string>()): Map<string, string> {
  if (node.type === "definition" && node.identifier && !out.has(node.identifier)) out.set(node.identifier, node.url ?? "");
  for (const c of node.children ?? []) definitions(c, out);
  return out;
}

/** The names that images without a description get. */
const fileName = (url: string): string => url.split(/[?#]/)[0]!.split("/").pop() || "Image";

function links(node: MdNode, opts: SpecMarkdownOptions, defs: ReadonlyMap<string, string>, inLink = false): void {
  if (!node.children) return;
  const leads = (url: string): string | undefined =>
    url.startsWith("#") && opts.anchors ? `#${opts.anchors}${url.slice(1)}` : linkTo(url, opts);
  node.children = node.children.flatMap((child): MdNode[] => {
    const url = child.url ?? defs.get(child.identifier ?? "") ?? "";
    if (child.type === "image" || child.type === "imageReference") {
      const name = text(child.alt || fileName(url));
      const to = inLink ? undefined : leads(url);
      return [to === undefined ? name : { type: "link", url: to, title: null, children: [name] }];
    }
    const isLink = child.type === "link" || child.type === "linkReference";
    links(child, opts, defs, inLink || isLink);
    if (!isLink) return [child];
    const to = leads(url);
    return to === undefined ? child.children ?? [] : [{ type: "link", url: to, title: null, children: child.children }];
  });
}

/** AC2: `- [x] …` as a box that can't be changed. */
function box(item: MdNode): void {
  const first = item.children?.[0];
  const start = first?.type === "paragraph" ? first.children?.[0] : undefined;
  const m = start?.type === "text" ? BOX.exec(start.value ?? "") : null;
  if (!m) return;
  const checked = m[1] !== " ";
  start!.value = start!.value!.slice(m[0].length);
  first!.children!.unshift(element("input", { type: "checkbox", disabled: true, checked, ariaLabel: checked ? "Ticked" : "Not ticked" }), text(" "));
  item.data = { ...item.data, hProperties: { style: "list-style: none" } };
}

/** AC4 */
function assumed(item: MdNode): void {
  const words = item.children?.[0]?.children;
  const i = words?.findIndex((n) => n.type === "text" && n.value?.includes("→")) ?? -1;
  const m = ASSUMED.exec(words?.[i]?.value ?? "");
  if (!m) return;
  words!.splice(i, 1, text(m[1]!), element("span", { className: ["pill"] }, [text("Assumed")]), text(words![i]!.value!.slice(m[0].length)));
}

function blocks(node: MdNode, opts: SpecMarkdownOptions, seen: Map<string, number>): void {
  let decisions = false;
  for (const child of node.children ?? []) {
    if (child.type === "heading") {
      const words = textOf(child);
      if ((child.depth ?? 1) <= 2) decisions = /^decisions\b/i.test(words);
      const own = words.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
      const n = seen.get(own) ?? 0;
      seen.set(own, n + 1);
      child.data = { ...child.data, hProperties: { id: `${opts.anchors ?? ""}${own}${n ? `-${n}` : ""}` } };
    } else if (child.type === "code" && child.lang?.split(/\s+/)[0] === "mermaid" && !drawable(child.value ?? "")) {
      child.lang = "text";
    } else {
      if (child.type === "listItem") box(child);
      if (decisions && child.type === "list") child.children?.forEach(assumed);
      blocks(child, opts, seen);
    }
  }
}

/** The remark plugin: `remarkPlugins={[[specMarkdown, options]]}`. */
export function specMarkdown(opts: SpecMarkdownOptions) {
  return (tree: MdNode): void => {
    links(tree, opts, definitions(tree));
    blocks(tree, opts, new Map());
  };
}
