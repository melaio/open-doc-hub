// The Save step: a record per run made from its schema ({{profile}}, {{data}}…), and its file — CSV, JSON or Excel
// (.xlsx) — written once, when the whole run ends (flushSaves; a run with data: after its last row, every row's in one
// file). A new file each run, or added to what's there without doubling a line.
import { api } from "../ipc";
import { csvRows, parseData, toCsv, type Row } from "./data";
import { fillScript, lookup, type FlowNode, type Scope } from "./model";
import { runScript } from "./script";

export type SaveFormat = "csv" | "json" | "xlsx";
export const SAVE_EXT: Record<SaveFormat, string> = { csv: ".csv", json: ".json", xlsx: ".xlsx" };

interface Table { columns: string[]; rows: Row[] }

/** A value as a table: a list of objects a row each (nested objects as a.b columns, 3 deep), a list of values one
 *  "value" column, one object one row. */
export function asTable(v: unknown): Table {
  const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
  const columns: string[] = [];
  const rows = list.map((x) => {
    const r: Row = {};
    const put = (k: string, val: unknown, depth: number) => {
      if (val !== null && typeof val === "object" && !Array.isArray(val) && depth < 3) {
        for (const [k2, v2] of Object.entries(val)) put(k ? `${k}.${k2}` : k2, v2, depth + 1);
        return;
      }
      const key = k || "value";
      if (!columns.includes(key)) columns.push(key);
      r[key] = val == null ? "" : typeof val === "string" ? val : JSON.stringify(val);
    };
    put("", x, 0);
    return r;
  });
  return { columns, rows };
}

// ---------- writing ----------

const enc = new TextEncoder();
// An .xlsx isn't read back: what this app wrote to each one (this session), to add to.
const written = new Map<string, Table>();
// One write at a time per file (two runs ending together).
const locks = new Map<string, Promise<unknown>>();

/** What a Save step needs to write its file. */
export type SaveCfg = Pick<FlowNode, "id" | "name" | "fileFormat" | "append" | "key">;
/** What a run's Save steps kept, by step and file — written once, when the whole run ends. i: the row it came from. */
export type SaveSink = Map<string, { node: SaveCfg; path: string; items: { i: number; rec: unknown }[] }>;
/** What a step wrote at the end of a run: its files (an error stays with its file), how many records, the first ones. */
export interface SaveWrite { at: number; files: { path: string; rows: number; bytes: number; error?: string }[]; total: number; sample: unknown[] }

const plain = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

// ---------- the schema: what one line (one JSON item) holds ----------

