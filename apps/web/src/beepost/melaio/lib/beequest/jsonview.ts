// The response viewer's logic (US-P20.4.3): a JSONPath filter, the path of the field at a place in JSON text, JSON
// folded by level, the HTML preview's document. No React, no DOM — tested in Node (scripts/test-beepost-viewer.mjs).

/** A step of a path: an object's key or an array's index. */
export type PathKey = string | number;

type Sel =
  | { t: "name"; n: string }
  | { t: "wild" }
  | { t: "index"; i: number }
  | { t: "slice"; a?: number; b?: number; s: number }
  | { t: "union"; of: PathKey[] }
  | { t: "filter"; e: Expr };
/** One step of a JSONPath: a selector on the children (desc: on every descendant too — ..). */
interface Seg { desc: boolean; sel: Sel }
type Operand = { t: "path"; root: boolean; segs: Seg[] } | { t: "lit"; v: unknown };
type Expr = { t: "or"; a: Expr; b: Expr } | { t: "and"; a: Expr; b: Expr } | { t: "not"; a: Expr } | { t: "cmp"; op: string; a: Operand; b?: Operand };

class Parser {
  i = 0;
  readonly s: string;
  constructor(s: string) { this.s = s; }
  fail(what: string): never { throw new Error(`Expected ${what} at ${this.i + 1}`); }
  ws() { while (this.s[this.i] === " " || this.s[this.i] === "\t") this.i++; }
  eat(t: string) { if (!this.s.startsWith(t, this.i)) return false; this.i += t.length; return true; }
  name(): string {
    const m = /^[^.[\]\s()=!<>&|,'"~]+/.exec(this.s.slice(this.i, this.i + 512));
    if (!m) this.fail("a name");
    this.i += m[0].length;
    return m[0];
  }
  int(): number | undefined {
    const m = /^-?\d+/.exec(this.s.slice(this.i, this.i + 32));
    if (!m) return undefined;
    this.i += m[0].length;
    return Number(m[0]);
  }
  str(): string {
    const q = this.s[this.i++];
    let out = "";
    while (this.i < this.s.length) {
      const c = this.s[this.i++];
      if (c === q) return out;
      if (c !== "\\") { out += c; continue; }
      const e = this.s[this.i++];
      if (e === "u") { out += String.fromCharCode(parseInt(this.s.slice(this.i, this.i + 4), 16)); this.i += 4; }
      else out += e === "n" ? "\n" : e === "t" ? "\t" : e === "r" ? "\r" : e ?? "";
    }
    this.fail("a closing " + q);
  }
  /** Steps after a root ($ or @): .name .* ..name ..* [..] */
  segs(): Seg[] {
    const out: Seg[] = [];
    for (;;) {
      if (this.eat("..")) out.push({ desc: true, sel: this.s[this.i] === "[" ? this.bracket() : this.dotSel() });
      else if (this.eat(".")) out.push({ desc: false, sel: this.dotSel() });
      else if (this.s[this.i] === "[") out.push({ desc: false, sel: this.bracket() });
      else return out;
    }
  }
  dotSel(): Sel { return this.eat("*") ? { t: "wild" } : { t: "name", n: this.name() }; }
  bracket(): Sel {
    this.i++;
    this.ws();
    let sel: Sel;
    if (this.eat("*")) sel = { t: "wild" };
    else if (this.eat("?")) {
      this.ws();
      const paren = this.eat("(");
      const e = this.or();
      this.ws();
      if (paren && !this.eat(")")) this.fail('")"');
      sel = { t: "filter", e };
    } else {
      const items: PathKey[] = [];
      let slice: (number | undefined)[] | undefined;
      do {
        this.ws();
        const q = this.s[this.i];
        if (q === "'" || q === '"') items.push(this.str());
        else {
          const parts = [this.int()];
          while (this.ws(), this.eat(":")) { this.ws(); parts.push(this.int()); }
          if (parts.length > 1) slice = parts;
          else if (parts[0] === undefined) this.fail("an index, a 'name', * or ?()");
          else items.push(parts[0]);
        }
        this.ws();
      } while (this.eat(","));
      if (slice && items.length) this.fail("a slice on its own");
      sel = slice ? { t: "slice", a: slice[0], b: slice[1], s: slice[2] || 1 }
        : items.length === 1 ? (typeof items[0] === "number" ? { t: "index", i: items[0] } : { t: "name", n: items[0] })
        : { t: "union", of: items };
    }
    this.ws();
    if (!this.eat("]")) this.fail('"]"');
    return sel;
  }
  or(): Expr { let a = this.and(); while (this.ws(), this.eat("||")) a = { t: "or", a, b: this.and() }; return a; }
  and(): Expr { let a = this.unary(); while (this.ws(), this.eat("&&")) a = { t: "and", a, b: this.unary() }; return a; }
  unary(): Expr {
    this.ws();
    if (this.eat("!")) return { t: "not", a: this.unary() };
    if (this.eat("(")) { const e = this.or(); this.ws(); if (!this.eat(")")) this.fail('")"'); return e; }
    const a = this.operand();
    this.ws();
    const op = /^(==|!=|<=|>=|=~|<|>)/.exec(this.s.slice(this.i, this.i + 2))?.[0];
    if (!op) return { t: "cmp", op: "exists", a };
    this.i += op.length;
    this.ws();
    return { t: "cmp", op, a, b: this.operand() };
  }
  operand(): Operand {
    const c = this.s[this.i];
    if (c === "@" || c === "$") { this.i++; return { t: "path", root: c === "$", segs: this.segs() }; }
    if (c === "'" || c === '"') return { t: "lit", v: this.str() };
    if (c === "/") {
      const m = /^\/((?:\\.|[^/\\])*)\/([a-z]*)/.exec(this.s.slice(this.i));
      if (!m) this.fail("a /regex/");
      this.i += m[0].length;
      try { return { t: "lit", v: new RegExp(m[1], m[2]) }; } catch { this.fail("a valid /regex/"); }
    }
    const m = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(this.s.slice(this.i, this.i + 64));
    if (!m) this.fail("@.field, a number, a 'string', true, false or null");
    this.i += m[0].length;
    return { t: "lit", v: JSON.parse(m[0]) };
  }
}

/** A JSONPath ($.a[*].b, $..id, $.items[?(@.price < 10)].name, $['x-id'], [0,2], [1:-1]) as its steps; a bare
 *  a.b reads as $.a.b. Throws on a mistake, saying where. */
function parsePath(src: string): Seg[] {
  const p = new Parser(src.trim());
  let out: Seg[];
  if (p.eat("$")) out = p.segs();
  else if (p.s[0] === "." || p.s[0] === "[") out = p.segs();
  else if (!p.s) out = [];
  else out = [{ desc: false, sel: { t: "name", n: p.name() } }, ...p.segs()];
  p.ws();
  if (p.i < p.s.length) p.fail(`".", "[" or the end, not ${JSON.stringify(p.s[p.i])}`);
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object";
const has = Object.prototype.hasOwnProperty;

function select(v: unknown, sel: Sel, root: unknown, out: unknown[]) {
  switch (sel.t) {
    case "name":
      if (Array.isArray(v)) { if (/^\d+$/.test(sel.n) && +sel.n < v.length) out.push(v[+sel.n]); }
      else if (isObj(v) && has.call(v, sel.n)) out.push(v[sel.n]);
      return;
    case "wild":
      if (Array.isArray(v)) for (const x of v) out.push(x);
      else if (isObj(v)) for (const k in v) if (has.call(v, k)) out.push(v[k]);
      return;
    case "index": {
      if (!Array.isArray(v)) return;
      const i = sel.i < 0 ? v.length + sel.i : sel.i;
      if (i >= 0 && i < v.length) out.push(v[i]);
      return;
    }
    case "union":
      for (const k of sel.of) select(v, typeof k === "number" ? { t: "index", i: k } : { t: "name", n: k }, root, out);
      return;
    case "slice": {
      if (!Array.isArray(v)) return;
      const n = v.length, { a, b, s } = sel;
      if (s > 0) {
        const at = (x: number | undefined, d: number) => (x === undefined ? d : x < 0 ? Math.max(0, n + x) : Math.min(n, x));
        for (let i = at(a, 0), end = at(b, n); i < end; i += s) out.push(v[i]);
      } else {
        const start = a === undefined ? n - 1 : a < 0 ? n + a : Math.min(n - 1, a);
        const end = b === undefined ? -1 : b < 0 ? Math.max(-1, n + b) : b;
        for (let i = start; i > end; i += s) if (i >= 0) out.push(v[i]);
      }
      return;
    }
    case "filter": {
      const kids: unknown[] = [];
      select(v, { t: "wild" }, root, kids);
      for (const x of kids) if (test(sel.e, x, root)) out.push(x);
    }
  }
}

/** sel on v and on everything under it, in document order. */
function descend(v: unknown, sel: Sel, root: unknown, out: unknown[]) {
  const stack = [v];
  while (stack.length) {
    const x = stack.pop();
    select(x, sel, root, out);
    if (!isObj(x)) continue;
    const kids: unknown[] = [];
    select(x, { t: "wild" }, root, kids);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
}

function run(segs: Seg[], at: unknown, root: unknown): unknown[] {
  let cur = [at];
  for (const sg of segs) {
    const next: unknown[] = [];
    for (const v of cur) if (sg.desc) descend(v, sg.sel, root, next); else select(v, sg.sel, root, next);
    cur = next;
    if (!cur.length) break;
  }
  return cur;
}

const same = (a: unknown, b: unknown) => a === b || (isObj(a) && isObj(b) && JSON.stringify(a) === JSON.stringify(b));

function test(e: Expr, x: unknown, root: unknown): boolean {
  if (e.t === "or") return test(e.a, x, root) || test(e.b, x, root);
  if (e.t === "and") return test(e.a, x, root) && test(e.b, x, root);
  if (e.t === "not") return !test(e.a, x, root);
  const val = (o: Operand) => (o.t === "lit" ? [o.v] : run(o.segs, o.root ? root : x, root));
  const a = val(e.a);
  if (e.op === "exists") return a.length > 0;
  const l = a[0], r = val(e.b!)[0];
  switch (e.op) {
    case "==": return a.length > 0 && same(l, r);
    case "!=": return !(a.length > 0 && same(l, r));
    case "=~": return typeof l === "string" && r instanceof RegExp && r.test(l);
  }
  if (!((typeof l === "number" && typeof r === "number") || (typeof l === "string" && typeof r === "string"))) return false;
  return e.op === "<" ? l < r : e.op === "<=" ? l <= r : e.op === ">" ? l > r : l >= r;
}

const definite = (segs: Seg[]) => segs.every((s) => !s.desc && (s.sel.t === "name" || (s.sel.t === "index" && s.sel.i >= 0)));

export interface Filtered {
  /** what matched: the value itself when the path names one ($.data.items[0]), else the list of matches */
  value: unknown;
  count: number;
  /** the path names one place: its keys (so a field under it has a full path), else undefined */
  at?: PathKey[];
}

/** The JSONPath `expr` run on `root`. Throws on a mistake in it. */
export function jsonFilter(root: unknown, expr: string): Filtered {
  const segs = parsePath(expr);
  const found = run(segs, root, root);
  if (!definite(segs)) return { value: found, count: found.length };
  const at = segs.map((s) => (s.sel.t === "name" ? s.sel.n : (s.sel as { i: number }).i));
  return { value: found[0], count: found.length, at };
}

/** Is this a JSONPath that runs (for the history: only good ones are kept)? */
export function pathError(expr: string): string | undefined {
  try { parsePath(expr); return undefined; } catch (e) { return (e as Error).message; }
}

const ident = (k: string) => /^[A-Za-z_$][\w$]*$/.test(k);

/** A path as JSONPath: $.data.items[0]['x-id']. */
export const toJsonPath = (p: PathKey[]) => "$" + p.map((k) => (typeof k === "number" ? `[${k}]` : ident(k) ? "." + k : `['${k.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}']`)).join("");
/** A path as JavaScript after an expression: .data.items[0]["x-id"]. */
export const toJsPath = (p: PathKey[]) => p.map((k) => (typeof k === "number" ? `[${k}]` : ident(k) ? "." + k : `[${JSON.stringify(k)}]`)).join("");

const isSpace = (c: number) => c === 32 || c === 10 || c === 13 || c === 9;

/** The path of the value at offset `pos` of JSON text (pretty or not): on a key, its value's; on a bracket or between
 *  fields, the object's or list's. null when the text isn't JSON's shape. One pass up to pos: fine for 20 MB. */
export function pathAt(text: string, pos: number): PathKey[] | null {
  if (!/^\s*[[{]/.test(text.slice(0, 256))) return null;
  const st: { arr: boolean; key: PathKey | null; idx: number }[] = [];
  const cur = (depth = st.length) => {
    const p: PathKey[] = [];
    for (let d = 0; d < depth; d++) {
      const f = st[d];
      if (f.arr) p.push(f.idx);
      else if (f.key !== null) p.push(f.key);
      else break;
    }
    return p;
  };
  const n = text.length;
  for (let i = 0; i < n;) {
    const c = text.charCodeAt(i);
    if (isSpace(c) || c === 58 /* : */) { if (i === pos) return cur(); i++; continue; }
    const top = st[st.length - 1];
    if (c === 34 /* " */) {
      let j = i + 1;
      for (;;) {
        j = text.indexOf('"', j);
        if (j < 0) return null;
        let b = 0;
        while (text.charCodeAt(j - 1 - b) === 92) b++;
        if (b % 2 === 0) break;
        j++;
      }
      if (top && !top.arr && top.key === null) {
        const raw = text.slice(i + 1, j);
        try { top.key = raw.includes("\\") ? JSON.parse('"' + raw + '"') : raw; } catch { return null; }
      }
      if (pos >= i && pos <= j) return cur();
      i = j + 1;
      continue;
    }
    if (c === 123 || c === 91 /* { [ */) {
      if (i === pos) return cur();
      st.push({ arr: c === 91, key: null, idx: 0 });
      i++;
      continue;
    }
    if (c === 125 || c === 93 /* } ] */) {
      if (i === pos) return cur(st.length - 1);
      st.pop();
      i++;
      continue;
    }
    if (c === 44 /* , */) {
      if (i === pos) return cur();
      if (top) { if (top.arr) top.idx++; else top.key = null; }
      i++;
      continue;
    }
    let j = i + 1; // a number, true, false, null
    while (j < n) { const d = text.charCodeAt(j); if (isSpace(d) || d === 44 || d === 93 || d === 125 || d === 58) break; j++; }
    if (pos >= i && pos < j) return cur();
    i = j;
  }
  return pos >= n ? cur() : null;
}

/** The objects and lists `level` deep in JSON text (1: the top one's children) that take more than one line, as
 *  ranges to fold (inside their brackets). One pass; at most `max`. */
export function foldRanges(text: string, level: number, max = 50_000): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const open: number[] = [];
  let nl = -1;
  for (let i = 0, n = text.length; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) nl = i;
    else if (c === 34) {
      for (i++; i < n; i++) { const d = text.charCodeAt(i); if (d === 92) i++; else if (d === 34) break; }
    } else if (c === 123 || c === 91) open.push(i);
    else if (c === 125 || c === 93) {
      const at = open.pop();
      if (at !== undefined && open.length === level && nl > at) { out.push({ from: at + 1, to: i }); if (out.length >= max) break; }
    }
  }
  return out;
}

/** What a response body can be shown as, besides text, from its Content-Type (or its first bytes, when that says nothing). */
export type PreviewKind = "html" | "pdf" | "image";
export function previewKind(ct: string, body = "", base64 = false): PreviewKind | undefined {
  const t = ct.split(";")[0].trim().toLowerCase();
  if (t === "text/html" || t === "application/xhtml+xml") return "html";
  if (t === "application/pdf") return "pdf";
  if (t.startsWith("image/")) return "image";
  if (!t || t === "text/plain" || t === "application/octet-stream") {
    const head = base64 ? safeAtob(body.slice(0, 16)) : body.slice(0, 512);
    if (head.startsWith("%PDF-")) return "pdf";
    if (!base64 && /^\s*(<!doctype html|<html[\s>])/i.test(head)) return "html";
  }
  return undefined;
}
const safeAtob = (s: string) => { try { return atob(s); } catch { return ""; } };

/** A body's bytes: decoded when it came base64, else its text (a Blob writes it as UTF-8). */
export function bodyBytes(body: string, base64?: boolean): Uint8Array<ArrayBuffer> | string {
  if (!base64) return body;
  const bin = atob(body), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Nothing from elsewhere unless asked — and never a script (the iframe's sandbox has no allow-scripts as well).
const CSP_LOCAL = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:";
const CSP_WEB = "default-src 'none'; style-src 'unsafe-inline' http: https:; img-src data: http: https:; font-src data: http: https:; media-src data: http: https:";
const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The HTML to show in the preview's iframe: a Content-Security-Policy first (after a doctype, so standards mode
 *  stays), and with `external`, a <base> at the response's URL so its relative images and styles load. */
export function previewDoc(html: string, o: { external?: boolean; base?: string } = {}): string {
  const head = `<meta http-equiv="Content-Security-Policy" content="${o.external ? CSP_WEB : CSP_LOCAL}">`
    + (o.external && o.base && /^https?:\/\//i.test(o.base) ? `<base href="${attr(o.base)}">` : "");
  const m = /^\ufeff?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(html);
  return m ? m[0] + head + html.slice(m[0].length) : head + html;
}

// The filters used, newest first, for every response.
const HISTORY_KEY = "melaio:beepost-jsonpath";
const HISTORY_MAX = 20;
const store = (): Storage | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };
export function filterHistory(): string[] {
  try { const v = JSON.parse(store()?.getItem(HISTORY_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}
/** Keeps `expr` at the top of the history (once); returns the history. */
export function keepFilter(expr: string): string[] {
  const e = expr.trim();
  const list = e ? [e, ...filterHistory().filter((x) => x !== e)].slice(0, HISTORY_MAX) : filterHistory();
  try { store()?.setItem(HISTORY_KEY, JSON.stringify(list)); } catch { /* full or off: the history is a nicety */ }
  return list;
}
