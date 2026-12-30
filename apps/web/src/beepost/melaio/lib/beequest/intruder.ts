// Intruder (US-P35.2.1): mark payload positions in a raw request and fuzz them with the
// four Burp attack modes. Pure logic — the UI (Intruder.tsx) marks positions, builds the
// payload sets and drives the run; each request goes through the same api.beeSend the
// Runner uses (NFR-P35.6), so Target scope and Match & Replace apply and the results stay
// out of History (noHistory, NFR-P35.5). No backend: orchestration is frontend-driven.
import type { BeeHeader, BeeResponse, BeeRunItem, BeeRunRecord, BeeRunState, BeeRunStep, BeeSendReq } from "../types";
import { csvRows } from "./data";
import { encode } from "./crypto";
import { newReq, type ReqData } from "./model";

// ——— Payload positions ———
// A position is a span wrapped in § markers, like Burp: `id=§1§`. The text inside is the
// base value, kept for the positions a request leaves alone (Sniper) and to restore after a
// Clear. The marked template is the saved artifact (IntruderConfig.template).
export const MARK = "§";
const pos = () => /§([^§]*)§/g;

/** The base value inside each §…§ position, in order. */
export function markValues(tpl: string): string[] {
  const out: string[] = [];
  for (const m of tpl.matchAll(pos())) out.push(m[1]);
  return out;
}
/** How many positions are marked. */
export const markCount = (tpl: string): number => markValues(tpl).length;
/** Drop every marker, leaving the base values in place (Burp's "Clear §"). */
export const clearMarks = (tpl: string): string => tpl.replaceAll(MARK, "");
/** Wrap [start,end) in a new position; the end marker goes in first so start stays valid. */
export function wrapMark(tpl: string, start: number, end: number): string {
  if (end < start) [start, end] = [end, start];
  return tpl.slice(0, start) + MARK + tpl.slice(start, end) + MARK + tpl.slice(end);
}
/** Auto-mark the obvious spots (Burp's "Auto §"): each query value in the request line and
 *  each name=value in a urlencoded body. Lets a position set be rebuilt after Clear. */
export function autoMark(tpl: string): string {
  const clean = clearMarks(tpl);
  const sep = clean.indexOf("\n\n");
  const head = sep < 0 ? clean : clean.slice(0, sep);
  const body = sep < 0 ? "" : clean.slice(sep); // keeps the leading \n\n
  const q = head.replace(/([?&][^=&\s]+=)([^&\s]*)/g, (_m, k, v) => `${k}${MARK}${v}${MARK}`);
  const b = body.replace(/(^|&)([^=&\n]+=)([^&\n]*)/g, (_m, pre, k, v) => `${pre}${k}${MARK}${v}${MARK}`);
  return q + b;
}
/** Substitute the k-th position with values[k] (keeps the base value when none is given). */
export function fillMarks(tpl: string, values: readonly string[]): string {
  let k = 0;
  return tpl.replace(pos(), (_m, base) => { const v = values[k++]; return v ?? base; });
}

// ——— Payload sets ———
export type Enc = "" | "url" | "base64";
export interface PayloadSpec {
  kind: "list" | "numbers";
  /** list: newline-separated items — a pasted list, or a .txt / .csv file's text */
  text?: string;
  /** parse `text` as CSV/TSV and take the first column (a .csv file of payloads) */
  csv?: boolean;
  /** numbers: from…to stepping by step (default 1), zero-padded to `pad` digits */
  from?: number; to?: number; step?: number; pad?: number;
  /** processing, in order: wrap with prefix/suffix, then URL/Base64 encode, then drop duplicates */
  prefix?: string; suffix?: string; enc?: Enc; dedupe?: boolean;
}

const MAX_PAYLOADS = 100000; // a runaway range/product can't build an unbounded list

function seq(s: PayloadSpec): string[] {
  const from = s.from ?? 0, to = s.to ?? 0;
  let step = s.step ?? 1; if (step === 0) step = 1;
  const fmt = (v: number) => {
    const neg = v < 0, d = String(Math.abs(v));
    return (neg ? "-" : "") + (s.pad && s.pad > 0 ? d.padStart(s.pad, "0") : d);
  };
  const out: string[] = [];
  if (step > 0) for (let v = from; v <= to && out.length < MAX_PAYLOADS; v += step) out.push(fmt(v));
  else for (let v = from; v >= to && out.length < MAX_PAYLOADS; v += step) out.push(fmt(v));
  return out;
}

