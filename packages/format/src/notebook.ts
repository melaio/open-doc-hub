// Ported from melaio-one/frontend/src/lib/beequest/notebook.ts (US-H1.1): the function bodies are kept as Melaio
// writes them, so a diff against it stays readable. Hub additions: notebookSchema, and envForFile is exported.
//
// A Melaio notebook: a document of cells, one item per file. Beepost is one
// cell variant — the request, flow or environment the file holds — beside
// Markdown (its docs) and Test (its script). One notebook is one item, so its
// id is `repo:<file>` and a flow names the requests it runs by theirs.
import { z } from "zod";
import type { BeeItem, BeeResponse } from "./types";
import { docCases, writeCase, type CaseWrite } from "./docdoc";
import { envOf, type KV } from "./model";

export const NOTEBOOK_FORMAT = "melaio.notebook";
export type NotebookKind = "request" | "flow" | "env";

export interface NotebookCell {
  kind: "markdown" | "beepost" | "test";
  text?: string;
  variant?: NotebookKind;
  data?: unknown;
}

export interface NotebookFile {
  format: typeof NOTEBOOK_FORMAT;
  version: 1;
  kind: NotebookKind;
  name: string;
  cells: NotebookCell[];
}

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("expected an object");
  return value as Record<string, unknown>;
};

/** An environment as it goes into a file: secret values emptied, everything else (vault, profiles) kept. */
export function envForFile(data: unknown): unknown {
  const e = envOf({ id: "", kind: "env", name: "", data });
  const keys = new Set([...e.vars, ...(e.profiles ?? []).flatMap((p) => p.vars)].filter((v) => v.secret).map((v) => v.key));
  const clean = (vars: KV[]) => vars.map((v) => (keys.has(v.key) ? { ...v, value: "", secret: true } : { ...v }));
  const raw = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  return { ...raw, vars: clean(e.vars), ...(e.profiles ? { profiles: e.profiles.map((p) => ({ ...p, vars: clean(p.vars) })) } : {}) };
}

/** Validate a notebook before an item is made from it; one Beepost cell, of its own kind. */
export function readNotebook(value: unknown): NotebookFile {
  const file = object(value);
  if (file.format !== NOTEBOOK_FORMAT || file.version !== 1) throw new Error("not a Melaio notebook (format melaio.notebook, version 1)");
  const kind = String(file.kind) as NotebookKind;
  if (kind !== "request" && kind !== "flow" && kind !== "env") throw new Error("a notebook holds a request, a flow or an environment");
  const name = typeof file.name === "string" ? file.name : "";
  if (!name.trim()) throw new Error("the notebook has no name");
  if (!Array.isArray(file.cells)) throw new Error("the notebook has no cells");
  if (file.cells.length > 200) throw new Error("the notebook has more than 200 cells");
  let body = 0;
  const cells = file.cells.map((value, i): NotebookCell => {
    const c = object(value);
    const k = String(c.kind);
    if (k === "markdown" || k === "test") return { kind: k, text: typeof c.text === "string" ? c.text : "" };
    if (k !== "beepost") throw new Error(`cell ${i + 1}: unknown kind ${k}`);
    body++;
    if (c.variant !== kind) throw new Error(`cell ${i + 1}: a ${kind} notebook holds a ${String(c.variant)} cell`);
    return { kind: "beepost", variant: kind, data: clone(object(c.data ?? {})) };
  });
  if (body !== 1) throw new Error(`a notebook holds exactly one beepost cell, found ${body}`);
  return { format: NOTEBOOK_FORMAT, version: 1, kind, name, cells };
}

/**
 * A notebook as a zod schema (US-H1.1/AC1, AC2): it parses to the object readNotebook returns and fails with
 * readNotebook's own message, so the server, the web UI and the CLI accept and reject exactly what Melaio does.
 */
export const notebookSchema = z.unknown().transform((value, ctx): NotebookFile => {
  try {
    return readNotebook(value);
  } catch (e) {
    ctx.addIssue({ code: "custom", message: e instanceof Error ? e.message : String(e) });
    return z.NEVER;
  }
});

