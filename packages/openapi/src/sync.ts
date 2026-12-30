// US-H2.2/AC2, AC4, AC5: a document's operations against a collection's notebooks, each one new, changed, unchanged or
// removed. A notebook belongs to an operation by the key in its beepost cell (data.openapi.op); it changed when the
// operation's request fingerprint isn't the one the notebook was made with, so a request edited by hand stays as it is
// until the API changes it.
import { fileStem, type OpMark, type Operation } from "./convert";
import { isObj, str } from "./parse";

export type OpState = "new" | "changed" | "removed" | "unchanged";

/** A notebook of the collection: its file, name and beepost cell data. */
export interface Existing { file: string; name: string; data: Record<string, unknown> }

export interface PlanRow {
  key: string;
  state: OpState;
  method: string;
  path: string;
  name: string;
  /** "Money/Payments/Refunds" */
  folder: string;
  /** the notebook's file: where a new one goes, or the one it has */
  file: string;
  /** removed: already marked "not in the API" */
  gone?: boolean;
  /** the operation (all but removed) */
  op?: Operation;
}

/** The mark of an imported request (data.openapi); none for a notebook made by hand. */
export function markOf(data: unknown): OpMark | undefined {
  const m = isObj(data) ? data.openapi : undefined;
  if (!isObj(m) || typeof m.op !== "string" || !m.op) return undefined;
  return { op: m.op, sig: str(m.sig), ...(m.gone === true ? { gone: true } : {}) };
}

const pathOf = (url: string): string => url.replace(/^\{\{baseUrl\}\}/, "").replace(/\{\{([^}]+)\}\}/g, "{$1}") || "/";
const dirOf = (file: string): string => file.split("/").slice(0, -1).join("/");

/** A file in `folder` no notebook of the collection has (case aside, for case-insensitive disks): stem.json, stem-2.json… */
function freeFile(folder: string[], stem: string, taken: Set<string>): string {
  for (let n = 1; ; n++) {
    const file = `${folder.join("/")}/${stem}${n > 1 ? `-${n}` : ""}.json`;
    if (!taken.has(file.toLowerCase())) {
      taken.add(file.toLowerCase());
      return file;
    }
  }
}

/** AC2: the document's operations in its order, then the notebooks whose operation the document no longer has. */
export function planSync(ops: Operation[], existing: Existing[]): PlanRow[] {
  const byKey = new Map<string, Existing & { mark: OpMark }>();
  for (const e of existing) {
    const mark = markOf(e.data);
    if (mark && !byKey.has(mark.op)) byKey.set(mark.op, { ...e, mark });
  }
  const taken = new Set(existing.map((e) => e.file.toLowerCase()));
  const seen = new Set<string>();
  const rows: PlanRow[] = [];
  for (const op of ops) {
    const base = { key: op.key, method: op.method, path: op.path, name: op.name, op };
    const had = byKey.get(op.key);
    if (had) {
      seen.add(op.key);
      rows.push({ ...base, state: had.mark.sig !== op.sig || had.mark.gone ? "changed" : "unchanged", folder: dirOf(had.file), file: had.file });
    } else {
      rows.push({ ...base, state: "new", folder: op.folder.join("/"), file: freeFile(op.folder, fileStem(op), taken) });
    }
  }
  for (const [key, e] of byKey) {
    if (seen.has(key)) continue;
    rows.push({
      key, state: "removed", method: str(e.data.method).toUpperCase(), path: pathOf(str(e.data.url)), name: e.name,
      folder: dirOf(e.file), file: e.file, ...(e.mark.gone ? { gone: true } : {}),
    });
  }
  return rows;
}

/** AC4: the beepost cell's data of a changed operation: method, URL, parameters, headers, body and auth from the
 *  document, every other key the notebook has (its pre-request script…) kept, and the new mark. */
export function syncedData(data: Record<string, unknown>, op: Operation): Record<string, unknown> {
  const { pre: _pre, ...request } = op.request;
  const mark: OpMark = { op: op.key, sig: op.sig };
  return { ...data, ...request, openapi: mark };
}

/** AC5: the beepost cell's data of a notebook whose operation left the API, marked "not in the API". */
export function goneData(data: Record<string, unknown>): Record<string, unknown> {
  return { ...data, openapi: { ...(isObj(data.openapi) ? data.openapi : {}), gone: true } };
}

export function countOf(rows: PlanRow[]): Record<OpState, number> {
  const out: Record<OpState, number> = { new: 0, changed: 0, removed: 0, unchanged: 0 };
  for (const r of rows) out[r.state]++;
  return out;
}