/** A new Save step's schema: the profile it ran as, and all that came in. */
export const defaultSchema = (fmt: SaveFormat) => (fmt === "json" ? '{\n  "profile": {{profile}},\n  "data": {{data}}\n}' : "profile,data\n{{profile}},{{data}}");
type SchemaCfg = Pick<FlowNode, "schema" | "schemaJson" | "fileFormat">;
// A JSON object (not a CSV line starting with {{…}}): an older step kept its JSON schema in schema.
const JSONISH = /^\s*\{(?!\{)/;
/** A Save step's own schema for a format (unset: none — the default): CSV and Excel share schema, JSON has schemaJson. */
export function ownSchema(n: SchemaCfg, fmt: SaveFormat): string | undefined {
  if (fmt === "json") return n.schemaJson?.trim() ? n.schemaJson : n.schema && JSONISH.test(n.schema) ? n.schema : undefined;
  return n.schema?.trim() && !JSONISH.test(n.schema) ? n.schema : undefined;
}
/** The schema a Save step writes by (none of its own: the default). */
export const schemaOf = (n: SchemaCfg) => ownSchema(n, n.fileFormat ?? "csv") ?? defaultSchema(n.fileFormat ?? "csv");

const ITEM = /\{\{\s*item\b/;
/** The records a schema makes: one — or, with {{item…}} in it and a list in data, one per item ({{item}}, {{$index}}).
 *  vars: what it reaches besides the run's ({{profile}}, {{data}}…). CSV, Excel: its first line names the columns, the
 *  next fills them; JSON: an object (JSON, or a JavaScript one), a value going in as JSON outside quotes, as text inside. */
export async function fromSchema(n: SchemaCfg, sc: Scope, vars: Record<string, unknown>): Promise<unknown[]> {
  const fmt = n.fileFormat ?? "csv", text = schemaOf(n), data = vars.data;
  const bad = schemaError(fmt, text);
  if (bad) throw new Error("the schema — " + bad);
  const per = ITEM.test(text) && Array.isArray(data);
  const out: unknown[] = [];
  for (const [k, item] of (per ? (data as unknown[]) : [undefined]).entries()) {
    const s: Scope = { ...sc, vars: { ...sc.vars, ...vars, ...(per ? { item, $index: k } : {}) } };
    out.push(fmt === "json" ? await jsonRecord(text, s) : csvRecord(text, s));
  }
  return out;
}

const VARS = /\{\{\s*([^{}]+?)\s*\}\}/g;
/** {{…}} filled in — what nothing defines (or null) left empty, not as typed: a,,b. */
function fillOrEmpty(t: string, s: Scope, depth = 0): string {
  return t.replace(VARS, (_m: string, name: string) => {
    const v = lookup(name, s);
    if (v == null) return "";
    return typeof v === "string" ? (depth < 8 ? fillOrEmpty(v, s, depth + 1) : v) : JSON.stringify(v);
  });
}

function csvRecord(text: string, s: Scope): Record<string, string> {
  const t = parseData(text, "csv"), cells = t.rows[0] ?? {};
  return Object.fromEntries(t.columns.map((c) => [c, fillOrEmpty(cells[c] ?? "", s)]));
}

async function jsonRecord(text: string, s: Scope): Promise<unknown> {
  // What nothing defines goes in empty ("") — not the {{…}} as typed.
  const missing = new Set<string>();
  fillScript(text, s, missing);
  const s2: Scope = missing.size ? { ...s, vars: { ...s.vars, ...Object.fromEntries([...missing].map((m) => [m, ""])) } } : s;
  const filled = fillScript(text, s2);
  try { return JSON.parse(filled); } catch { /* not strict JSON: read as JavaScript ({ profile: … }) */ }
  const o = await runScript(`return (${filled});`, { vars: {}, env: {}, steps: {} });
  if (!o.ok) throw new Error(`the schema isn't JSON once filled in — ${o.error}`);
  if (!plain(o.output)) throw new Error("the schema — " + OBJ);
  return o.output;
}

const OBJ = "make it an object — { \"profile\": {{profile}}, \"data\": {{data}} }";
/** Why a schema can't make a line (undefined: it can). JSON: an object once its {{…}} are taken out — {{profile}},{{data}}
 *  isn't one (its braces are the placeholders'); CSV, Excel: the column names, then a line filling them. */
function schemaError(fmt: SaveFormat, s: string): string | undefined {
  if (fmt === "json") {
    const bare = s.replace(/\{\{[^{}]*\}\}/g, "0");
    if (!/^\s*\{[\s\S]*\}\s*$/.test(bare)) return OBJ;
    try { return plain(JSON.parse(bare)) ? undefined : OBJ; } catch { return undefined; } // { profile: … }: read as JavaScript
  }
  let t: ReturnType<typeof parseData>;
  try { t = parseData(s, "csv"); } catch (e) { return e instanceof Error ? e.message : String(e); }
  if (t.columns.some((c) => c.includes("{{"))) return "the first line names the columns (profile,data) — the {{…}} go on the second line";
  if (!t.rows.length) return "add a second line — what fills each column: {{profile}},{{data}}";
  return undefined;
}

/** What's off in a schema as typed (undefined: nothing). */
export function schemaCheck(fmt: SaveFormat, s: string): string | undefined {
  if (!s.trim()) return undefined;
  const e = schemaError(fmt, s);
  if (e) return e[0].toUpperCase() + e.slice(1);
  if (fmt !== "json" && parseData(s, "csv").rows.length > 1) return "Only the line under the column names is used — it makes a line per run";
  return undefined;
}

/** A schema for the other kind of format (one it has none of its own for yet): CSV's columns as a JSON object's keys,
 *  a JSON object's "key": value pairs as columns; undefined: it can't be read so (the default then). */
export function convertSchema(s: string, to: SaveFormat): string | undefined {
  try {
    if (to === "json") {
      const t = parseData(s, "csv"), cells = t.rows[0] ?? {};
      const val = (c: string) => (/^\{\{[^{}]+\}\}$/.test(c.trim()) ? c.trim() : JSON.stringify(c));
      return `{\n${t.columns.map((c) => `  ${JSON.stringify(c)}: ${val(cells[c] ?? "")}`).join(",\n")}\n}`;
    }
    const pairs = [...s.matchAll(/"((?:[^"\\]|\\.)*)"\s*:\s*(\{\{[^{}]+\}\}|"(?:[^"\\]|\\.)*"|[^,\n{}[\]]+)/g)];
    if (!pairs.length) return undefined;
    return colsSchema(pairs.map(([, k, v]) => ({ name: JSON.parse(`"${k}"`) as string, cell: v.startsWith('"') ? (JSON.parse(v) as string) : v.trim() })));
  } catch { return undefined; }
}

const uniq = (b: string, have: Set<string>) => { let s = b || "value"; for (let k = 2; have.has(s); k++) s = `${b}_${k}`; return s; };
/** The schema with one more column (CSV, Excel) or key (JSON): name ← {{expr}} (a name taken: name_2…). */
export function addToSchema(fmt: SaveFormat, s: string, name: string, expr: string): string {
  if (fmt === "json") {
    const have = new Set([...s.matchAll(/"([^"\\]+)"\s*:/g)].map((m) => m[1]));
    const end = s.lastIndexOf("}");
    if (end < 0) return s;
    const head = s.slice(0, end).trimEnd();
    return `${head}${head.endsWith("{") ? "" : ","}\n  ${JSON.stringify(uniq(name, have))}: {{${expr}}}\n${s.slice(end)}`;
  }
  const lines = s.replace(/\s+$/, "").split(/\r?\n/);
  let have = new Set<string>();
  try { if (lines[0]?.trim()) have = new Set(parseData(lines[0], "csv").columns); } catch { /* no header yet */ }
  const head = lines[0]?.trim() ? lines[0] + "," : "", cells = lines[1]?.trim() ? lines[1] + "," : "";
  return [head + toCsv([uniq(name, have)], []).trimEnd(), cells + `{{${expr}}}`, ...lines.slice(2)].join("\n");
}

export interface SchemaCol { name: string; cell: string }
/** A CSV schema as its columns: the name (first line) over what fills it (second line). */
export function schemaCols(s: string): SchemaCol[] {
  const lines = csvRows(s.replace(/^\uFEFF/, "").trim());
  const head = lines[0] ?? [], cells = lines[1] ?? [];
  return Array.from({ length: Math.max(1, head.length, cells.length) }, (_, i) => ({ name: head[i] ?? "", cell: cells[i] ?? "" }));
}
/** Columns back as a CSV schema: their names, then what fills them. */
export const colsSchema = (cols: SchemaCol[]) => toCsv(cols.map((c) => c.name), [cols.map((c) => c.cell)]).trimEnd();

/** Keeps records for a step's file (i: the row of a run with data — the file keeps the rows' order). */
export function collect(sink: SaveSink, node: SaveCfg, path: string, recs: unknown[], i = 0) {
  const k = node.id + "\n" + path;
  const g = sink.get(k) ?? { node, path, items: [] };
  g.items.push(...recs.map((rec) => ({ i, rec })));
  sink.set(k, g);
}

/** Writes what a run's Save steps kept, a file at a time; by step: what it wrote. */
export async function flushSaves(sink: SaveSink): Promise<Record<string, SaveWrite>> {
  const out: Record<string, SaveWrite> = {};
  for (const g of sink.values()) {
    const recs = [...g.items].sort((a, b) => a.i - b.i).map((x) => x.rec);
    const w = (out[g.node.id] ??= { at: Date.now(), files: [], total: 0, sample: [] });
    w.total += recs.length;
    if (w.sample.length < 50) w.sample.push(...recs.slice(0, 50 - w.sample.length));
    try { w.files.push({ path: g.path, ...(await writeFile(g.path, g.node, recs)) }); }
    catch (e) { w.files.push({ path: g.path, rows: 0, bytes: 0, error: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}

function writeFile(path: string, node: SaveCfg, recs: unknown[]): Promise<{ rows: number; bytes: number }> {
  const job = (locks.get(path) ?? Promise.resolve()).catch(() => undefined).then(() => write(path, node, recs));
  locks.set(path, job);
  return job.finally(() => { if (locks.get(path) === job) locks.delete(path); });
}

async function readOld(path: string): Promise<string | undefined> {
  try { const f = await api.readLooseFile(path); return f.binary || f.tooLarge ? undefined : f.text; } catch { return undefined; } // not there yet
}

const keysOf = (node: SaveCfg) => (node.key ?? "").split(",").map((k) => k.trim()).filter(Boolean);
/** old, then add: one with the same id replaces the one there (a key: the same row again; none: the very same row). */
function merge<T>(old: T[], add: T[], id: (x: T) => string): T[] {
  const out = [...old], at = new Map<string, number>();
  out.forEach((x, i) => at.set(id(x), i));
  for (const x of add) { const k = id(x), i = at.get(k); if (i === undefined) { at.set(k, out.length); out.push(x); } else out[i] = x; }
  return out;
}
// A row's id: its key columns, else all its cells that aren't empty (a column added since doesn't make it another row).
const rowId = (keys: string[]) => (r: Row) => JSON.stringify(keys.length ? keys.map((k) => r[k] ?? "") : Object.entries(r).filter(([, v]) => v !== "").sort(([a], [b]) => (a < b ? -1 : 1)));
const getPath = (o: unknown, p: string) => p.split(".").reduce<unknown>((v, k) => (plain(v) ? v[k] : undefined), o);
const recId = (keys: string[]) => (x: unknown) => JSON.stringify(keys.length ? keys.map((k) => getPath(x, k) ?? "") : x);

async function write(path: string, node: SaveCfg, recs: unknown[]): Promise<{ rows: number; bytes: number }> {
  const fmt = node.fileFormat ?? "csv", keys = keysOf(node);
  if (fmt === "json") {
    let out = recs;
    if (node.append) {
      const old = await readOld(path);
      if (old?.trim()) {
        let prev: unknown;
        try { prev = JSON.parse(old); } catch { throw new Error(`${path} isn't JSON — can't add to it`); }
        out = merge(Array.isArray(prev) ? prev : [prev], recs, recId(keys));
      }
    }
    const text = JSON.stringify(out, null, 2) + "\n";
    await api.writeLooseFile(path, text, "utf-8", 0, true);
    return { rows: out.length, bytes: enc.encode(text).length };
  }
  let t = asTable(recs);
  if (node.append) {
    const old = fmt === "csv" ? await readOld(path) : undefined;
    const prev = fmt === "csv" ? (old?.trim() ? parseData(old, "csv") : undefined) : written.get(path);
    if (prev) t = { columns: [...new Set([...prev.columns, ...t.columns])], rows: merge(prev.rows, t.rows, rowId(keys)) };
  }
  if (fmt === "csv") {
    // With a BOM: Excel reads it as UTF-8 (accents, Vietnamese…).
    const text = toCsv(t.columns, t.rows.map((r) => t.columns.map((c) => r[c] ?? "")));
    await api.writeLooseFile(path, text, "utf-8-bom", 0, true);
    return { rows: t.rows.length, bytes: enc.encode(text).length + 3 };
  }
  const bytes = xlsx(t);
  // Latin-1 writes each character as the byte it is: the zip as it is.
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  await api.writeLooseFile(path, bin, "latin-1", 0, true);
  written.set(path, t);
  return { rows: t.rows.length, bytes: bytes.length };
}

// ---------- a minimal .xlsx: one sheet, inline strings, numbers as numbers ----------

const xmlEsc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const colName = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const NUM = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function sheetXml(t: Table): string {
  const row = (cells: string[], r: number, head = false) => `<row r="${r}">${cells.map((v, i) => {
    const ref = colName(i) + r;
    return !head && NUM.test(v) ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  }).join("")}</row>`;
  const body = [row(t.columns, 1, true), ...t.rows.map((r, i) => row(t.columns.map((c) => r[c] ?? ""), i + 2))].join("");
  return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

function xlsx(t: Table): Uint8Array {
  return zip([
    ["[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`],
    ["_rels/.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ["xl/worksheets/sheet1.xml", sheetXml(t)],
  ]);
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** A zip of the files, stored (not compressed) — all an .xlsx needs. */
function zip(files: [string, string][]): Uint8Array {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text), crc = crc32(d);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); // UTF-8 names
    h.setUint16(8, 0, true); h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); // stored; 1980-01-01
    h.setUint32(14, crc, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), n, d);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true); c.setUint16(12, 0, true); c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, n.length, true);
    c.setUint32(38, 0, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), n);
    off += 30 + n.length + d.length;
  }
  const size = central.reduce((s, x) => s + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let p = 0;
  for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}
