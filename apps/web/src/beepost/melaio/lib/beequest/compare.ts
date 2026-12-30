// Response examples and compare (US-P20.4.4): a request's saved "known good" responses, and where two responses
// differ — JSON by structure (key order doesn't count), with fields left out of it (id, timestamp…). The Compare
// tab and an Assert step's "matches example" both read it.
import { diffLines } from "diff";
import type { BeeHeader, BeeItem, BeeResponse } from "../types";
import { fmtSize } from "../util";
import { headerMap, MAX_EXAMPLE_BYTES, MAX_EXAMPLES, reqOf, type ResExample } from "./model";
import { toJsonPath, type PathKey } from "./jsonview";

// ---------- examples ----------

/** A response as an example: its status, headers and body. Throws over 1 MB. */
export function toExample(res: BeeResponse, name: string): ResExample {
  const bytes = new TextEncoder().encode(res.body).length;
  if (bytes > MAX_EXAMPLE_BYTES) throw new Error(`The body is ${fmtSize(bytes)} — an example keeps up to ${fmtSize(MAX_EXAMPLE_BYTES)}.`);
  return {
    id: crypto.randomUUID(), name: name.trim() || String(res.status), status: res.status, ...(res.statusText ? { statusText: res.statusText } : {}),
    headers: res.headers.map((h) => ({ name: h.name, value: h.value })), body: res.body, ...(res.base64 ? { base64: true } : {}), at: Date.now(),
  };
}

/** The list with one more. Throws past 10. */
export function addExample(list: ResExample[] | undefined, ex: ResExample): ResExample[] {
  const l = list ?? [];
  if (l.length >= MAX_EXAMPLES) throw new Error(`A request keeps ${MAX_EXAMPLES} examples — delete one first.`);
  return [...l, ex];
}

/** An example as a response, to show it as one. */
export const exampleRes = (e: ResExample): BeeResponse => ({ status: e.status, statusText: e.statusText, headers: e.headers, body: e.body, base64: e.base64, size: e.body.length, timeMs: 0 });

/** The example an Assert step's "matches example" reads: the request ref's, by name (empty: its first), and that
 *  request's ignore list — else why there's none. */
export function findExample(items: BeeItem[], ref: string | undefined, name: string): { ex: ResExample; ignore: string[] } | string {
  const it = ref ? items.find((i) => i.id === ref && i.kind === "request") : undefined;
  if (!it) return ref ? "its request was deleted" : "pick the request whose example it matches";
  const r = reqOf(it), list = r.examples ?? [], want = name.trim();
  const ex = want ? list.find((e) => e.name === want) : list[0];
  if (!ex) return want ? `“${it.name}” has no example “${want}”` : `“${it.name}” has no example yet — Save as example on its response`;
  return { ex, ignore: r.compareIgnore ?? [] };
}

// ---------- fields left out ----------

/** "id, timestamp" (commas or lines) as the list kept. */
export const ignoreList = (s: string) => [...new Set(s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean))];

