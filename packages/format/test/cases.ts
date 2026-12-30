// The inputs of the golden comparison (US-H1.1): the same fixtures, edits and broken notebooks go through the
// hub's functions in the tests (test/hub.ts) and through Melaio's own in scripts/golden.ts, which writes test/golden/.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { CaseWrite } from "../src/docdoc";

export const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
export const GOLDEN = fileURLToPath(new URL("./golden/", import.meta.url));

export interface Fixture { /** its path under fixtures/, `/` separators */ file: string; path: string; text: string }

/** Every fixture, sorted by path. */
export function fixtures(): Fixture[] {
  const out: Fixture[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".json")) out.push({ file: relative(FIXTURES, path).split(sep).join("/"), path, text: readFileSync(path, "utf8") });
    }
  };
  walk(FIXTURES);
  return out;
}

export const fixture = (file: string): string => readFileSync(join(FIXTURES, file), "utf8");

/** The edits every fixture gets. */
export const dataEdit = (data: Record<string, unknown>): Record<string, unknown> => ({ ...data, note: "edited in the hub" });
export const docEdit = (md: string): string => md.replace(/\s*$/, "\n\nEdited in the hub.\n");
/** The cell editDoc rewrites: the first Markdown cell (none: cell 0, which leaves the file as it is). */
export function docAt(text: string): number {
  const at = (JSON.parse(text) as { cells: { kind: string }[] }).cells.findIndex((c) => c.kind === "markdown");
  return at < 0 ? 0 : at;
}
export const NEW_NAME = "Renamed in the hub";
export const CASE_200: CaseWrite = { status: 200, statusText: "OK", headers: [{ name: "Content-Type", value: "application/json" }], body: '{"id": 1, "name": "Ada"}' };
export const CASE_201: CaseWrite = { status: 201, statusText: "Created", headers: [{ name: "Content-Type", value: "application/json" }], body: '{\n  "id": 2\n}' };

const base = () => ({
  format: "melaio.notebook",
  version: 1,
  kind: "request",
  name: "Bad",
  cells: [{ kind: "markdown", text: "# Bad" }, { kind: "beepost", variant: "request", data: { method: "GET", url: "https://example.com" } }] as unknown[],
});
const markdowns = (n: number) => Array.from({ length: n }, () => ({ kind: "markdown", text: "" }));

/** Notebooks readNotebook must reject (US-H1.1/AC2), and the 200-cell edge it must accept. */
export function invalid(): Record<string, unknown> {
  const noCells: Record<string, unknown> = base();
  delete noCells.cells;
  const beepost = base().cells[1];
  return {
    "not an object": [],
    "wrong format": { ...base(), format: "postman" },
    "wrong version": { ...base(), version: 2 },
    "unknown kind": { ...base(), kind: "folder" },
    "empty name": { ...base(), name: "   " },
    "name not a string": { ...base(), name: 42 },
    "missing cells": noCells,
    "more than 200 cells": { ...base(), cells: [...markdowns(200), beepost] },
    "exactly 200 cells": { ...base(), cells: [...markdowns(199), beepost] },
    "unknown cell kind": { ...base(), cells: [{ kind: "code", text: "x" }, beepost] },
    "no beepost cell": { ...base(), cells: [{ kind: "markdown", text: "# Bad" }] },
    "two beepost cells": { ...base(), cells: [beepost, beepost] },
    "variant differs from kind": { ...base(), cells: [{ kind: "beepost", variant: "flow", data: {} }] },
  };
}

/** One implementation of the format: the hub's, or Melaio's. */
export interface Impl {
  readNotebook(value: unknown): unknown;
  editBeepostData(text: string, edit: (data: Record<string, unknown>) => Record<string, unknown>): string;
  editDoc(text: string, at: number, edit: (md: string) => string): string;
  editName(text: string, name: string): string;
  writeCase(text: string, res: CaseWrite): string;
  envForFile(data: unknown): unknown;
}

export const messageOf = (run: () => unknown): string => {
  try { run(); return "accepted"; } catch (e) { return e instanceof Error ? e.message : String(e); }
};

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

/** What one implementation gives for every input: golden file name → its content. */
export function outputs(impl: Impl): Record<string, string> {
  const fx = fixtures();
  const each = (f: (text: string) => unknown) => {
    const out: Record<string, unknown> = {};
    for (const { file, text } of fx) {
      const v = f(text);
      if (v !== undefined) out[file] = v;
    }
    return json(out);
  };
  const envData = (text: string) => {
    const nb = JSON.parse(text) as { kind: string; cells: { kind: string; data?: unknown }[] };
    return nb.kind === "env" ? nb.cells.find((c) => c.kind === "beepost")?.data : undefined;
  };
  return {
    "read.json": each((text) => impl.readNotebook(JSON.parse(text))),
    "errors.json": json(Object.fromEntries(Object.entries(invalid()).map(([name, value]) => [name, messageOf(() => impl.readNotebook(value))]))),
    "editData.json": each((text) => impl.editBeepostData(text, dataEdit)),
    "editDoc.json": each((text) => impl.editDoc(text, docAt(text), docEdit)),
    "editName.json": each((text) => impl.editName(text, NEW_NAME)),
    "writeCase200.json": each((text) => impl.writeCase(text, CASE_200)),
    "writeCase201.json": each((text) => impl.writeCase(text, CASE_201)),
    "envForFile.json": each((text) => { const data = envData(text); return data === undefined ? undefined : impl.envForFile(data); }),
  };
}
