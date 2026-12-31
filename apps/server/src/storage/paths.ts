// Names and paths on disk (US-H1.2/AC6): nothing a request names can leave $HUB_DATA_DIR/<workspace>/<collection>/.
import { isAbsolute, relative, resolve, sep } from "node:path";
import { HubError } from "./errors";

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** US-H2.1: the folder of a workspace's guides, `$HUB_DATA_DIR/<workspace>/guides/`; never a collection. */
export const GUIDES_DIR = "guides";

/** H14.2: `$HUB_DATA_DIR/<workspace>/sources/<source id>/` is the clone of a repository attached at a folder; never a collection. */
export const SOURCES_DIR = "sources";

/** US-H3.2: `$HUB_DATA_DIR/.trash/<id>/` holds a trashed workspace's or collection's folder (a dot folder: never scanned). */
export const TRASH_DIR = ".trash";

/** A workspace or collection name is also its folder's name: letters, digits, `.`, `_`, `-`, never `.` or `..`. */
export const isName = (name: string): boolean => NAME.test(name);

/**
 * US-H7.3/AC4: one name of a guide's path: spaces, capitals and any letters, but never hidden (so never `.` or `..`), no
 * `/` or NUL, and short enough for a file and the temp file beside it.
 */
export const isGuideName = (name: string): boolean =>
  name !== "" && !name.startsWith(".") && !/[\0/]/.test(name) && Buffer.byteLength(name) <= 200;

export function checkName(what: "workspace" | "collection", name: unknown): string {
  if (typeof name !== "string" || !isName(name)) {
    throw new HubError(400, `a ${what} name is 1-64 letters, digits, '.', '_' or '-', starting with a letter or digit`);
  }
  return name;
}

/**
 * A notebook's path inside its collection, as `/`-separated segments: `env\\api.json` → `env/api.json`.
 * An absolute path, a `..` segment, a hidden segment or a file not ending in `.json` is refused with 400.
 */
export function notebookPath(file: unknown): string {
  if (typeof file !== "string" || !file) throw new HubError(400, "a notebook path is required");
  if (file.includes("\0")) throw new HubError(400, "a notebook path must not contain NUL");
  if (/^[\\/]/.test(file) || /^[A-Za-z]:/.test(file) || isAbsolute(file)) {
    throw new HubError(400, "a notebook path must be relative to its collection");
  }
  const parts = file.split(/[\\/]/);
  if (parts.includes("..")) throw new HubError(400, "a notebook path must not contain '..'");
  const segments = parts.filter((s) => s && s !== ".");
  if (!segments.length) throw new HubError(400, "a notebook path is required");
  if (segments.some((s) => s.startsWith("."))) throw new HubError(400, "a notebook path must not name a hidden file or folder");
  const rel = segments.join("/");
  if (!rel.endsWith(".json")) throw new HubError(400, "a notebook file ends in .json");
  return rel;
}

/** Whether real path `abs` is `home` or inside it. */
export function isUnder(home: string, abs: string): boolean {
  const back = relative(home, abs);
  return back !== ".." && !back.startsWith(`..${sep}`) && !isAbsolute(back);
}

/** The absolute path of `rel` under `root`; refused if it would land outside `root`. */
export function inside(root: string, rel: string): string {
  const abs = resolve(root, ...rel.split("/"));
  const back = relative(root, abs);
  if (!back || back.startsWith("..") || isAbsolute(back)) throw new HubError(400, "the path leaves its collection");
  return abs;
}