/** A set's raw items before processing. */
export function basePayloads(s: PayloadSpec): string[] {
  if (s.kind === "numbers") return seq(s);
  const t = s.text ?? "";
  if (s.csv) {
    const rows = csvRows(t);
    if (rows.length && rows[rows.length - 1].every((c) => c === "")) rows.pop(); // a trailing newline isn't a row
    return rows.map((r) => r[0] ?? "");
  }
  const lines = t.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop(); // a trailing newline isn't an item
  return lines;
}

const b64 = (x: string) => encode(new TextEncoder().encode(x), "base64");

/** A payload set fully expanded and processed. */
export function expand(s: PayloadSpec): string[] {
  let xs = basePayloads(s);
  if (s.prefix || s.suffix) xs = xs.map((x) => (s.prefix ?? "") + x + (s.suffix ?? ""));
  if (s.enc === "url") xs = xs.map((x) => encodeURIComponent(x));
  else if (s.enc === "base64") xs = xs.map(b64);
  if (s.dedupe) { const seen = new Set<string>(); xs = xs.filter((x) => (seen.has(x) ? false : (seen.add(x), true))); }
  return xs;
}

// ——— Attack modes ———
export type Mode = "sniper" | "ram" | "pitchfork" | "cluster";

export interface Combo {
  /** what goes into each marked position, in order */
  values: string[];
  /** the payload(s) used, for the results table's "Payload" column (US-P35.2.2) */
  payload: string;
}

/** The request tuples for a mode. `base` is each position's original value (Sniper leaves the
 *  positions it isn't attacking at their base). `sets` is one expanded set per position for
 *  Pitchfork/Cluster; Sniper and Battering ram use sets[0]. */
export function combos(mode: Mode, nPos: number, sets: string[][], base: string[]): Combo[] {
  if (nPos <= 0) return [];
  const out: Combo[] = [];
  if (mode === "sniper") {
    const set = sets[0] ?? [];
    for (let k = 0; k < nPos; k++) for (const p of set) {
      const values = Array.from({ length: nPos }, (_, j) => base[j] ?? "");
      values[k] = p;
      out.push({ values, payload: p });
    }
    return out;
  }
  if (mode === "ram") {
    for (const p of sets[0] ?? []) out.push({ values: Array(nPos).fill(p), payload: p });
    return out;
  }
  if (mode === "pitchfork") {
    let rows = Infinity;
    for (let k = 0; k < nPos; k++) rows = Math.min(rows, (sets[k] ?? []).length);
    if (!isFinite(rows)) rows = 0;
    for (let i = 0; i < rows; i++) {
      const values = Array.from({ length: nPos }, (_, k) => sets[k][i]);
      out.push({ values, payload: values.join(" / ") });
    }
    return out;
  }
  // cluster bomb: every combination of the sets (an odometer over the positions)
  const lens = Array.from({ length: nPos }, (_, k) => (sets[k] ?? []).length);
  if (lens.some((n) => n === 0)) return [];
  const idx = Array(nPos).fill(0);
  for (;;) {
    const values = idx.map((i, k) => sets[k][i]);
    out.push({ values, payload: values.join(" / ") });
    let k = nPos - 1;
    for (; k >= 0; k--) { if (++idx[k] < lens[k]) break; idx[k] = 0; }
    if (k < 0 || out.length >= MAX_PAYLOADS) break;
  }
  return out;
}

/** How many requests a run will send, without building them (NFR-P35.4 guard). */
export function total(mode: Mode, nPos: number, sets: string[][]): number {
  if (nPos <= 0) return 0;
  if (mode === "sniper") return nPos * (sets[0]?.length ?? 0);
  if (mode === "ram") return sets[0]?.length ?? 0;
  if (mode === "pitchfork") {
    let m = Infinity;
    for (let k = 0; k < nPos; k++) m = Math.min(m, (sets[k] ?? []).length);
    return isFinite(m) ? m : 0;
  }
  let p = 1;
  for (let k = 0; k < nPos; k++) p *= (sets[k] ?? []).length;
  return p;
}

// ——— Raw request ———
export interface RawReq { method: string; url: string; headers: BeeHeader[]; body: string }

/** Build the raw request a run marks up, from what the core would send (via toSend). */
export function rawFromSend(req: BeeSendReq): string {
  const head = `${req.method} ${req.url} HTTP/1.1`;
  const lines = (req.headers ?? []).map((h) => `${h.name}: ${h.value}`);
  const body = req.body ?? "";
  return [head, ...lines].join("\n") + (body ? "\n\n" + body : "\n");
}

/** Parse a raw request (what rawFromSend builds, edited and payload-filled) back into the
 *  pieces a send needs. Lenient: the trailing HTTP/x on the request line is optional. */