/** A notebook as its item: its Beepost cell is the data, its Markdown is `doc`, its test is a request's `post`. */
export function notebookItem(nb: NotebookFile, id: string, pos?: number): BeeItem {
  const body = nb.cells.find((c) => c.kind === "beepost");
  if (!body) throw new Error("the notebook has no beepost cell");
  const data = clone(body.data ?? {}) as Record<string, unknown>;
  const doc = nb.cells.filter((c) => c.kind === "markdown").map((c) => c.text ?? "").join("\n\n").trim();
  if (doc) data.doc = doc; else delete data.doc;
  if (nb.kind === "request") data.post = nb.cells.filter((c) => c.kind === "test").map((c) => c.text ?? "").join("\n\n");
  return { id, kind: nb.kind, name: nb.name, data, ...(pos !== undefined ? { pos } : {}) };
}

/**
 * The notebook with a response case written into its doc: the
 * Markdown cell that already has that status, else the last one, else a new
 * one first. Every byte outside that case stays as it was.
 */
export function writeCaseInNotebook(nb: NotebookFile, res: BeeResponse | CaseWrite): NotebookFile {
  const cells = nb.cells.map((c) => ({ ...c }));
  const docs = cells.filter((c) => c.kind === "markdown");
  const target = docs.find((c) => docCases(c.text ?? "").some((x) => x.status === res.status)) ?? docs[docs.length - 1];
  if (target) target.text = writeCase(target.text ?? "", res);
  else cells.unshift({ kind: "markdown", text: writeCase("", res).replace(/^\n+/, "") });
  return { ...nb, cells };
}

/**
 * The notebook's text with a response case written into its doc:
 * the same edit as writeCaseInNotebook, made by replacing that Markdown cell's
 * JSON string in place — every other byte of the file stays as it was.
 * Falls back to re-serialising when the file's own escaping isn't JSON.stringify's.
 */
export function writeCaseInNotebookText(text: string, res: BeeResponse | CaseWrite): string {
  let nb: NotebookFile;
  try { nb = readNotebook(JSON.parse(text) as unknown); } catch { return text; }
  const next = writeCaseInNotebook(nb, res);
  if (next.cells.length !== nb.cells.length) return JSON.stringify(next, null, 2) + "\n";
  return replaceCellTexts(text, nb, next);
}

/** The file with each changed cell's JSON string swapped in place; re-serialised only when a string isn't found as written. */
function replaceCellTexts(text: string, nb: NotebookFile, next: NotebookFile): string {
  let out = text;
  let changed = false;
  for (let i = 0; i < nb.cells.length; i++) {
    const before = nb.cells[i].text ?? "";
    const after = next.cells[i].text ?? "";
    if (before === after) continue;
    const from = JSON.stringify(before), to = JSON.stringify(after);
    if (!out.includes(from)) return JSON.stringify(next, null, 2) + "\n";
    // Unlike Melaio: a function, so `$&`, `$$` or `` $` `` in the new text is written as it is (US-H4.3/AC3).
    out = out.replace(from, () => to);
    changed = true;
  }
  return changed ? out : text;
}

/**
 * The notebook's text with one Markdown cell rewritten: `edit` gets that
 * cell's Markdown and returns the new one; every other byte of the file stays
 * as it was.
 */
export function editDocInNotebookText(text: string, at: number, edit: (md: string) => string): string {
  let nb: NotebookFile;
  try { nb = readNotebook(JSON.parse(text) as unknown); } catch { return text; }
  const cell = nb.cells[at];
  if (!cell || cell.kind !== "markdown") return text;
  const before = cell.text ?? "";
  const after = edit(before);
  if (after === before) return text;
  const next: NotebookFile = { ...nb, cells: nb.cells.map((c, i) => (i === at ? { ...c, text: after } : c)) };
  return replaceCellTexts(text, nb, next);
}

