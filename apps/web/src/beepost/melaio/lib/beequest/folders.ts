import type { BeeItem } from "../types";

export type Space = "requests" | "flows";
export const folderSpace = (i: BeeItem): Space => ((i.data as { of?: string } | undefined)?.of === "flow" ? "flows" : "requests");
export const itemSpace = (i?: BeeItem): Space | undefined =>
  i?.kind === "folder" ? folderSpace(i) : i?.kind === "request" ? "requests" : i?.kind === "flow" ? "flows" : undefined;

/** Nearest compatible ancestor; legacy mixed folders are bypassed without changing item ids or content. */
export function folderParent(it: BeeItem, by: ReadonlyMap<string, BeeItem>): string {
  const space = itemSpace(it);
  if (!space) return "";
  const seen = new Set([it.id]);
  let parent = "";
  for (let p = it.parent; p;) {
    if (seen.has(p)) return "";
    seen.add(p);
    const f = by.get(p);
    if (!f) break;
    if (!parent && (f.kind === "collection" || (f.kind === "folder" && folderSpace(f) === space))) parent = f.id;
    p = f.parent;
  }
  return parent;
}

export function folderError(it: BeeItem, items: BeeItem[]): string | undefined {
  const by = new Map(items.map((i) => [i.id, i]));
  by.set(it.id, it);
  if (folderParent(it, by) !== (it.parent ?? "")) return "Choose a folder in the same Requests/Flows tree, a collection, or the top level.";
  if (items.some((i) => i.parent === it.id && folderParent(i, by) !== i.parent)) return "Move the contents out before changing this folder's type.";
}

export function separateFolders(items: BeeItem[]): BeeItem[] {
  const by = new Map(items.map((i) => [i.id, i]));
  return items.map((i) => {
    const parent = folderParent(i, by);
    return parent === (i.parent ?? "") ? i : { ...i, parent: parent || undefined };
  });
}