export function parseRaw(raw: string): RawReq {
  const s = raw.replace(/\r\n/g, "\n");
  const sep = s.indexOf("\n\n");
  const head = sep < 0 ? s.replace(/\n+$/, "") : s.slice(0, sep);
  const body = sep < 0 ? "" : s.slice(sep + 2);
  const lines = head.split("\n");
  const first = (lines.shift() ?? "").trim();
  const sp = first.indexOf(" ");
  const method = sp < 0 ? first : first.slice(0, sp);
  let url = sp < 0 ? "" : first.slice(sp + 1).trim();
  url = url.replace(/\s+HTTP\/[\d.]+$/i, "");
  const headers: BeeHeader[] = [];
  for (const l of lines) {
    if (!l.trim()) continue;
    const i = l.indexOf(":");
    if (i < 0) continue;
    headers.push({ name: l.slice(0, i).trim(), value: l.slice(i + 1).trim() });
  }
  return { method, url, headers, body };
}

// ——— Config (AC5): saved with the request, reopened as it was ———
export const MAX_PARALLEL = 100;
export const DEFAULT_PARALLEL = 10;

export interface IntruderConfig {
  /** the raw request with §…§ positions (the attack's scope: which parts are fuzzed) */
  template: string;
  mode: Mode;
  /** one set per position (Pitchfork/Cluster); Sniper and Battering ram use sets[0] */
  sets: PayloadSpec[];
  /** how many requests run at once (AC4), 1…MAX_PARALLEL */
  parallel: number;
  /** a transport error stops the whole run only when this is on (AC4) */
  stopOnError: boolean;
  /** send even when the request is out of Target scope (the "Send anyway" the run offers) */
  sendAnyway?: boolean;
}

export function newConfig(template: string): IntruderConfig {
  return { template, mode: "sniper", sets: [{ kind: "list", text: "" }], parallel: DEFAULT_PARALLEL, stopOnError: false };
}

// ——— Run engine (AC4) ———
export interface IntruderJob { i: number; payload: string; req: BeeSendReq }

export interface RunResult {
  i: number; payload: string;
  status?: number; length?: number; ms?: number; error?: string;
  req: BeeSendReq; res?: BeeResponse;
}

export interface RunHooks {
  send(req: BeeSendReq, signal?: AbortSignal): Promise<BeeResponse>;
  onResult?(r: RunResult): void;
  /** Stop */ signal?: AbortSignal;
  /** Pause — resolves on Resume */ hold?(): Promise<void>;
}

/** The concrete requests a config will send, in order (also the preview and count). Each reuses
 *  BeeSend with noHistory (NFR-P35.5) and the project's repoId so Target scope + rules apply. */
export function buildJobs(cfg: IntruderConfig, ctx: { repoId?: string } = {}): IntruderJob[] {
  const base = markValues(cfg.template);
  const nPos = base.length;
  const perPos = cfg.mode === "sniper" || cfg.mode === "ram"
    ? [expand(cfg.sets[0] ?? { kind: "list" })]
    : Array.from({ length: nPos }, (_, k) => expand(cfg.sets[k] ?? { kind: "list" }));
  return combos(cfg.mode, nPos, perPos, base).map((c, i) => {
    const parsed = parseRaw(fillMarks(cfg.template, c.values));
    const req: BeeSendReq = {
      method: parsed.method,
      url: parsed.url,
      headers: parsed.headers,
      ...(parsed.body ? { body: parsed.body } : {}),
      noHistory: true,
      repoId: ctx.repoId,
      sendAnyway: cfg.sendAnyway,
      name: "Intruder",
    };
    return { i, payload: c.payload, req };
  });
}

function clampPar(n: number): number { return Math.max(1, Math.min(MAX_PARALLEL, Math.floor(n) || 1)); }

/** Run the jobs with a pool of cfg.parallel workers (the runLoop pattern), honouring Pause
 *  (hold), Stop (signal) and Stop-on-error. Results come back in job order; a transport error
 *  is kept on the row but only ends the run when stopOnError is on. Stopped jobs are absent. */
export async function runIntruder(jobs: IntruderJob[], cfg: IntruderConfig, hooks: RunHooks): Promise<RunResult[]> {
  const results: (RunResult | undefined)[] = new Array(jobs.length);
  let next = 0, halt = false;
  const par = Math.min(clampPar(cfg.parallel), jobs.length || 1);
  const worker = async () => {
    for (;;) {
      if (halt || hooks.signal?.aborted) return;
      await hooks.hold?.();
      if (halt || hooks.signal?.aborted) return;
      const i = next++;
      if (i >= jobs.length) return;
      const job = jobs[i];
      let r: RunResult;
      try {
        const res = await hooks.send(job.req, hooks.signal);
        r = { i, payload: job.payload, status: res.status, length: res.size, ms: res.timeMs, error: res.error, req: job.req, res };
      } catch (e) {
        r = { i, payload: job.payload, error: e instanceof Error ? e.message : String(e), req: job.req };
      }
      results[i] = r;
      hooks.onResult?.(r);
      if (cfg.stopOnError && r.error) halt = true;
    }
  };
  await Promise.all(Array.from({ length: par }, () => worker()));
  return results.filter((r): r is RunResult => !!r);
}