type Rule = { name: string } | { path: string[] };
const TOK = /\[\s*(\*|\d+|"[^"]*"|'[^']*')\s*\]|([^.[\]]+)/g;
/** A plain name (id) is that field at any depth; a path ($.meta.requestId, items[*].createdAt) is that place, * any key or index. */
function rulesOf(ignore: string[]): Rule[] {
  return ignore.map((raw) => {
    const s = raw.trim();
    if (!/[.[$]/.test(s)) return { name: s };
    return { path: [...s.replace(/^\$/, "").matchAll(TOK)].map((m) => (m[1] !== undefined ? m[1].replace(/^(["'])([\s\S]*)\1$/, "$2") : m[2].trim())).filter(Boolean) };
  });
}
const hit = (rules: Rule[], at: PathKey[]) => at.length > 0 && rules.some((r) => "name" in r
  ? at[at.length - 1] === r.name
  : r.path.length === at.length && r.path.every((k, i) => k === "*" || k === String(at[i])));

// ---------- JSON by structure ----------

export interface Difference { path: PathKey[]; kind: "added" | "removed" | "changed"; was?: unknown; now?: unknown }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Where `now` differs from `was`: objects key by key (in any order), lists item by item; an ignored field (and what's
 *  in it) isn't compared. At most max of them. */
export function diffJson(was: unknown, now: unknown, ignore: string[] = [], max = 500): Difference[] {
  const rules = rulesOf(ignore), out: Difference[] = [];
  const add = (d: Difference) => { if (out.length < max && !hit(rules, d.path)) out.push(d); };
  const walk = (a: unknown, b: unknown, at: PathKey[]) => {
    if (out.length >= max || hit(rules, at) || Object.is(a, b)) return;
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (i >= b.length) add({ path: [...at, i], kind: "removed", was: a[i] });
        else if (i >= a.length) add({ path: [...at, i], kind: "added", now: b[i] });
        else walk(a[i], b[i], [...at, i]);
      }
    } else if (isObj(a) && isObj(b)) {
      for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
        if (!Object.hasOwn(b, k)) add({ path: [...at, k], kind: "removed", was: a[k] });
        else if (!Object.hasOwn(a, k)) add({ path: [...at, k], kind: "added", now: b[k] });
        else walk(a[k], b[k], [...at, k]);
      }
    } else add({ path: at, kind: "changed", was: a, now: b });
  };
  walk(was, now, []);
  return out;
}

const short = (v: unknown) => { const s = v === undefined ? "nothing" : JSON.stringify(v) ?? String(v); return s.length > 60 ? s.slice(0, 59) + "…" : s; };
/** "$.a.b: 1 → 2", "$.x added", "$.y missing". */
export const describe = (d: Difference) => `${toJsonPath(d.path)}${d.kind === "added" ? " added: " + short(d.now) : d.kind === "removed" ? " missing (was " + short(d.was) + ")" : ": " + short(d.was) + " → " + short(d.now)}`;

/** The same value with keys sorted and ignored fields left out: what the two columns show. */
function canonical(v: unknown, rules: Rule[], at: PathKey[] = []): unknown {
  if (Array.isArray(v)) return v.map((x, i) => canonical(x, rules, [...at, i]));
  if (isObj(v)) return Object.fromEntries(Object.keys(v).sort().filter((k) => !hit(rules, [...at, k])).map((k) => [k, canonical(v[k], rules, [...at, k])]));
  return v;
}

// ---------- two responses ----------

export interface Side { status: number; statusText?: string; headers: BeeHeader[]; body: string; base64?: boolean }
export interface Compared {
  /** both bodies are JSON: compared by structure (diffs); else as text */
  json: boolean;
  status?: { was: number; now: number };
  diffs: Difference[];
  /** headers (withHeaders), by lower-case name */
  headers: Difference[];
  /** the texts the two columns show (JSON: keys sorted, ignored fields left out) */
  left: string; right: string;
  same: boolean;
}

const parsed = (s: Side): { v: unknown } | undefined => {
  if (s.base64 || !s.body.trim()) return undefined;
  try { return { v: JSON.parse(s.body) as unknown }; } catch { return undefined; }
};

/** was (an example, a history entry, the send before) against now: status, body (JSON by structure), and headers when asked. */
export function compareResponses(was: Side, now: Side, ignore: string[] = [], withHeaders = false): Compared {
  const rules = rulesOf(ignore);
  const a = parsed(was), b = parsed(now), json = !!a && !!b;
  const diffs = json ? diffJson(a.v, b.v, ignore) : [];
  const headers = withHeaders ? diffJson(headerMap(was.headers), headerMap(now.headers), ignore) : [];
  const status = was.status !== now.status ? { was: was.status, now: now.status } : undefined;
  const pretty = (v: unknown) => JSON.stringify(canonical(v, rules), null, 2) ?? "";
  const left = json ? pretty(a.v) : was.body, right = json ? pretty(b.v) : now.body;
  return { json, status, diffs, headers, left, right, same: !status && !headers.length && (json ? !diffs.length : was.body === now.body) };
}

// ---------- two columns ----------

export interface Line { n: number; text: string }
/** A row of the two columns: the same line on both sides, one only (del: the left's, add: the right's), a changed
 *  line (mod), or a run of same lines folded (skip: how many). */
export interface Row { kind: "same" | "del" | "add" | "mod" | "skip"; l?: Line; r?: Line; skip?: number }

const lines = (s: string) => { const l = s.split("\n"); if (l.length > 1 && l[l.length - 1] === "") l.pop(); return l; };

/** left and right line by line, side by side; same lines more than `context` away from a change folded. Gives up on
 *  a line diff after 2 s (each side shown whole, as changed). */
export function sideBySide(left: string, right: string, context = 3): Row[] {
  const parts = diffLines(left.endsWith("\n") ? left : left + "\n", right.endsWith("\n") ? right : right + "\n", { timeout: 2000 })
    ?? [{ value: left, removed: true, added: false, count: 0 }, { value: right, added: true, removed: false, count: 0 }];
  const rows: Row[] = [];
  let ln = 1, rn = 1;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.removed && parts[i + 1]?.added) {
      const a = lines(p.value), b = lines(parts[++i].value);
      for (let j = 0; j < Math.max(a.length, b.length); j++) {
        const l = j < a.length ? { n: ln++, text: a[j] } : undefined, r = j < b.length ? { n: rn++, text: b[j] } : undefined;
        rows.push({ kind: l && r ? "mod" : l ? "del" : "add", l, r });
      }
    } else if (p.removed) for (const t of lines(p.value)) rows.push({ kind: "del", l: { n: ln++, text: t } });
    else if (p.added) for (const t of lines(p.value)) rows.push({ kind: "add", r: { n: rn++, text: t } });
    else for (const t of lines(p.value)) rows.push({ kind: "same", l: { n: ln++, text: t }, r: { n: rn++, text: t } });
  }
  // Fold the long runs of same lines.
  const out: Row[] = [];
  for (let i = 0; i < rows.length;) {
    if (rows[i].kind !== "same") { out.push(rows[i++]); continue; }
    let j = i;
    while (j < rows.length && rows[j].kind === "same") j++;
    const head = i === 0 ? 0 : context, tail = j === rows.length ? 0 : context;
    if (j - i > head + tail + 1) {
      out.push(...rows.slice(i, i + head), { kind: "skip", skip: j - i - head - tail }, ...rows.slice(j - tail, j));
    } else out.push(...rows.slice(i, j));
    i = j;
  }
  return out;
}
