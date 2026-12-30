// Steps that read values without a script. Set variables (extract) keeps them as {{variables}}; Assert checks
// them, each check a test. Both read the step before (its status, headers, body), what came in, a text with
// {{variables}}, or JavaScript (run.ts runs that in the script worker; its values come in here). A value is
// found by a path: data.items[0].id, items[-1] (the last), items[*].id (each one's — a list), $.a['b c'].
import { bodyValue, fill, headerMap, type AssertCheck, type AssertOp, type ExtractRule, type ResExample, type Scope, type StepResult } from "./model";
import type { TestResult } from "./script";
import { describe, diffJson } from "./compare";

const PATH_TOK = /\[\s*(\*|-?\d+|"[^"]*"|'[^']*')\s*\]|([^.[\]]+)/g;

/** The value at a path (see above); undefined when it isn't there. */
export function pick(v: unknown, path = ""): unknown {
  const toks = [...path.trim().replace(/^\$/, "").matchAll(PATH_TOK)]
    .map((m) => (m[1] !== undefined ? { k: m[1].replace(/^(["'])([\s\S]*)\1$/, "$2"), star: m[1] === "*" } : { k: m[2].trim(), star: m[2].trim() === "*" }))
    .filter((t) => t.k !== "");
  const walk = (cur: unknown, i: number): unknown => {
    if (i >= toks.length) return cur;
    const { k, star } = toks[i];
    if (typeof cur === "string" && k === "length") return cur.length;
    if (cur == null || typeof cur !== "object") return undefined;
    if (star) return (Array.isArray(cur) ? cur : Object.values(cur)).map((x) => walk(x, i + 1));
    const key = Array.isArray(cur) && /^-\d+$/.test(k) ? String(cur.length + Number(k)) : k;
    return Object.hasOwn(cur, key) ? walk((cur as Record<string, unknown>)[key], i + 1) : undefined;
  };
  return walk(v, 0);
}

/** What a rule or a check reads: the step before (last) and what came in. */
export interface Source { last: StepResult; input: unknown }

function valueOf(from: ExtractRule["from"] | AssertCheck["target"], path: string | undefined, s: Source): unknown {
  switch (from) {
    case "status": return s.last.status;
    case "time": return s.last.timeMs;
    case "header": return s.last.headers?.[(path ?? "").trim().toLowerCase()];
    case "body": return pick(s.last.body !== undefined ? s.last.body : s.last.output, path);
    case "input": return pick(s.input, path);
  }
  return undefined;
}
const withInput = (sc: Scope, input: unknown): Scope => ({ ...sc, vars: { ...sc.vars, input } });

/** The JavaScript expressions of the rules (named ones) and checks (on ones), in order: run.ts runs them. */
export const jsRules = (rules: ExtractRule[]) => rules.filter((r) => r.name.trim() && r.from === "js").map((r) => r.path ?? "");
export const jsChecks = (checks: AssertCheck[]) => checks.filter((c) => !c.off && c.target === "js").map((c) => c.path ?? "");

/** "/x/i" as written, else the text as a regular expression. */
function toRegex(s: string): RegExp {
  const m = /^\/([\s\S]*)\/([dgimsuvy]*)$/.exec(s.trim());
  return m ? new RegExp(m[1], m[2].replace("g", "")) : new RegExp(s.trim());
}

/** Set variables: each named rule's value — js: the values of its JavaScript rules, in order. missing: the names
 *  that found nothing (not optional); bad: a regex that isn't one. */
export function extractAll(rules: ExtractRule[], s: Source, sc: Scope, js: unknown[]): { vals: { rule: ExtractRule; value: unknown }[]; missing: string[]; bad: string[] } {
  const vals: { rule: ExtractRule; value: unknown }[] = [], missing: string[] = [], bad: string[] = [];
  let j = 0;
  for (const r of rules) {
    const name = r.name.trim();
    if (!name) continue;
    let v: unknown;
    if (r.from === "js") v = js[j++];
    else if (r.from === "value") {
      const miss = new Set<string>();
      v = fill(r.path ?? "", withInput(sc, s.input), miss);
      if (miss.size) v = undefined;
    } else v = valueOf(r.from, r.path, s);
    if (v !== undefined && r.regex?.trim()) {
      try {
        const m = toRegex(r.regex).exec(typeof v === "string" ? v : JSON.stringify(v) ?? "");
        v = m ? m[1] ?? m[0] : undefined;
      } catch (e) { bad.push(`${name}: ${e instanceof Error ? e.message : String(e)}`); continue; }
    }
    if (v === undefined) { if (!r.optional) missing.push(name); continue; }
    vals.push({ rule: r, value: v });
  }
  return { vals, missing, bad };
}

/** Assert's operators, as the step's settings list them; noValue: nothing to compare with. */
export const ASSERT_OPS: { v: AssertOp; label: string; noValue?: boolean }[] = [
  { v: "eq", label: "=" }, { v: "ne", label: "≠" },
  { v: "gt", label: ">" }, { v: "gte", label: "≥" }, { v: "lt", label: "<" }, { v: "lte", label: "≤" },
  { v: "contains", label: "contains" }, { v: "notContains", label: "doesn't contain" },
  { v: "exists", label: "exists", noValue: true }, { v: "notExists", label: "doesn't exist", noValue: true },
  { v: "matches", label: "matches regex" }, { v: "type", label: "is of type" }, { v: "oneOf", label: "is one of" },
  { v: "length", label: "has length" }, { v: "schema", label: "matches JSON Schema" }, { v: "example", label: "matches example" },
];

/** An Assert check's example (findExample in compare.ts): it and the fields to leave out — else why there's none. */
export type ExampleFor = (c: AssertCheck, name: string) => { ex: ResExample; ignore: string[] } | string;

/** Assert: each check (the on ones) as a test — js: the values of its JavaScript checks, in order; exampleFor: the
 *  example a "matches example" check compares with. */
export function checkAll(checks: AssertCheck[], s: Source, sc: Scope, js: unknown[], exampleFor?: ExampleFor): TestResult[] {
  const out: TestResult[] = [];
  let j = 0;
  for (const c of checks) {
    if (c.off) continue;
    const actual = c.target === "js" ? js[j++] : valueOf(c.target, c.path, s);
    const raw = fill(c.value ?? "", withInput(sc, s.input));
    const op = ASSERT_OPS.find((o) => o.v === c.op);
    const name = `${what(c)} ${op?.label ?? c.op}${op?.noValue || c.op === "schema" ? "" : " " + clip(raw.trim(), 60)}`.trimEnd();
    let err: string;
    try {
      if (c.op !== "example") err = verdict(c.op, actual, asValue(raw), raw);
      else { const f = exampleFor?.(c, raw) ?? "no example to compare with"; err = typeof f === "string" ? f : exampleVerdict(c, actual, f.ex, f.ignore); }
    } catch (e) { err = e instanceof Error ? e.message : String(e); }
    out.push(err ? { name, ok: false, error: err } : { name, ok: true });
  }
  return out;
}

/** "matches example": the check's value against the same one in the example — its status, a header, or its body (at the
 *  path; input and JavaScript: the whole body) — by structure, the ignored fields left out. "" when it holds. */
function exampleVerdict(c: AssertCheck, actual: unknown, ex: ResExample, ignore: string[]): string {
  if (c.target === "time") return "a time can't match an example";
  const hs = headerMap(ex.headers);
  const want = c.target === "status" ? ex.status
    : c.target === "header" ? hs[(c.path ?? "").trim().toLowerCase()]
    : pick(ex.base64 ? undefined : bodyValue(ex.body, hs["content-type"]), c.target === "body" ? c.path : "");
  const d = diffJson(want, actual, ignore, 4);
  return d.length ? `differs from “${ex.name}”: ` + d.slice(0, 3).map(describe).join("; ") + (d.length > 3 ? " (and more)" : "") : "";
}

const what = (c: AssertCheck) => {
  const p = (c.path ?? "").trim();
  if (c.target === "status") return "status";
  if (c.target === "time") return "time (ms)";
  if (c.target === "header") return `header ${p}`;
  if (c.target === "js") return p || "(empty)";
  const q = p.replace(/^\$\.?/, "");
  return c.target + (q ? (q.startsWith("[") ? "" : ".") + q : "");
};
const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + "…" : s);
const show = (v: unknown) => clip(v === undefined ? "nothing" : JSON.stringify(v) ?? String(v), 80);
const kind = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
/** What's expected: JSON when it reads as JSON (200, true, "a", [1, 2], {…}), else the text. */
const asValue = (raw: string): unknown => { const t = raw.trim(); if (!t) return ""; try { return JSON.parse(t) as unknown; } catch { return raw; } };

function deepEq(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEq((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
/** Equal — or the same number or text (200 and "200"). */
const same = (a: unknown, b: unknown) => deepEq(a, b) || (a != null && b != null && typeof a !== "object" && typeof b !== "object" && String(a) === String(b));
function has(a: unknown, w: unknown): boolean {
  if (typeof a === "string") return a.includes(typeof w === "string" ? w : JSON.stringify(w));
  if (Array.isArray(a)) return a.some((x) => same(x, w));
  if (a && typeof a === "object") return typeof w === "string" ? Object.hasOwn(a, w) : !!w && typeof w === "object" && Object.entries(w).every(([k, x]) => deepEq((a as Record<string, unknown>)[k], x));
  return false;
}

/** "" when it holds, else why not. */
function verdict(op: AssertOp, a: unknown, w: unknown, raw: string): string {
  const got = `got ${show(a)}`;
  const cmp = (f: (x: number, y: number) => boolean) => {
    const x = num(a), y = num(w);
    return Number.isNaN(x) || Number.isNaN(y) ? `can't compare ${show(a)} with ${show(w)}` : f(x, y) ? "" : got;
  };
  switch (op) {
    case "eq": return same(a, w) ? "" : got;
    case "ne": return same(a, w) ? `it is ${show(a)}` : "";
    case "gt": return cmp((x, y) => x > y);
    case "gte": return cmp((x, y) => x >= y);
    case "lt": return cmp((x, y) => x < y);
    case "lte": return cmp((x, y) => x <= y);
    case "contains": return has(a, w) ? "" : got;
    case "notContains": return has(a, w) ? got : "";
    case "exists": return a === undefined || a === null ? "it isn't there" : "";
    case "notExists": return a === undefined || a === null ? "" : `it is ${show(a)}`;
    case "matches": return toRegex(raw).test(typeof a === "string" ? a : JSON.stringify(a) ?? "") ? "" : got;
    case "type": {
      const t = String(w).trim().toLowerCase();
      return (t === "integer" ? Number.isInteger(a) : kind(a) === t) ? "" : `it is ${a === undefined ? "not there" : kind(a)}`;
    }
    case "oneOf": return Array.isArray(w) ? (w.some((x) => same(a, x)) ? "" : got) : `the expected value isn't a list — e.g. ["a", "b"]`;
    case "length": {
      const n = typeof a === "string" || Array.isArray(a) ? a.length : a && typeof a === "object" ? Object.keys(a).length : undefined;
      return n === num(w) ? "" : `its length is ${n ?? "none"}`;
    }
    case "schema": {
      if (!w || typeof w !== "object" || Array.isArray(w)) return "the expected value isn't a JSON Schema (an object)";
      const e = schemaErrors(a, w as Schema);
      return e.length ? e.slice(0, 3).join("; ") + (e.length > 3 ? ` (+${e.length - 3} more)` : "") : "";
    }
  }
  return `unknown operator ${String(op)}`;
}

type Schema = Record<string, unknown>;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Where a value breaks a JSON Schema — the keywords used most: type, enum, const, required, properties,
 *  additionalProperties, items, min/maxItems, min/maxLength, pattern, minimum / maximum, allOf / anyOf / oneOf. */
export function schemaErrors(v: unknown, s: Schema, at = "$", out: string[] = []): string[] {
  if (out.length >= 20 || !s || typeof s !== "object") return out;
  const k = kind(v);
  if (s.type !== undefined) {
    const types = Array.isArray(s.type) ? s.type.map(String) : [String(s.type)];
    if (!types.some((t) => t === k || (t === "integer" && Number.isInteger(v)))) { out.push(`${at} is ${v === undefined ? "missing" : k}, not ${types.join(" or ")}`); return out; }
  }
  if (Array.isArray(s.enum) && !s.enum.some((x) => deepEq(x, v))) out.push(`${at} isn't one of ${show(s.enum)}`);
  if ("const" in s && !deepEq(s.const, v)) out.push(`${at} isn't ${show(s.const)}`);
  if (k === "object") {
    const o = v as Record<string, unknown>;
    const props = (s.properties && typeof s.properties === "object" ? s.properties : {}) as Record<string, Schema>;
    for (const r of list(s.required).map(String)) {
      if (!Object.hasOwn(o, r)) out.push(`${at}.${r} is missing`);
    }
    for (const [p, ps] of Object.entries(props)) {
      if (Object.hasOwn(o, p)) schemaErrors(o[p], ps, `${at}.${p}`, out);
    }
    const extra = Object.keys(o).filter((p) => !Object.hasOwn(props, p));
    if (s.additionalProperties === false) {
      for (const p of extra) out.push(`${at}.${p} isn't allowed`);
    } else if (s.additionalProperties && typeof s.additionalProperties === "object") {
      for (const p of extra) schemaErrors(o[p], s.additionalProperties as Schema, `${at}.${p}`, out);
    }
  }
  if (k === "array") {
    const a = v as unknown[];
    if (typeof s.minItems === "number" && a.length < s.minItems) out.push(`${at} has ${a.length} items, fewer than ${s.minItems}`);
    if (typeof s.maxItems === "number" && a.length > s.maxItems) out.push(`${at} has ${a.length} items, more than ${s.maxItems}`);
    if (s.items && typeof s.items === "object" && !Array.isArray(s.items)) a.forEach((x, i) => schemaErrors(x, s.items as Schema, `${at}[${i}]`, out));
  }
  if (k === "string") {
    const t = v as string;
    if (typeof s.minLength === "number" && t.length < s.minLength) out.push(`${at} is shorter than ${s.minLength}`);
    if (typeof s.maxLength === "number" && t.length > s.maxLength) out.push(`${at} is longer than ${s.maxLength}`);
    if (typeof s.pattern === "string" && !new RegExp(s.pattern).test(t)) out.push(`${at} doesn't match ${s.pattern}`);
  }
  if (k === "number") {
    const x = v as number;
    if (typeof s.minimum === "number" && x < s.minimum) out.push(`${at} is below ${s.minimum}`);
    if (typeof s.maximum === "number" && x > s.maximum) out.push(`${at} is above ${s.maximum}`);
    if (typeof s.exclusiveMinimum === "number" && x <= s.exclusiveMinimum) out.push(`${at} isn't above ${s.exclusiveMinimum}`);
    if (typeof s.exclusiveMaximum === "number" && x >= s.exclusiveMaximum) out.push(`${at} isn't below ${s.exclusiveMaximum}`);
  }
  for (const x of list(s.allOf)) schemaErrors(v, x as Schema, at, out);
  if (Array.isArray(s.anyOf) && !s.anyOf.some((x) => !schemaErrors(v, x as Schema, at).length)) out.push(`${at} matches none of anyOf`);
  if (Array.isArray(s.oneOf) && s.oneOf.filter((x) => !schemaErrors(v, x as Schema, at).length).length !== 1) out.push(`${at} doesn't match exactly one of oneOf`);
  return out;
}
