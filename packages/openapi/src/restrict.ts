// US-H5.3 (hub): a document reduced to some of its operations, for a reader who may see only part of an API. The
// reference built from it (overview counts, errors, tree) and the document they download hold none of the others.
import { stringify as yamlText } from "yaml";
import { OPS } from "./convert";
import type { ApiDocument, J } from "./parse";

const isObj = (v: unknown): v is Record<string, J> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * `api` with only the operations `keep` names ("METHOD /path"): paths left with none go, and so do the tags and
 * x-tagGroups no kept operation uses. A path item given by $ref keeps none of its operations. The text is written
 * again in the document's own format.
 */
export function restrictDocument(api: ApiDocument, keep: (id: string) => boolean): ApiDocument {
  const doc = structuredClone(api.doc) as J;
  const paths: Record<string, J> = {};
  const used = new Set<string>();
  for (const [path, item] of Object.entries(isObj(doc.paths) ? doc.paths : {})) {
    if (!isObj(item) || item.$ref !== undefined) continue;
    const kept: Record<string, J> = {};
    let any = false;
    for (const [k, v] of Object.entries(item)) {
      if (!OPS.includes(k)) {
        kept[k] = v;
        continue;
      }
      if (!keep(`${k.toUpperCase()} ${path}`)) continue;
      kept[k] = v;
      any = true;
      for (const t of Array.isArray(v?.tags) ? v.tags : []) used.add(String(t));
    }
    if (any) paths[path] = kept;
  }
  doc.paths = paths;
  if (Array.isArray(doc.tags)) doc.tags = doc.tags.filter((t: J) => isObj(t) && used.has(String(t.name)));
  if (Array.isArray(doc["x-tagGroups"])) {
    doc["x-tagGroups"] = doc["x-tagGroups"]
      .filter(isObj)
      .map((g: J) => ({ ...g, tags: (Array.isArray(g.tags) ? g.tags : []).filter((t: J) => used.has(String(t))) }))
      .filter((g: J) => g.tags.length);
  }
  const text = api.format === "json" ? `${JSON.stringify(doc, null, 2)}\n` : yamlText(doc);
  return { ...api, doc, text };
}