/**
 * The notebook's text with its title changed — the same in-place edit as the
 * other blocks: only the top-level `name` string's bytes change, and the file
 * is re-serialised only when that string isn't found as written.
 */
export function editNotebookName(text: string, name: string): string {
  let nb: NotebookFile;
  try { nb = readNotebook(JSON.parse(text) as unknown); } catch { return text; }
  const next = name.trim();
  if (!next || next === nb.name) return text;
  const at = text.indexOf('"name"');
  const sep = at < 0 ? -1 : text.indexOf(":", at + 6);
  const open = sep < 0 ? -1 : text.indexOf('"', sep + 1);
  if (open >= 0) {
    let end = open + 1, esc = false;
    for (; end < text.length; end++) {
      const c = text[end];
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') break;
    }
    try {
      if (JSON.parse(text.slice(open, end + 1)) === nb.name) {
        return text.slice(0, open) + JSON.stringify(next) + text.slice(end + 1);
      }
    } catch { /* not the title's own string: re-serialise below */ }
  }
  return JSON.stringify({ ...nb, name: next }, null, 2) + "\n";
}

/**
 * The notebook's text with its Beepost cell's `data` rewritten — a request
 * edited in the preview: `edit` gets the data and returns the new one. Only
 * that object's bytes change; the rest of the file stays as it was.
 */
export function editBeepostDataInNotebookText(text: string, edit: (data: Record<string, unknown>) => Record<string, unknown>): string {
  let nb: NotebookFile;
  try { nb = readNotebook(JSON.parse(text) as unknown); } catch { return text; }
  const at = nb.cells.findIndex((c) => c.kind === "beepost");
  if (at < 0) return text;
  const before = (nb.cells[at].data ?? {}) as Record<string, unknown>;
  const after = edit(clone(before));
  const was = JSON.stringify(before), now = JSON.stringify(after);
  if (was === now) return text;
  const next: NotebookFile = { ...nb, cells: nb.cells.map((c, i) => (i === at ? { ...c, data: after } : c)) };
  return replaceDataObject(text, was, now) ?? JSON.stringify(next, null, 2) + "\n";
}

/** The file's `"data": {…}` object swapped for the new one, at the same indentation; none when it can't be found. */
function replaceDataObject(text: string, was: string, now: string): string | null {
  const at = text.search(/"data"\s*:/);
  if (at < 0) return null;
  const open = text.indexOf("{", at);
  if (open < 0) return null;
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) { end = i; break; }
  }
  if (end < 0) return null;
  let old: unknown;
  try { old = JSON.parse(text.slice(open, end + 1)) as unknown; } catch { return null; }
  if (JSON.stringify(old) !== was) return null; // not the cell we read: leave the file alone
  const col = open - (text.lastIndexOf("\n", open) + 1);
  const indent = " ".repeat(col);
  const fresh = JSON.stringify(JSON.parse(now) as unknown, null, 2).split("\n").map((l, i) => (i ? indent + l : l)).join("\n");
  return text.slice(0, open) + fresh + text.slice(end + 1);
}

/** An item as its notebook: its docs, the Beepost cell, then a request's test script. */
export function notebookOf(it: BeeItem): NotebookFile {
  if (it.kind !== "request" && it.kind !== "flow" && it.kind !== "env") throw new Error("a Beepost notebook holds one request, a flow or an environment");
  const data = clone((it.data ?? {}) as Record<string, unknown>);
  const doc = typeof data.doc === "string" ? data.doc : "";
  delete data.doc;
  const post = it.kind === "request" && typeof data.post === "string" ? data.post : "";
  if (it.kind === "request") delete data.post;
  const cells: NotebookCell[] = [];
  if (doc.trim()) cells.push({ kind: "markdown", text: doc });
  cells.push({ kind: "beepost", variant: it.kind, data: it.kind === "env" ? envForFile(data) : data });
  if (post.trim()) cells.push({ kind: "test", text: post });
  return { format: NOTEBOOK_FORMAT, version: 1, kind: it.kind, name: it.name, cells };
}
