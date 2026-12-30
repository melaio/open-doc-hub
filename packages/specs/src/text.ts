// US-H11.1 — what the text of a spec file says. These functions follow Melaio's internal/specs (Go) line by line where a
// file can be written in more than one way: change them only together. The patterns spell out Go's \s ([\t\n\f\r ]) and
// Go's "." ([^\n]), which match less, or more, than JavaScript's.
import type { AC } from "./types";

const AC_LINE = /^[\t\n\f\r ]*[-*][\t\n\f\r ]+\[( |x|X)\][\t\n\f\r ]+(?:\*\*|`)?(AC\d[\w.-]*)(?:\*\*|`)?:?[\t\n\f\r ]*([^\n]*)$/;
const SLICE_AC_LINE = /^[\t\n\f\r ]*[-*][\t\n\f\r ]+\[( |x|X)\][\t\n\f\r ]+(?:\*\*|`)?(UC-\d+)\/(AC\d+)\b/;
const TASKS_HEAD = /^##[\t\n\f\r ]+tasks\b/i;
const SECTION_HEAD = /^#{1,2}[\t\n\f\r ]/;
/** The app's reader stops at a line this long. */
const MAX_LINE = 1024 * 1024;

const UC_MAIN = /^\d+\.[\t\n\f\r ]+/;
const UC_ALT = /^(\d+[a-z])\.[\t\n\f\r ]+/;
const UC_EXC = /^(E\d+)\.[\t\n\f\r ]+/;
const UC_RULE = /^- \*\*(RULE-\d+)\*\*/;
const UC_AC = /^- \*\*(AC\d+)\*\*[\t\n\f\r ]*([^\n]*)$/;
/** The parts a criterion proves: "(E1, RULE-01)". */
const UC_PROVES = /^\([\t\n\f\r ]*(?:(?:main|[A-Za-z]*-?\d+[a-z]?)[\t\n\f\r ]*(?:,[^)]*)?)\)[\t\n\f\r ]*/;

type Value = string | string[];

export interface Frontmatter {
  meta: Map<string, Value>;
  lines: string[];
  body: string;
  /** The keys written twice, of which the first counts. */
  twice: string[];
  ok: boolean;
}

/**
 * The lines between an opening "---" and the next line that is exactly "---", and what follows. Without them, all of the
 * text is the body.
 */
function splitFrontmatter(raw: string): { lines: string[]; body: string; ok: boolean } {
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const open = /^---\r?\n/.exec(text);
  if (!open) return { lines: [], body: text, ok: false };
  const lines: string[] = [];
  for (let at = open[0].length; at < text.length; ) {
    const nl = text.indexOf("\n", at);
    const end = nl < 0 ? text.length : nl;
    const next = nl < 0 ? text.length : nl + 1;
    const line = text.slice(at, end).replace(/\r$/, "");
    if (/^---[ \t]*$/.test(line)) return { lines, body: text.slice(next), ok: true };
    lines.push(line);
    at = next;
  }
  return { lines: [], body: text, ok: false };
}

/** Reads the flat YAML at the top of a file: scalars, [a, b] and block lists. */
export function frontmatter(raw: string): Frontmatter {
  const { lines, body, ok } = splitFrontmatter(raw);
  const meta = new Map<string, Value>();
  const twice: string[] = [];
  let open: string | undefined; // the key of an empty "key:" line, whose "- item" lines may follow
  for (const line of lines) {
    const t = line.trim();
    if (t === "" || t.startsWith("#")) continue;
    if (t === "-" || t.startsWith("- ")) {
      if (open !== undefined) {
        const item = str(valueOf(t.slice(1).trim()));
        meta.set(open, [...list(meta.get(open)), ...(item ? [item] : [])]);
      }
      continue;
    }
    open = undefined;
    const colon = line.indexOf(":");
    if (line[0] === " " || line[0] === "\t" || colon < 0) continue;
    const k = line.slice(0, colon).trim();
    const v = line.slice(colon + 1).trim();
    if (meta.has(k)) {
      twice.push(k);
      continue;
    }
    meta.set(k, valueOf(v));
    if (v === "") open = k;
  }
  return { meta, lines, body, twice, ok };
}

function valueOf(v: string): Value {
  if (v.startsWith("[") && v.endsWith("]")) return splitList(v.slice(1, -1)).map((x) => str(valueOf(x))).filter(Boolean);
  if (v.startsWith('"')) {
    const s = jsonString(v);
    if (s !== undefined) return s;
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replaceAll("''", "'");
  const comment = v.indexOf(" #");
  return comment >= 0 ? v.slice(0, comment).trim() : v;
}

function jsonString(s: string): string | undefined {
  try {
    const v: unknown = JSON.parse(s);
    return typeof v === "string" ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Splits at the commas outside quotes. */
function splitList(s: string): string[] {
  const out: string[] = [];
  let quote = "";
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ",") {
      out.push(s.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...out, s.slice(start).trim()];
}

export const str = (v: Value | undefined): string => (typeof v === "string" ? v.trim() : "");

export function list(v: Value | undefined): string[] {
  if (Array.isArray(v)) return v;
  return v ? [v] : [];
}

export function heading(body: string): string {
  return body.split("\n").find((l) => l.startsWith("# "))?.slice(2).trim() ?? "";
}

/** The first prose after the title. */
export function firstParagraph(body: string): string {
  const para: string[] = [];
  for (const l of body.split("\n")) {
    const t = l.trim();
    if (t === "" && para.length > 0) break;
    if (t === "" || /^(?:#|\||>|```)/.test(t)) continue;
    para.push(t);
  }
  return para.join(" ");
}

