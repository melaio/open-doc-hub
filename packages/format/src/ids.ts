// Item ids (US-H1.1/AC7): a notebook is the item `repo:<file>`, <file> its path relative to the collection root
// with `/` separators — the id Melaio gives it, and the one a flow's steps name in `ref` / `flowRef`.
import type { BeeItem } from "./types";

export const REPO_PREFIX = "repo:";

/** A path with `/` separators and no empty or `.` segments: `.\\env\\api.json` → `env/api.json`. */
const slashed = (path: string): string => path.replace(/\\/g, "/").split("/").filter((s) => s && s !== ".").join("/");

/** The id of the notebook at `file`, a path relative to the collection root: `env\\api.json` → `repo:env/api.json`. */
export function itemIdOf(file: string): string {
  const rel = slashed(file);
  if (!rel || rel.split("/").includes("..")) throw new Error(`not a file inside the collection: ${file}`);
  return REPO_PREFIX + rel;
}

/** The id of the notebook at `path` under the collection `root` (either separator). */
export function itemIdUnder(root: string, path: string): string {
  const r = slashed(root), p = slashed(path);
  if (r && !p.startsWith(r + "/")) throw new Error(`${path} is not inside ${root}`);
  return itemIdOf(r ? p.slice(r.length + 1) : p);
}

/** The file an item is: `repo:env/api.json` → `env/api.json`; none for an id that isn't a notebook's. */
export const fileOfItem = (id?: string): string | undefined =>
  id && id.startsWith(REPO_PREFIX) ? id.slice(REPO_PREFIX.length) : undefined;

export interface FlowRef { node: string; ref: string }

/**
 * A flow's steps that name another item — a request step's `ref`, a sub-flow step's `flowRef` — with the item
 * each names; `missing` lists the references no item has.
 */
export function resolveFlowRefs<T extends Pick<BeeItem, "id">>(flow: unknown, items: T[]): { resolved: (FlowRef & { item: T })[]; missing: FlowRef[] } {
  const byId = new Map(items.map((it) => [it.id, it] as const));
  const nodes = flow && typeof flow === "object" && Array.isArray((flow as { nodes?: unknown }).nodes) ? (flow as { nodes: unknown[] }).nodes : [];
  const resolved: (FlowRef & { item: T })[] = [];
  const missing: FlowRef[] = [];
  for (const n of nodes) {
    if (!n || typeof n !== "object") continue;
    const step = n as { id?: unknown; type?: unknown; ref?: unknown; flowRef?: unknown };
    const ref = step.type === "request" ? step.ref : step.type === "flow" ? step.flowRef : undefined;
    if (typeof ref !== "string" || !ref) continue;
    const item = byId.get(ref);
    const at = { node: String(step.id ?? ""), ref };
    if (item) resolved.push({ ...at, item });
    else missing.push(at);
  }
  return { resolved, missing };
}
