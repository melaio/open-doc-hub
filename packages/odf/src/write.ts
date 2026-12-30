// Writes frontmatter by ODF: section 7 of standard/odf/v1.md (./names has the names of new files). These functions give
// texts; the caller writes the files. They also run in a browser (./browser), so no `node:` import here.
import { Document, isCollection, isMap, isScalar, parseDocument } from "yaml";
import { OdfError } from "./errors";
import { parseFrontmatter, type StandardKeys } from "./frontmatter";

/** The keys to set, a tool's own keys included. A key that is `undefined` is left as it is. */
export type FrontmatterPatch = StandardKeys & Record<string, unknown>;

/** The order in which new keys are added (rule 2.2). */
const STANDARD_KEYS = ["title", "order", "slug", "description", "tags", "hidden"];

// ---- Frontmatter (rules 7.1, 7.2 and 7.5)

/** `key: value` on one line: plain where YAML 1.1 and 1.2 both read it back, else quoted; lists as `[a, b]`. */
function lineOf(key: string, value: unknown): string {
  const doc = new Document({ [key]: value }, { compat: "yaml-1.1", aliasDuplicateObjects: false });
  const node: unknown = doc.get(key, true);
  if (isCollection(node)) node.flow = true;
  return doc
    .toString({
      lineWidth: 0,
      blockQuote: false,
      flowCollectionPadding: false,
      doubleQuotedMinMultiLineLength: Number.MAX_SAFE_INTEGER,
    })
    .replace(/\n$/, "");
}

const trimEnd = (text: string): string => text.replace(/[ \t\r\n]+$/, "");

/** Whether two values read from YAML are equal, nested lists and mappings included. */
function isSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((key) => Object.hasOwn(y, key) && isSame(x[key], y[key]));
}

/** Sets one key in the YAML between the `---` lines, which is empty or ends with a line end. */
function setKey(yaml: string, key: string, value: unknown, eol: string): string {
  const map = parseDocument(yaml, { keepSourceTokens: true }).contents;
  if (!isMap(map)) return `${yaml}${lineOf(key, value)}${eol}`;

  // Inside `{ }` a plain value could hold a `,` or `}`; JSON is always safe there.
  const text = map.flow ? JSON.stringify(value) : lineOf("k", value).slice("k: ".length);
  const pair = map.items.find((p) => isScalar(p.key) && String(p.key.value) === key);
  if (!pair) {
    if (!map.flow) {
      const start = map.range[0];
      const indent = yaml.slice(yaml.lastIndexOf("\n", start - 1) + 1, start);
      return `${yaml}${indent}${lineOf(key, value)}${eol}`;
    }
    const last = map.items.at(-1);
    const at = last ? (last.value?.range[1] ?? last.key.range[1]) : map.range[0] + 1;
    return `${yaml.slice(0, at)}${last ? ", " : ""}${JSON.stringify(key)}: ${text}${yaml.slice(at)}`;
  }

  const colon = pair.srcToken?.sep?.find((t) => t.type === "map-value-ind")?.offset;
  if (colon === undefined) {
    // A key alone in a flow mapping: `{ title, order: 1 }`.
    const at = pair.key.range[1];
    return `${yaml.slice(0, at)}: ${text}${yaml.slice(at)}`;
  }
  const at = colon + 1;
  const head = yaml.slice(0, at);
  const start = pair.value?.range[0] ?? at;
  const old = trimEnd(yaml.slice(start, pair.value?.range[1] ?? at));
  if (!old) return `${head} ${text}${yaml.slice(at)}`;

  const between = yaml.slice(at, start);
  const rest = yaml.slice(start + old.length);
  // A value that starts on a later line moves up to the key's line, before the comments that follow the key.
  if (between.includes("\n")) return `${head} ${text}${trimEnd(between)}${rest}`;
  // The comment after `|` or `>` is part of the old value's text.
  const comment = /^[|>]\S*([ \t]+#[^\r\n]*)/.exec(old)?.[1] ?? "";
  return `${head}${between || " "}${text}${comment}${rest}`;
}

/**
 * Sets keys in a page's frontmatter and gives the page's new text. Only those keys change: everything else stays byte
 * for byte. It throws an `OdfError` when the frontmatter is not valid YAML, or when a key can't be set without changing
 * another one, such as an alias of its value.
 */
export function setFrontmatter(text: string, patch: FrontmatterPatch): string {
  const before = parseFrontmatter(text);
  const isSet = (key: string): boolean =>
    isSame(before.data[key], patch[key]) ||
    isSame(before.keys[key as keyof StandardKeys], patch[key]);
  const given = Object.keys(patch);
  const keys = [
    ...STANDARD_KEYS.filter((key) => given.includes(key)),
    ...given.filter((key) => !STANDARD_KEYS.includes(key)),
  ].filter((key) => patch[key] !== undefined && !isSet(key));
  if (!keys.length) return text;
  if (!before.valid) throw new OdfError("the page's frontmatter is not valid YAML");

  const { bodyStart } = before;
  const open = /^\uFEFF?---(\r?\n)/.exec(text);
  const set = (yaml: string, eol: string): string => keys.reduce((y, key) => setKey(y, key, patch[key], eol), yaml);
  let result: string;
  if (open && bodyStart > open[0].length) {
    const start = open[0].length;
    const yaml = text.slice(start, bodyStart).replace(/---(?:\r?\n)?$/, "");
    result = `${open[0]}${set(yaml, open[1]!)}${text.slice(start + yaml.length)}`;
  } else {
    // No frontmatter yet: `bodyStart` is after the byte order mark, if there is one.
    const eol = /\r?\n/.exec(text)?.[0] ?? "\n";
    result = `${text.slice(0, bodyStart)}---${eol}${set("", eol)}---${eol}${text.slice(bodyStart)}`;
  }

  const after = parseFrontmatter(result);
  const expected = { ...before.data, ...Object.fromEntries(keys.map((key) => [key, patch[key]])) };
  if (!after.valid || !isSame(after.data, expected) || result.slice(after.bodyStart) !== text.slice(bodyStart)) {
    throw new OdfError(`the frontmatter can't be edited by changing only ${keys.map((k) => `\`${k}\``).join(", ")}`);
  }
  return result;
}

/**
 * The text of the `index.md` to create for a folder that has no page: a new folder, or one that gets its first key.
 * `group` is the text of the folder's deprecated `_group.md`, when it has one; its title and order are kept.
 */
export function folderPage(patch: FrontmatterPatch, group = ""): string {
  const old = parseFrontmatter(group).keys;
  return setFrontmatter("", { ...patch, title: patch.title ?? old.title, order: patch.order ?? old.order });
}