// ——— Results table (US-P35.2.2) ———
// The rows a run leaves, as the table reads them: what a column shows, the filters and the sort the
// person picked, the grep, the open row, and the files a run is handed over as. Pure logic — the UI
// only draws what these return.

export type SortKey = "i" | "payload" | "status" | "length" | "ms" | "error" | "grep";
export interface Sort { key: SortKey; desc: boolean }
export type Filters = Partial<Record<SortKey, string>>;
export type GrepMode = "off" | "match" | "extract";
export interface GrepHit { hit: boolean; text: string; error?: string }
/** A pattern compiled once for every row of a table; error: why it doesn't compile. */
export interface Grep { of(res?: BeeResponse): GrepHit; error?: string }
/** A row as the table shows it: its result, whether a grep matched it, and what the grep found. */
export interface Row { r: RunResult; hit: boolean; grep: string }

const NUMERIC: readonly SortKey[] = ["i", "status", "length", "ms"];
const CMP = /^(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)$/;

/** What a column shows for a row (# is 1-based, as the person counts). */
export function cell(r: RunResult, k: SortKey, grep = ""): string {
  switch (k) {
    case "i": return String(r.i + 1);
    case "payload": return r.payload;
    case "status": return r.status == null ? "" : String(r.status);
    case "length": return r.length == null ? "" : String(r.length);
    case "ms": return r.ms == null ? "" : String(r.ms);
    case "error": return r.error ?? "";
    case "grep": return grep;
  }
}

/** A column's filter: "" keeps every row; `>=400`, `=200`, `<50` compare the number; a plain number is
 *  exact on a number column; anything else is a part of the text, case ignored. */
function keeps(v: string, q: string, numeric: boolean): boolean {
  const f = q.trim();
  if (!f) return true;
  const m = CMP.exec(f);
  if (m) {
    const x = Number(v), n = Number(m[2]);
    if (v.trim() === "" || Number.isNaN(x)) return false;
    switch (m[1]) {
      case ">": return x > n;
      case ">=": return x >= n;
      case "<": return x < n;
      case "<=": return x <= n;
      default: return x === n;
    }
  }
  if (numeric && /^-?\d+(?:\.\d+)?$/.test(f)) return v === f;
  return v.toLowerCase().includes(f.toLowerCase());
}

/** Compile a grep: match — the whole match; extract — the first group (the whole match when the
 *  pattern has none). Where it doesn't compile, every row says so instead of throwing. */
export function grepFor(pattern: string, mode: GrepMode): Grep {
  if (mode === "off" || !pattern) return { of: () => ({ hit: false, text: "" }) };
  let re: RegExp;
  try { re = new RegExp(pattern); } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { of: () => ({ hit: false, text: "", error }), error };
  }
  return {
    of: (res) => {
      const m = re.exec(res?.body ?? "");
      return m ? { hit: true, text: mode === "extract" ? (m[1] ?? m[0]) : m[0] } : { hit: false, text: "" };
    },
  };
}

/** One row's grep, for a single check (the table compiles once with grepFor). */
export const grepResponse = (res: BeeResponse | undefined, pattern: string, mode: GrepMode): GrepHit =>
  grepFor(pattern, mode).of(res);

/** The table's rows: every result that ran, kept when each filter holds, in the sort picked (job order
 *  when none). `grep` fills the grep column and marks the rows that match. */
export function tableRows(
  results: readonly (RunResult | undefined)[],
  o: { filters?: Filters; sort?: Sort; grep?: (r: RunResult) => GrepHit } = {},
): Row[] {
  const rows: Row[] = [];
  for (const r of results) {
    if (!r) continue;
    const g = o.grep?.(r);
    const row: Row = { r, hit: !!g?.hit, grep: g?.text ?? "" };
    let keep = true;
    for (const [k, f] of Object.entries(o.filters ?? {})) {
      if (!f?.trim()) continue;
      if (!keeps(cell(r, k as SortKey, row.grep), f, NUMERIC.includes(k as SortKey))) { keep = false; break; }
    }
    if (keep) rows.push(row);
  }
  const s = o.sort;
  if (!s) return rows;
  const num = NUMERIC.includes(s.key);
  const v = (row: Row) => {
    const t = cell(row.r, s.key, row.grep);
    if (!num) return t;
    const n = Number(t);
    return t.trim() === "" || Number.isNaN(n) ? Infinity : n;
  };
  return rows.sort((a, b) => {
    const av = v(a), bv = v(b);
    const c = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
    return (c || a.r.i - b.r.i) * (s.desc ? -1 : 1);
  });
}

