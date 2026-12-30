// Data-driven runs: a CSV or JSON data set (or an environment's profiles), a request or flow run once per row —
// its columns are {{variables}} for that run (over the environment's, as a profile's are), {{$iteration}} its
// number (from 1), {{$row.<column>}} the row.
import type { EnvProfile, KV } from "./model";
import type { StepRun, StepState } from "./run";

export type Row = Record<string, string>;
export interface DataSet {
  format: "csv" | "json" | "profiles";
  columns: string[];
  rows: Row[];
  /** columns whose values are secrets (masked on screen and in the history) */
  secret?: string[];
  /** each row's profile name (profiles), or what its profile column names */
  names?: string[];
  /** a profile column: each row's profile (its id; unset: none named or no such one — the run's then) */
  profiles?: (string | undefined)[];
}

export type RowState = StepState | "queued";
/** How one row's run went. */
export interface RowRun {
  i: number; label: string; state: RowState; ms?: number; /** the profile its profile column picked */ profile?: string; status?: number; error?: string; tests?: { ok: number; all: number };
  /** a flow's row: its steps (shown on the canvas when the row is picked) */
  steps?: Record<string, StepRun>;
  /** a request's row: its result (shown as the response when picked) */
  run?: StepRun;
}
/** A request's or flow's last run with data: a line per row. */
export interface DataRun {
  mode: "sequence" | "parallel"; at: number; rows: RowRun[];
  /** what ran and how — Run flow runs them again */
  data?: DataSet; opts?: DataOpts;
}
export interface DataOpts {
  parallel: boolean;
  /** parallel: how many rows run at once */
  concurrency: number;
  /** a row that fails: the rows not started yet aren't run */
  stopOnFail: boolean;
  /** the column rows are called by (results, profiles) */
  nameCol?: string;
  /** the environment the rows run in (unset: the one in use; "": none) */
  envId?: string;
  /** its profile each row starts from (unset: the flow's, else the one in use; "": none) */
  profile?: string;
}

// A variable bee.env.set() adds with a name like these starts as a secret (hidden, masked in the history); so is a
// data column of such a name.
export const SECRETISH = /token|secret|passw|api[-_]?key|session|cookie|otp/i;

/** An environment's or profile's variables that are on into env, the secret ones' values into secrets. */
export const putVars = (l: KV[], env: Record<string, string>, secrets: string[]) => {
  for (const v of l) if (!v.off && v.key?.trim()) { env[v.key.trim()] = v.value ?? ""; if (v.secret && v.value) secrets.push(v.value); } // an imported variable may have no value
};

const cell = (v: unknown) => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));

/** CSV (a header row, then a row per run) or JSON (an array of objects, or one object) — as said, else by how it looks. Throws with why not. */
export function parseData(text: string, as?: "csv" | "json"): DataSet {
  const t = text.replace(/^\uFEFF/, "").trim();
  if (!t) throw new Error("paste CSV or JSON, or choose a file");
  if (as === "json" || (!as && /^[[{]/.test(t))) {
    let j: unknown;
    try { j = JSON.parse(t); } catch (e) { throw new Error("not valid JSON: " + (e instanceof Error ? e.message : String(e))); }
    const list: unknown[] = Array.isArray(j) ? j : [j];
    const columns: string[] = [];
    const rows = list.map((o, i) => {
      if (o === null || typeof o !== "object" || Array.isArray(o)) throw new Error(`item ${i + 1} isn't an object — give an array of objects ([{"email": "…"}])`);
      const r: Row = {};
      for (const [k, v] of Object.entries(o)) { if (!columns.includes(k)) columns.push(k); r[k] = cell(v); }
      return r;
    });
    return { format: "json", columns, rows };
  }
  const lines = csvRows(t);
  const head = (lines.shift() ?? []).map((h) => h.trim());
  if (!head.some(Boolean)) throw new Error("the first CSV line should name the columns");
  const rows = lines.filter((l) => l.some((c) => c.trim())).map((l) => {
    const r: Row = {};
    head.forEach((h, i) => { if (h) r[h] = l[i] ?? ""; });
    return r;
  });
  return { format: "csv", columns: head.filter(Boolean), rows };
}

/** CSV's cells: "quoted" ones may hold the separator, "" and line breaks; the separator is the header's most used of , ; tab. */
export function csvRows(t: string): string[][] {
  const first = t.split(/\r?\n/, 1)[0];
  const sep = [",", ";", "\t"].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const out: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c !== '"') cur += c;
      else if (t[i + 1] === '"') { cur += '"'; i++; }
      else q = false;
    } else if (c === '"' && !cur) q = true;
    else if (c === sep) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(cur); out.push(row); row = []; cur = "";
    } else cur += c;
  }
  row.push(cur); out.push(row);
  return out;
}

