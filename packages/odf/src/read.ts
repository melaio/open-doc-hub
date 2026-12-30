// Reads a folder into the ODF tree: sections 1, 3, 4 and 5 of standard/odf/v1.md.
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { isMap, isScalar, parseDocument } from "yaml";
import { OdfError } from "./errors";
import { parseFrontmatter, type StandardKeys } from "./frontmatter";
import { headingsOf } from "./headings";
import { keepIndex, type Entry, type FolderIndex } from "./links";
import { byCodePoint, byNaturalOrder, humanize, naturalKey, slugify, splitPrefix } from "./slug";

export type NodeKind = "page" | "folder" | "openapi" | "notebook";

/** An item of the tree, as in standard/odf/schema/tree.schema.json. */
export interface TreeNode {
  kind: NodeKind;
  path: string;
  slug: string;
  title: string;
  order: number | null;
  /** A folder's page, when it has one. */
  page?: string;
  /** A folder's items, in order. */
  children?: TreeNode[];
}

export interface Tree {
  odf: 1;
  title?: string;
  page?: string;
  children: TreeNode[];
}

/** Files read at the same time: enough to be fast, far below the limit of open files. */
const READS = 32;
const PAGE = /\.md$/i;
const DOCUMENT = /\.(json|ya?ml)$/;
const GROUP = "_group.md";
const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const isInside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

// ---- The manifest (rules 1.7 to 1.9)

export interface Manifest { title?: string; root?: string; ignore: string[] }

async function readManifest(opened: string): Promise<Manifest> {
  const none: Manifest = { ignore: [] };
  if (!(await readdir(opened)).includes("odf.json")) return none;
  const file = await realpath(join(opened, "odf.json")).catch(() => undefined);
  if (!file || !isInside(opened, file) || !(await stat(file)).isFile()) return none;

  let value: unknown;
  try {
    value = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  } catch (cause) {
    throw new OdfError("odf.json is not valid JSON", { cause });
  }
  if (!isObj(value) || value.odf !== 1) throw new OdfError("odf.json is not version 1 of Open Docs Folder: `odf` must be 1");
  const { title, root, ignore } = value;
  if (root !== undefined && (typeof root !== "string" || /^\/|[\0\\]/.test(root) || root.split("/").includes(".."))) {
    throw new OdfError("odf.json: `root` must be a relative path with no `..` segment");
  }
  return {
    ...(typeof title === "string" && title.trim() ? { title } : {}),
    ...(root ? { root } : {}),
    ignore: Array.isArray(ignore) ? ignore.filter((g) => typeof g === "string") : [],
  };
}

/** An `ignore` glob as a test of an entry's name and path (rule 1.8). */
function globTest(glob: string): (name: string, path: string) => boolean {
  const source = glob.normalize("NFC").replace(/(?<![^/])(?:\*\*\/)+|\*\*+|[*?]|[\\^$.+()[\]{}|/]/g, (part) =>
    part.endsWith("*/") ? "(?:[^/]+/)*" : part.startsWith("**") ? ".*" : part === "*" ? "[^/]*" : part === "?" ? "[^/]" : `\\${part}`);
  const re = new RegExp(`^${source}$`, "su");
  return glob.includes("/") ? (_, path) => re.test(path) : (name) => re.test(name);
}

// ---- The files (rules 1.1 and 1.6)

interface File { name: string; path: string; real: string; text: string }
/** `names` has every entry's name, lower-case, ignored ones included. */
interface Dir { name: string; path: string; dirs: Dir[]; files: File[]; names: Set<string> }

/** Lists the folder at `real`, without ignored entries. `above` has the real paths of the folders it is in. */
async function scan(
  root: string, real: string, name: string, path: string, above: string[], ignored: (name: string, path: string) => boolean,
): Promise<Dir> {
  const dir: Dir = { name, path, dirs: [], files: [], names: new Set() };
  const within = [...above, real];
  for (const e of await readdir(real, { withFileTypes: true })) {
    const entry = e.name.normalize("NFC");
    const entryPath = path ? `${path}/${entry}` : entry;
    dir.names.add(entry.toLowerCase());
    if (entry.startsWith(".") || ignored(entry, entryPath)) continue;

    let target = join(real, e.name);
    let kind: { isDirectory(): boolean; isFile(): boolean } = e;
    if (e.isSymbolicLink()) {
      const to = await realpath(target).catch(() => undefined);
      // A broken link, one out of the root, or one back into a folder it is in.
      if (!to || !isInside(root, to) || isInside(to, real) || within.includes(to)) continue;
      target = to;
      kind = await stat(to);
    }
    if (kind.isDirectory()) {
      if (entry !== "node_modules") dir.dirs.push(await scan(root, target, entry, entryPath, within, ignored));
    } else if (kind.isFile()) {
      dir.files.push({ name: entry, path: entryPath, real: target, text: "" });
    }
  }
  return dir;
}