/** The row whole: the request as it went, and the answer it got (no answer: why). */
export function rawResult(r: RunResult): string {
  const req = rawFromSend(r.req);
  const res = r.res;
  if (!res) return `${req}\n\n---\n\n${r.error ? `no answer — ${r.error}` : "no answer yet"}`;
  const head = `${res.proto ?? "HTTP/1.1"} ${res.status}${res.statusText ? " " + res.statusText : ""}`;
  const lines = (res.headers ?? []).map((h) => `${h.name}: ${h.value}`);
  return `${req}\n\n---\n\n${[head, ...lines].join("\n")}${res.body ? "\n\n" + res.body : ""}`;
}

/** The row's request as a Request tab holds it (US-P35.1.3): method, URL, headers and the body. */
export function reqDataOf(r: BeeSendReq): ReqData {
  const json = (r.headers ?? []).some((h) => h.name.toLowerCase() === "content-type" && h.value.includes("json"));
  return newReq({
    method: r.method,
    url: r.url,
    headers: (r.headers ?? []).map((h) => ({ key: h.name, value: h.value })),
    ...(r.body ? { body: { mode: json ? "json" as const : "text" as const, text: r.body, form: [] } } : {}),
  });
}

/** A finished run as the core keeps runs (US-P20.4.1): one item and step per row, the request and the
 *  response with it, so the results are here after the app closes and opens again (AC4). root: the
 *  request the attack belongs to. */
export function runRecordOf(
  root: string,
  rows: readonly RunResult[],
  o: { name?: string; ms?: number; stopped?: boolean } = {},
): Omit<BeeRunRecord, "id" | "at"> {
  const items: BeeRunItem[] = rows.map((r) => {
    const state = (r.error ? "failed" : "ok") as BeeRunState;
    const id = `row-${r.i + 1}`;
    const step: BeeRunStep = { id, name: r.payload, state, ms: r.ms, error: r.error, req: r.req, ...(r.res ? { res: r.res } : {}) };
    return { itemId: id, name: r.payload, kind: "request", iteration: r.i, state, ms: r.ms, error: r.error, steps: [step] };
  });
  return {
    root,
    name: o.name ?? "Intruder",
    state: items.some((x) => x.state === "failed") ? "failed" : o.stopped ? "skipped" : "ok",
    ms: o.ms ?? 0,
    items,
  };
}

/** A kept run back as the table's rows (AC4). */
export function rowsOfRun(rec: BeeRunRecord): RunResult[] {
  return rec.items.map((it) => {
    const s = it.steps?.[0];
    const res = s?.res;
    const req: BeeSendReq = s?.req ?? { method: "GET", url: "", headers: [] };
    return { i: it.iteration, payload: it.name, status: res?.status, length: res?.size, ms: it.ms ?? s?.ms, error: it.error ?? s?.error, req, res };
  });
}

/** The rows on screen as CSV: the table's columns, a line per row, a Grep column when one shows (AC4). */
export function csvOf(rows: readonly Row[], withGrep = false): string {
  const cols: { k: SortKey; label: string }[] = [
    { k: "i", label: "#" }, { k: "payload", label: "Payload" }, { k: "status", label: "Status" },
    { k: "length", label: "Length" }, { k: "ms", label: "Time (ms)" }, { k: "error", label: "Error" },
    ...(withGrep ? [{ k: "grep" as SortKey, label: "Grep" }] : []),
  ];
  const q = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const lines = [cols.map((c) => q(c.label)).join(",")];
  for (const row of rows) lines.push(cols.map((c) => q(cell(row.r, c.k, row.grep))).join(","));
  return lines.join("\r\n") + "\r\n";
}

/** The rows on screen as JSON: request and response included, what the CSV can't hold (AC4). */
export function jsonOf(rows: readonly RunResult[]): string {
  return JSON.stringify(rows.map((r) => ({
    i: r.i + 1, payload: r.payload, status: r.status ?? null, length: r.length ?? null,
    ms: r.ms ?? null, error: r.error ?? null, request: r.req, response: r.res ?? null,
  })), null, 2);
}