/** An environment's profiles as a data set: a row each, its variables the columns. */
export function fromProfiles(ps: EnvProfile[]): DataSet {
  const columns: string[] = [], secret: string[] = [];
  const rows = ps.map((p) => {
    const r: Row = {};
    for (const v of p.vars) {
      const k = v.key.trim();
      if (v.off || !k) continue;
      if (!columns.includes(k)) columns.push(k);
      if (v.secret && !secret.includes(k)) secret.push(k);
      r[k] = v.value ?? "";
    }
    return r;
  });
  return { format: "profiles", columns, rows, secret, names: ps.map((p) => p.name) };
}

/** The rows picked (unset: all), the columns kept (not in skip), each renamed to the variable it fills (to; unset = its name).
 *  secret: columns whose values are secrets, whatever they're called now. */
export function mapData(d: DataSet, o: { rows?: number[]; skip?: string[]; to?: Record<string, string>; secret?: string[] }): DataSet {
  const keep = d.columns.filter((c) => !o.skip?.includes(c));
  const name = (c: string) => o.to?.[c]?.trim() || c;
  const idx = o.rows ?? d.rows.map((_, i) => i);
  return {
    ...d,
    columns: [...new Set(keep.map(name))],
    rows: idx.map((i) => Object.fromEntries(keep.map((c) => [name(c), d.rows[i]?.[c] ?? ""]))),
    secret: keep.filter((c) => o.secret?.includes(c) || d.secret?.includes(c)).map(name),
    names: d.names && idx.map((i) => d.names![i]),
  };
}

/** What row i is called: its name column's value, else its profile's name, else "Row n". */
export const rowLabel = (d: DataSet, i: number, col?: string) => (col && d.rows[i]?.[col]?.trim()) || d.names?.[i] || `Row ${i + 1}`;

/** A column that picks each row's profile (by its name, else its id) — not a {{variable}}. */
export const isProfileCol = (c: string) => /^\$?profile$/i.test(c.trim());
/** The profile a row's cell names: by its name (any case), else its id. */
export const findProfile = (ps: EnvProfile[], v: string) => {
  const t = v.trim().toLowerCase();
  return t ? ps.find((p) => p.name.trim().toLowerCase() === t) ?? ps.find((p) => p.id === v.trim()) : undefined;
};

/** The profile column (when there are profiles to pick from) taken out of the variables: each row's profile, its value the row's name. */
export function pickProfiles(d: DataSet, ps: EnvProfile[]): DataSet {
  const col = d.format === "profiles" || !ps.length ? undefined : d.columns.find(isProfileCol);
  if (!col) return d;
  return {
    ...d,
    columns: d.columns.filter((c) => c !== col),
    rows: d.rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== col))),
    secret: d.secret?.filter((c) => c !== col),
    names: d.rows.map((r) => r[col]?.trim() ?? ""),
    profiles: d.rows.map((r) => findProfile(ps, r[col] ?? "")?.id),
  };
}

/** The column that names rows, if one looks like it: name, profile…, else user, email, login. */
export const nameColumn = (cols: string[]) => cols.find((c) => /^(name|profile|label|title)$/i.test(c)) ?? cols.find((c) => /^(user(name)?|e-?mail|login)$/i.test(c));

const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** Rows as CSV text, a header first. */
export const toCsv = (cols: string[], rows: string[][]) => [cols, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
