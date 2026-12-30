// Frontmatter: section 2 of standard/odf/v1.md.
import { isAlias, isMap, isScalar, parseDocument } from "yaml";

/** The standard keys (rule 2.2), each absent when the page doesn't give a usable value (rule 2.3). */
export interface StandardKeys {
  title?: string;
  order?: number;
  slug?: string;
  description?: string;
  tags?: string[];
  hidden?: boolean;
}

export interface Frontmatter {
  /** Every key as YAML reads it, a tool's own keys included. */
  data: Record<string, unknown>;
  keys: StandardKeys;
  /** Where the body starts in the text that was parsed: after the closing line, or after a byte order mark. */
  bodyStart: number;
  /** False when there is a frontmatter block that is not a YAML mapping; it then has no keys (rule 2.4). */
  valid: boolean;
}

const NUMBER = /^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i;

function orderOf(value: unknown): number | undefined {
  const n = typeof value === "string" && NUMBER.test(value.trim()) ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

/** Reads a page's frontmatter. It never throws: broken YAML gives no keys and the same body. */
export function parseFrontmatter(text: string): Frontmatter {
  const open = /^\uFEFF?---\r?\n/.exec(text);
  const rest = open ? text.slice(open[0].length) : "";
  const close = open && /(?:^|\r?\n)---(?:\r?\n|$)/.exec(rest);
  if (!open || !close) return { data: {}, keys: {}, bodyStart: text.startsWith("\uFEFF") ? 1 : 0, valid: true };

  const bodyStart = open[0].length + close.index + close[0].length;
  const broken: Frontmatter = { data: {}, keys: {}, bodyStart, valid: false };
  try {
    const doc = parseDocument(rest.slice(0, close.index));
    if (doc.errors.length) return broken;
    const map = doc.contents;
    if (map === null || (isScalar(map) && map.value === null)) return { ...broken, valid: true };
    if (!isMap(map)) return broken;

    const data = doc.toJS() as Record<string, unknown>;
    // A number or boolean title is the text in the file (`1.10`), which only the YAML node still has.
    let node: unknown = map.get("title", true);
    if (isAlias(node)) node = node.resolve(doc);
    const written =
      isScalar(node) && (typeof node.value === "number" || typeof node.value === "boolean")
        ? (node.source ?? String(node.value))
        : data.title;

    const keys: StandardKeys = {};
    const title = textOf(written);
    const order = orderOf(data.order);
    const slug = textOf(data.slug);
    if (title !== undefined) keys.title = title;
    if (order !== undefined) keys.order = order;
    if (slug !== undefined) keys.slug = slug;
    if (typeof data.description === "string") keys.description = data.description;
    if (Array.isArray(data.tags) && data.tags.every((t) => typeof t === "string")) keys.tags = data.tags as string[];
    if (typeof data.hidden === "boolean") keys.hidden = data.hidden;
    return { data, keys, bodyStart, valid: true };
  } catch {
    // For example an alias without an anchor, or aliases that expand without end.
    return broken;
  }
}