const filesOf = (dir: Dir): File[] => [...dir.files, ...dir.dirs.flatMap(filesOf)];

/** Reads the text of every page and possible document. */
async function readTexts(dir: Dir): Promise<void> {
  const files = filesOf(dir).filter((f) => PAGE.test(f.name) || DOCUMENT.test(f.name));
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < files.length) {
      const file = files[next++]!;
      file.text = await readFile(file.real, "utf8");
    }
  };
  await Promise.all(Array.from({ length: READS }, worker));
}

// ---- Pages and documents (rules 1.3, 3.1 and 3.4)

interface Page { keys: StandardKeys; title?: string; headings: string[] }

function parsePage(text: string): Page {
  const { keys, bodyStart } = parseFrontmatter(text);
  const headings = headingsOf(text.slice(bodyStart));
  const title = keys.title ?? headings.find((h) => h.depth === 1)?.text;
  return { keys, headings: headings.map((h) => h.text), ...(title === undefined ? {} : { title }) };
}

/** A JSON or YAML file's top-level object, with its `openapi` value as written: unquoted `3.0` is the number 3. */
function parseObject(file: File): { value: Obj; openapi: string } | undefined {
  const text = file.text.replace(/^\uFEFF/, "");
  try {
    if (file.name.endsWith(".json")) {
      const value: unknown = JSON.parse(text);
      return isObj(value) ? { value, openapi: typeof value.openapi === "string" ? value.openapi : "" } : undefined;
    }
    const doc = parseDocument(text);
    if (doc.errors.length || !isMap(doc.contents)) return undefined;
    const version: unknown = doc.contents.get("openapi", true);
    const openapi = isScalar(version) ? (version.source ?? String(version.value)) : "";
    return { value: doc.toJS() as Obj, openapi };
  } catch {
    return undefined;
  }
}

interface Doc { kind: "openapi" | "notebook"; title?: unknown; operations?: Set<string> }

function parseDoc(file: File): Doc | undefined {
  const parsed = parseObject(file);
  if (!parsed) return undefined;
  const { value, openapi } = parsed;
  if (openapi.startsWith("3.")) {
    const operations = new Set<string>();
    for (const [path, item] of Object.entries(isObj(value.paths) ? value.paths : {})) {
      if (!isObj(item)) continue;
      for (const method of METHODS) if (isObj(item[method])) operations.add(`${method.toUpperCase()} ${path}`);
    }
    return { kind: "openapi", title: isObj(value.info) ? value.info.title : undefined, operations };
  }
  return value.format === "melaio.notebook" ? { kind: "notebook", title: value.name } : undefined;
}

// ---- The tree (sections 4 and 5)

interface Item { node: TreeNode; name: string; hidden: boolean; explicitSlug: boolean; prefix: number; natural: string[] }
interface Contents { file?: File; page?: Page; children: TreeNode[] }
interface Found { entries: Map<string, Entry>; operations: Map<string, Set<string>>; names: FolderIndex["names"] }

/** An item from its name and what its page or document says. Its slug is not yet made unique. */
function makeItem(kind: NodeKind, name: string, path: string, stem: string, title: unknown, keys: StandardKeys): Item {
  const { prefix, rest } = splitPrefix(stem);
  const shown = typeof title === "string" && title.trim() ? title : humanize(stem);
  return {
    node: { kind, path, slug: slugify(keys.slug ?? rest), title: shown, order: keys.order ?? null },
    name,
    hidden: keys.hidden === true,
    explicitSlug: keys.slug !== undefined,
    prefix: prefix ?? Infinity,
    natural: naturalKey(shown),
  };
}

const byNumber = (a: number, b: number): number => (a === b ? 0 : a - b);

/** The order of a folder's items (rule 4.5). */
const byPlace = (a: Item, b: Item): number =>
  byNumber(a.node.order ?? Infinity, b.node.order ?? Infinity) ||
  byNumber(a.prefix, b.prefix) ||
  byNaturalOrder(a.natural, b.natural) ||
  byCodePoint(a.name, b.name);

/** Makes the slugs of a folder's items unique, hidden ones included (rule 5.3). */
function makeSlugsUnique(items: Item[]): void {
  const taken = new Set<string>();
  const inTurn = [...items].sort((a, b) => Number(b.explicitSlug) - Number(a.explicitSlug) || byCodePoint(a.name, b.name));
  for (const { node } of inTurn) {
    const base = node.slug;
    for (let n = 2; taken.has(node.slug); n++) node.slug = `${base}-${n}`;
    taken.add(node.slug);
  }
}

/** A folder's page: `index.md`, else `README.md`, in any letter case (rule 4.1). */
function pageFileOf(dir: Dir): File | undefined {
  const named = (name: string): File | undefined =>
    dir.files.filter((f) => f.name.toLowerCase() === name).sort((a, b) => byCodePoint(a.name, b.name))[0];
  return named("index.md") ?? named("readme.md");
}