/**
 * The lines of a body that can be a criterion: a checkbox under "## Tasks" is a step of the worker, never a criterion. A
 * heading inside a ``` fence opens nothing.
 */
function* criterionLines(body: string): Generator<string> {
  let tasks = false;
  let fence = false;
  for (const raw of body.split("\n")) {
    const l = raw.replace(/\r$/, "");
    if (l.trim().startsWith("```")) {
      fence = !fence;
    } else if (!fence && SECTION_HEAD.test(l)) {
      tasks = TASKS_HEAD.test(l);
      continue;
    }
    if (!tasks) yield l;
  }
}

export function criteria(body: string): AC[] {
  const long = body.split("\n").findIndex((l) => Buffer.byteLength(l) >= MAX_LINE);
  const read = long < 0 ? body : body.split("\n").slice(0, long).join("\n");
  const out: AC[] = [];
  for (const l of criterionLines(read)) {
    const m = AC_LINE.exec(l);
    if (m) out.push({ id: m[2], text: m[3].trim(), done: m[1] !== " " });
  }
  return out;
}

/** The criteria of a slice, which only quote a use case: their text comes from it. */
export function sliceCriteria(body: string): (AC & { uc: string })[] {
  const out: (AC & { uc: string })[] = [];
  for (const l of criterionLines(body)) {
    const m = SLICE_AC_LINE.exec(l);
    if (m) out.push({ id: m[3], text: "", done: m[1] !== " ", uc: m[2] });
  }
  return out;
}

/** What a slice quotes of a docs/domain/UC-*.md. */
export interface UseCase {
  id: string;
  parts: Set<string>; // main, 2a, E1, RULE-01
  criteria: Map<string, string>; // AC1 -> its text
}

export function parseUseCase(raw: string): UseCase {
  const { meta, body } = frontmatter(raw);
  const uc: UseCase = { id: str(meta.get("id")), parts: new Set(), criteria: new Map() };
  let section = "";
  let fence = false;
  for (const l of body.split("\n")) {
    const t = l.trim();
    if (t.startsWith("```")) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (t.startsWith("## ")) {
      section = t.slice(3).trim().toLowerCase();
      continue;
    }
    const part = (re: RegExp): void => {
      const m = re.exec(t);
      if (m) uc.parts.add(m[1]);
    };
    if (section === "main flow" && UC_MAIN.test(t)) uc.parts.add("main");
    else if (section === "alternative flows") part(UC_ALT);
    else if (section === "exceptions") part(UC_EXC);
    else if (section === "business rules") part(UC_RULE);
    else if (section === "acceptance criteria") {
      const m = UC_AC.exec(t);
      if (!m) continue;
      // Of an accepted and a proposed line, the proposed one is what a slice delivers.
      const said = m[2].trim();
      const isNew = said.startsWith("(proposed)");
      if (uc.criteria.has(m[1]) && !isNew) continue;
      uc.criteria.set(m[1], (isNew ? said.slice("(proposed)".length) : said).trim().replace(UC_PROVES, ""));
    }
  }
  return uc;
}

/** The lines under "refs:" that are not {key: value, …} with a path. */
export function badRefs(lines: string[]): string[] {
  const at = lines.findIndex((l) => /^refs *:/.test(l));
  if (at < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const t = line.trim();
    if (!t.startsWith("- ")) break;
    if (!isRef(t.slice(1).trim())) out.push(t);
  }
  return out;
}

function isRef(ref: string): boolean {
  if (!ref.startsWith("{")) return false;
  let rest = ref.slice(1);
  let target = "";
  for (;;) {
    rest = rest.replace(/^[ \t,]+/, "");
    if (rest.startsWith("}")) return target !== "";
    const colon = rest.indexOf(":");
    if (colon < 0) return false;
    const key = rest.slice(0, colon).trim();
    const value = flowValue(rest.slice(colon + 1).replace(/^[ \t]+/, ""));
    if (!value) return false;
    if (key === "path") target = value.text;
    rest = value.rest;
  }
}

/** The value `s` starts with, plain or quoted, and what follows it. */
function flowValue(s: string): { text: string; rest: string } | undefined {
  if (s.startsWith('"')) {
    const quoted = /^"(?:[^"\\]|\\.)*"/.exec(s)?.[0] ?? "";
    const text = jsonString(quoted);
    return text === undefined ? undefined : { text, rest: s.slice(quoted.length) };
  }
  if (s.startsWith("'")) {
    const quoted = /^'(?:[^']|'')*'/.exec(s)?.[0]; // '' is a quote inside
    return quoted ? { text: quoted.slice(1, -1).replaceAll("''", "'"), rest: s.slice(quoted.length) } : undefined;
  }
  const end = s.search(/[,}]/);
  return end < 0 ? undefined : { text: s.slice(0, end).trim(), rest: s.slice(end) };
}

/** Orders text with its numbers compared as numbers: P2 before P10. */
export function compareNatural(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const na = digitsAt(a, i);
    const nb = digitsAt(b, j);
    if (na && nb) {
      if (Number(na) !== Number(nb)) return Number(na) - Number(nb);
      i += na.length;
      j += nb.length;
      continue;
    }
    if (a[i] !== b[j]) return a[i] < b[j] ? -1 : 1;
    i++;
    j++;
  }
  return a.length - i - (b.length - j);
}

function digitsAt(s: string, at: number): string {
  let end = at;
  while (s[end] >= "0" && s[end] <= "9") end++;
  return s.slice(at, end);
}
