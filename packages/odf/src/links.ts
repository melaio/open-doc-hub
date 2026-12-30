// Links: section 6 of standard/odf/v1.md.
import type { NodeKind, Tree } from "./read";
import { slugify } from "./slug";

/** What a link leads to, as in the `links` of the conformance cases (standard/odf/README.md). */
export type Target =
  | { kind: NodeKind | "asset"; path: string; heading?: string }
  | { kind: "operation"; path: string; method: string; endpoint: string };

/** An item or asset by its path. A folder's page has its folder's entry. */
export interface Entry { kind: NodeKind | "asset"; path: string; headings?: string[] }

/** What `readFolder` saw besides the tree: hidden items, assets, headings and API operations. */
export interface FolderIndex {
  entries: Map<string, Entry>;
  /** The OpenAPI items in tree order, with their operations as `METHOD /path`. */
  apis: { path: string; operations: Set<string> }[];
  /** Every name in each folder, lower-case, ignored entries included: a writer must not reuse them. */
  names: Map<string, Set<string>>;
}

// Kept beside the tree, so that the tree holds only what the standard defines.
const indexes = new WeakMap<Tree, FolderIndex>();

export function keepIndex(tree: Tree, index: FolderIndex): Tree {
  indexes.set(tree, index);
  return tree;
}

export function indexOf(tree: Tree): FolderIndex {
  const index = indexes.get(tree);
  if (!index) throw new Error("this needs the tree object that readFolder returned, not a copy");
  return index;
}

function decode(text: string): string | undefined {
  try {
    return decodeURIComponent(text).normalize("NFC");
  } catch {
    return undefined;
  }
}

function resolveOperation(index: FolderIndex, link: string): Target | null {
  const m = /^([a-z]+) (\/.*)$/is.exec(decodeOperation(link) ?? "");
  if (!m) return null;
  const method = m[1]!.toUpperCase();
  const endpoint = m[2]!;
  const api = index.apis.find((a) => a.operations.has(`${method} ${endpoint}`));
  return api ? { kind: "operation", path: api.path, method, endpoint } : null;
}

/** Percent-decoded only: the path has to equal a key of `paths` exactly (rule 6.5). */
function decodeOperation(link: string): string | undefined {
  try {
    return decodeURIComponent(link);
  } catch {
    return undefined;
  }
}

/**
 * Resolves the link `href` of the page at `fromPath`: its target, `null` when it leads to nothing (rule 6.3), or
 * `undefined` when it is external (rule 6.7). `tree` is the object `readFolder` returned, not a copy of it. No file is
 * opened: only what `readFolder` found inside the folder can be a target.
 */
export function resolveLink(tree: Tree, fromPath: string, href: string): Target | null | undefined {
  const index = indexOf(tree);
  if (/^api:/i.test(href)) return resolveOperation(index, href.slice(4));
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return undefined;

  const hash = href.indexOf("#");
  const fragment = hash < 0 ? "" : href.slice(hash + 1);
  const path = (hash < 0 ? href : href.slice(0, hash)).replace(/\?.*$/s, "");

  const from = fromPath.normalize("NFC");
  let at = from;
  let folderOnly = false;
  if (path) {
    const stack = path.startsWith("/") ? [] : from.split("/").slice(0, -1);
    for (const raw of path.split("/")) {
      const segment = decode(raw);
      if (segment === undefined || /[\0/\\]/.test(segment)) return null;
      folderOnly = segment === "" || segment === "." || segment === "..";
      if (segment === "..") {
        if (!stack.length) return null;
        stack.pop();
      } else if (!folderOnly) {
        stack.push(segment);
      }
    }
    at = stack.join("/");
  }

  const entry = index.entries.get(at);
  // `setup.md/` is not a file, and `guides/index.md/` is not the folder.
  if (!entry || (folderOnly && (entry.kind !== "folder" || entry.path !== at))) return null;
  const anchor = fragment && decode(fragment);
  const heading = anchor ? entry.headings?.find((text) => slugify(text) === anchor) : undefined;
  return { kind: entry.kind, path: entry.path, ...(heading === undefined ? {} : { heading }) };
}