/** A folder's page and its visible items in order. What it has, hidden items and assets too, is added to `found`. */
function contentsOf(dir: Dir, found: Found): Contents {
  found.names.set(dir.path, dir.names);
  const pageFile = pageFileOf(dir);
  const items: Item[] = [];
  for (const file of dir.files) {
    const { name, path } = file;
    if (file === pageFile || name === GROUP) continue;
    if (PAGE.test(name)) {
      const page = parsePage(file.text);
      items.push(makeItem("page", name, path, name.replace(PAGE, ""), page.title, page.keys));
      found.entries.set(path, { kind: "page", path, headings: page.headings });
      continue;
    }
    const doc = DOCUMENT.test(name) ? parseDoc(file) : undefined;
    if (doc) items.push(makeItem(doc.kind, name, path, name.replace(DOCUMENT, ""), doc.title, {}));
    if (doc?.operations) found.operations.set(path, doc.operations);
    found.entries.set(path, { kind: doc?.kind ?? "asset", path });
  }
  for (const sub of dir.dirs) {
    const item = folderItem(sub, found);
    if (item) items.push(item);
  }
  makeSlugsUnique(items);
  const children = items.filter((i) => !i.hidden).sort(byPlace).map((i) => i.node);
  return pageFile ? { file: pageFile, page: parsePage(pageFile.text), children } : { children };
}

/** A folder as an item; undefined when it holds nothing that is in the tree (rule 1.5). */
function folderItem(dir: Dir, found: Found): Item | undefined {
  const { file, page, children } = contentsOf(dir, found);
  if (!page && !children.length) return undefined;

  let title = page?.title;
  let keys = page?.keys ?? {};
  const group = page ? undefined : dir.files.find((f) => f.name === GROUP);
  if (group) {
    // The deprecated alias gives a title and an order, nothing else (rule 4.7).
    const { keys: old } = parseFrontmatter(group.text);
    title = old.title;
    keys = old.order === undefined ? {} : { order: old.order };
  }

  const item = makeItem("folder", dir.name, dir.path, dir.name, title, keys);
  if (file) item.node.page = file.path;
  item.node.children = children;
  addFolder(found, dir.path, file, page);
  return item;
}

/** Makes a folder, and its page, lead to the folder (rule 6.2). */
function addFolder(found: Found, path: string, file?: File, page?: Page): void {
  const entry: Entry = { kind: "folder", path, ...(page ? { headings: page.headings } : {}) };
  found.entries.set(path, entry);
  if (file) found.entries.set(file.path, entry);
}

const nodesOf = (nodes: TreeNode[]): TreeNode[] => nodes.flatMap((n) => [n, ...nodesOf(n.children ?? [])]);

/**
 * The folder that holds the docs of `dir`, which its manifest may move (rule 1.7); the paths of the tree are relative to
 * it. `opened` and `root` are real paths. It throws as `readFolder` does.
 */
export async function docsRoot(dir: string): Promise<{ opened: string; root: string; manifest: Manifest }> {
  const opened = await realpath(dir);
  const manifest = await readManifest(opened);
  let root = opened;
  if (manifest.root) {
    try {
      root = await realpath(join(opened, manifest.root));
    } catch (cause) {
      throw new OdfError(`odf.json: the root \`${manifest.root}\` is not there`, { cause });
    }
    if (!isInside(opened, root)) throw new OdfError(`odf.json: the root \`${manifest.root}\` leads outside the folder`);
  }
  return { opened, root, manifest };
}

/**
 * Reads the folder `dir` into its ODF tree. It throws an `OdfError` when the folder's `odf.json` is not a version 1
 * manifest or names a root outside the folder. Pass the tree to `resolveLink` to resolve the links of its pages.
 */
export async function readFolder(dir: string): Promise<Tree> {
  const { opened, root, manifest } = await docsRoot(dir);

  const globs = manifest.ignore.map(globTest);
  const ignored = (name: string, path: string): boolean =>
    (root === opened && path === "odf.json") || globs.some((matches) => matches(name, path));
  const files = await scan(root, root, "", "", [], ignored);
  await readTexts(files);

  const found: Found = { entries: new Map(), operations: new Map(), names: new Map() };
  const { file, page, children } = contentsOf(files, found);
  addFolder(found, "", file, page);

  // `hidden: true` on a folder's page hides the folder and everything in it (rule 2.6), the root too.
  const hidden = page?.keys.hidden === true;
  const title = manifest.title ?? (hidden ? undefined : page?.title);
  const tree: Tree = {
    odf: 1,
    ...(title === undefined ? {} : { title }),
    ...(file && !hidden ? { page: file.path } : {}),
    children: hidden ? [] : children,
  };
  const apis: FolderIndex["apis"] = nodesOf(tree.children).flatMap(({ path }) => {
    const operations = found.operations.get(path);
    return operations ? [{ path, operations }] : [];
  });
  return keepIndex(tree, { entries: found.entries, apis, names: found.names });
}
