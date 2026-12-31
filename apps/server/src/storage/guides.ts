// Guides (US-H2.1): hand-written Markdown pages, `$HUB_DATA_DIR/<workspace>/guides/<folder…>/<slug>.md`, each with a
// frontmatter `title` and an optional `order` (AC1). Folders are the sidebar's groups, nested to any depth; a folder's
// optional `_group.md` gives its group a title and an order. A save checks the version as a notebook's does
// (US-H1.2/AC5). Who saved each page last, and when, is kept beside the pages in `.beepost-hub/editors.json` (ODF tool
// state, never a page; US-H7.5: listed in `.git/info/exclude`, so a git source never commits it), so the database schema
// stays as it is. An `.editors.json` of before US-H7.5 is still read, and goes on the next write.
// US-H7.3: the folder is read by the Open Docs Folder standard (packages/odf): titles, order, folder pages, slugs and
// links. A guide's path is its file's path from the docs root, without `.md`.
// US-H7.4: images and files next to the pages are served from the same folder, and new ones go where ODF names them.
// US-H7.7: on a workspace with a git repo, each write names what it changed (GitChange) for the commit and push that
// git/source.ts makes in the same turn of the workspace's git queue.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, rm, rmdir, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { and, eq } from "drizzle-orm";
import { headingIds, notebookSchema } from "@beepost-hub/format";
import {
  assetPath, docsRoot, folderPage, headingsOf, humanize, newFolderPath, newPagePath, OdfError, parseFrontmatter, readFolder, relativeLink,
  resolveLink, setFrontmatter, slugify, type Tree, type TreeNode,
} from "@beepost-hub/odf";
import type { Principal } from "../auth/service";
import type { Database } from "../db";
import { HubError } from "./errors";
import { exists, Locks, readIfExists, versionOf, writeAtomic } from "./files";
import { checkName, GUIDES_DIR, inside, isGuideName, isName, TRASH_DIR } from "./paths";
import { freedName, tagOf } from "./store";

/** A folder's group settings (title, order): a page that is never listed. */
export const GROUP_FILE = "_group";
/** US-H7.5: ODF tool state (spec H7 NFR "Files, not a CMS"); OLD_EDITORS: the file of before, read until the next write. */
const EDITORS = ".beepost-hub/editors.json";
const OLD_EDITORS = ".editors.json";
/** US-H7.2: the longest file name a new guide gets from its title; with `-2` and `.md` it is still a name (./paths). */
const MAX_SLUG = 56;
/** US-H4.6: a trashed guide's file in its folder of the trash, beside an EDITORS file with its last editor. */
const TRASHED_GUIDE = "guide.md";

/**
 * slug: ODF's (US-H7.3), unique in its folder; a public URL may have its own instead (./slugs). editable: false where a
 * folder's editors leave the caller out (UC-004, ./editors).
 */
export interface GuidePage { kind: "page"; path: string; title: string; slug: string; order?: number; editable?: false }
/** page: the path of the folder's own page (its index.md or README.md), which is not among its children. */
export interface GuideGroup { kind: "group"; path: string; title: string; slug: string; order?: number; page?: string; editable?: false; children: GuideNode[] }
export type GuideNode = GuidePage | GuideGroup;
/**
 * US-H7.3/AC5 (API-GUIDE-LINKS): where a link leads: a guide page, at one of its heading anchors, or an operation, whose
 * `path` is its OpenAPI file in the guides folder.
 */
export type GuideLink = { kind: "page"; path: string; anchor?: string } | { kind: "operation"; path: string };
export interface GuideRead {
  path: string;
  title: string;
  order?: number;
  /** The Markdown after the frontmatter: what the page shows. */
  body: string;
  /** The whole file, frontmatter included: what an edit is made on. */
  text: string;
  version: string;
  updatedAt: string;
  updatedBy: { email: string; name: string } | null;
}
/**
 * US-H7.7: what a write changed, for its commit (git/source.ts): `docs: <verb> <path>`. files: the absolute paths of the
 * files or folders it touched (a move: from, then to); page: a save's guide path and the text sent, answered beside the
 * remote's on a conflict (AC3).
 */
export interface GitChange {
  verb: "add" | "update" | "move" | "delete" | "restore";
  files: string[];
  user?: string;
  page?: { path: string; text: string };
}
/** US-H7.7: what became of a write's commit: none (nothing changed), pushed, or kept with the push's error (AC4). */
export interface GitResult { commit: string | null; pushed: boolean; error?: string }
/** git: on a workspace with a git repo (US-H7.7). */
export interface GuideWrite { path: string; title: string; version: string; created: boolean; git?: GitResult }
/** US-H5.2 (API-GUIDE-MOVE): what moved. */
export interface GuideMove { kind: "page" | "folder"; from: string; to: string; git?: GitResult }
/** US-H7.4 (API-GUIDE-ASSET): a file next to the pages, its content type and its version (ETag). */
export interface GuideAsset { path: string; type: string; bytes: Buffer; version: string }
/** US-H4.6: moves a page's own audience and slug from one guide path to another: all of them, or none when it throws. */
export type MoveSettings = (from: string, to: string) => Promise<void>;
/** AC7: an endpoint an `api:METHOD /path` link may name, from one of the workspace's request notebooks. */
export interface Endpoint { method: string; path: string; name: string; collection: string; file: string }
interface Editor { by: string; at: string }

/** What a page says of itself: its title is the frontmatter's, else its first `# ` heading; undefined for neither. */
function pageMeta(text: string): { title?: string; order?: number; body: string } {
  const { keys, bodyStart } = parseFrontmatter(text);
  const body = text.slice(bodyStart);
  return { title: keys.title ?? headingsOf(body).find((h) => h.depth === 1)?.text, order: keys.order, body };
}

const withOrder = (order?: number) => (order === undefined ? {} : { order });

async function isA(abs: string, what: "file" | "dir"): Promise<boolean> {
  try {
    const s = await stat(abs);
    return what === "file" ? s.isFile() : s.isDirectory();
  } catch {
    return false;
  }
}

const PAGE = /\.md$/i;
/** A page's file as a guide path. */
const pathOf = (file: string): string => file.replace(PAGE, "");
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
/** The folder a path is in; "" is the top. */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "ENOENT";
/** A folder ODF refuses to read (its odf.json) answers 422 with the reason. */
const asHub = (e: unknown): unknown => (e instanceof OdfError ? new HubError(422, e.message) : e);

/** A guide's path in the URL: `/`-separated names without `.md`, compared in Unicode NFC as ODF does (US-H7.3/AC4). */
export function guidePath(path: unknown): string {
  if (typeof path !== "string" || !path) throw new HubError(400, "a guide path is required");
  const parts = pathOf(path.normalize("NFC")).split("/");
  if (path.length > 1024 || !parts.every(isGuideName) || parts.slice(0, -1).includes("node_modules")) {
    throw new HubError(400, "a guide path is /-separated names of at most 200 bytes, none starting with '.' and no folder node_modules");
  }
  return parts.join("/");
}

// The ODF tree as guides (US-H7.3/AC1)

/** Pages and folders; OpenAPI files and notebooks in the folder are not guides. */
function nodesIn(nodes: TreeNode[]): GuideNode[] {
  return nodes.flatMap((n): GuideNode[] => {
    const { title, slug } = n;
    const order = withOrder(n.order ?? undefined);
    if (n.kind === "page") return [{ kind: "page", path: pathOf(n.path), title, slug, ...order }];
    if (n.kind !== "folder") return [];
    return [{ kind: "group", path: n.path, title, slug, ...order, ...(n.page === undefined ? {} : { page: pathOf(n.page) }), children: nodesIn(n.children ?? []) }];
  });
}

/** AC3: the root's page comes first. */
function guideNodes(tree: Tree): GuideNode[] {
  const rest = nodesIn(tree.children);
  if (tree.page === undefined) return rest;
  const path = pathOf(tree.page);
  return [{ kind: "page", path, title: tree.title ?? humanize(path), slug: slugify(path) }, ...rest];
}

/** Every page of the tree in its order, a folder's own page before the folder's items. */
export function pagesOf(nodes: GuideNode[]): GuidePage[] {
  return nodes.flatMap((n): GuidePage[] => {
    if (n.kind === "page") return [n];
    const own: GuidePage[] = n.page === undefined ? [] : [{ kind: "page", path: n.page, title: n.title, slug: n.slug }];
    return [...own, ...pagesOf(n.children)];
  });
}

// Images and files next to the pages (US-H7.4)

/** AC1: the files the hub serves next to the pages (API-GUIDE-ASSET), by extension, with their content type. */
export const ASSET_TYPES: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf",
};

/** The content type of a file the hub serves, by its extension in any letter case; undefined for any other file. */
export function assetTypeOf(name: string): string | undefined {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return Object.hasOwn(ASSET_TYPES, ext) ? ASSET_TYPES[ext] : undefined;
}

/**
 * AC3: an asset's path from the docs root as `/`-separated names in NFC. An absolute path, a `.` or `..` segment, an empty
 * or hidden name, a backslash or NUL answers 400: no text a request sends leads out of the folder.
 */
export function guideAssetPath(path: unknown): string {
  if (typeof path !== "string" || !path) throw new HubError(400, "an asset path is required");
  if (/^[\\/]/.test(path) || /^[A-Za-z]:/.test(path)) throw new HubError(400, "an asset path is relative to the guides folder");
  const parts = path.normalize("NFC").split("/");
  if (path.length > 1024 || path.includes("\\") || !parts.every(isGuideName) || parts.slice(0, -1).includes("node_modules")) {
    throw new HubError(400, "an asset path is /-separated names in the guides folder: no '.' or '..' segment, none starting with '.'");
  }
  return parts.join("/");
}

/**
 * AC4: the folder whose readers read asset `path`: its own folder, else the nearest one above it that holds pages (an
 * `img/` or `assets/` folder holds none); "" is the root.
 */
export function assetFolderOf(nodes: GuideNode[], path: string): string {
  const pages = pagesOf(nodes).map((p) => p.path);
  for (let at = folderOf(path); at; at = folderOf(at)) {
    if (pages.some((p) => p.startsWith(`${at}/`))) return at;
  }
  return "";
}

// Guide paths on disk: a name there may be in another Unicode form, and `.md` in any letter case

async function entryIn(dir: string, matches: (name: string) => boolean): Promise<string | undefined> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.find((n) => matches(n.normalize("NFC")));
}

async function onDisk(docs: string, rel: string): Promise<string> {
  let at = docs;
  for (const part of rel ? rel.split("/") : []) {
    const own = join(at, part);
    at = (await exists(own)) ? own : join(at, (await entryIn(at, (n) => n === part)) ?? part);
  }
  return at;
}

async function pageFile(docs: string, rel: string): Promise<string> {
  const dir = await onDisk(docs, folderOf(rel));
  const own = join(dir, `${nameOf(rel)}.md`);
  if (await exists(own)) return own;
  const found = await entryIn(dir, (n) => PAGE.test(n) && pathOf(n) === nameOf(rel));
  return found ? join(dir, found) : own;
}

/**
 * The file or folder of guide path `rel` in the docs root, there or not. Nothing a path names leaves the root: not by
 * its text, and not by a symbolic link (404, as ODF ignores such a link).
 */
async function locate(docs: string, rel: string, kind: "page" | "folder"): Promise<string> {
  inside(docs, kind === "page" ? `${rel}.md` : rel);
  const abs = kind === "page" ? await pageFile(docs, rel) : await onDisk(docs, rel);
  // The nearest part that exists says where the rest is.
  for (let at = abs; at !== docs; at = dirname(at)) {
    const real = await realpath(at).catch(() => undefined);
    if (!real) continue;
    const back = relative(docs, real);
    if (back === ".." || back.startsWith(`..${sep}`) || isAbsolute(back)) throw new HubError(404, `no guide ${rel}`);
    break;
  }
  return abs;
}

/** The file name of a folder's own page: its index.md, else its README.md, in any letter case. */
async function pageNameIn(dir: string): Promise<string | undefined> {
  const names = (await readdir(dir).catch(() => [] as string[])).sort();
  return ["index.md", "readme.md"].map((want) => names.find((n) => n.toLowerCase() === want)).find(Boolean);
}

async function isFolderPage(abs: string): Promise<boolean> {
  const name = basename(abs).toLowerCase();
  return /^(index|readme)\.md$/.test(name) && (await pageNameIn(dirname(abs)))?.toLowerCase() === name;
}

/** The title of page `rel`; a folder's page that gives none is named after its folder, never `Index` (US-H7.3/AC3). */
async function titleOf(rel: string, abs: string, own: string | undefined, rootTitle: string | undefined): Promise<string> {
  const folder = folderOf(rel);
  if (!folder && rootTitle && (await isFolderPage(abs))) return rootTitle;
  return own ?? humanize(folder && (await isFolderPage(abs)) ? nameOf(folder) : nameOf(rel));
}

/** A request's URL as an endpoint path: `{{baseUrl}}/v1/carts/` or `https://api.test/v1/carts?x=1` → `/v1/carts`. */
export function endpointPath(url: string): string | undefined {
  let u = url.trim().replace(/^\{\{[^}]*\}\}/, "").replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "");
  u = u.split(/[?#]/)[0]!;
  if (!u.startsWith("/")) return undefined;
  return u.length > 1 ? u.replace(/\/+$/, "") || "/" : u;
}

function requestOf(bytes: Buffer): { method: string; url: string } | undefined {
  try {
    const nb = notebookSchema.parse(JSON.parse(bytes.toString("utf8")));
    const d = nb.cells.find((c) => c.kind === "beepost")?.data as Record<string, unknown> | undefined;
    return d && typeof d.method === "string" && typeof d.url === "string" ? { method: d.method, url: d.url } : undefined;
  } catch {
    return undefined;
  }
}

export class GuideStore {
  private readonly locks = new Locks();
  /**
   * US-H7.5: the folder of the workspace's git source its docs are in, `/`-separated (git/source.ts sets it); undefined:
   * the whole guides folder.
   */
  docsFolder: (ws: string) => Promise<string | undefined> = async () => undefined;
  /**
   * US-H7.6/AC4 (spec H7 NFR "One writer"): runs a write of workspace `ws`; git/source.ts makes it wait in the workspace's
   * git queue while a repo is attached, so a save never runs during a pull. US-H7.7: `change` names what the write changed,
   * which is then committed and pushed (AC1); the answer gets its GitResult as `git`.
   */
  gitWork: <T>(ws: string, task: () => Promise<T>, change?: (out: T) => GitChange | undefined) => Promise<T> = (_ws, task) => task();

  /** UC-004: refuses (403) a write of page or folder `path` by someone its editors leave out; app.ts sets it to ./editors' check. */
  checkEdit: (who: Principal, ws: string, path: string, kind?: "page" | "folder") => Promise<void> = async () => undefined;

  constructor(readonly database: Database, readonly dataDir: string, readonly maxBytes: number) {}

  private get db() { return this.database.db; }
  private get t() { return this.database.t; }

  /** AC1 (API-GUIDE-TREE): the workspace's guides as groups (folders) and pages, as ODF reads the folder (US-H7.3). */
  async tree(ws: unknown): Promise<GuideNode[]> {
    const tree = await this.read(await this.root(ws));
    return tree ? guideNodes(tree) : [];
  }

  /**
   * US-H7.3/AC5 (API-GUIDE-LINKS): where each of `hrefs`, as written in page `page`, leads by ODF's `resolveLink`. A folder
   * opens its own page, else the first page in it. Only pages that `reads` allows are answered; a link that leads to
   * nothing, or to a file that is not a page, is left out.
   */
  async links(ws: unknown, page: unknown, hrefs: string[], reads: (path: string) => Promise<boolean>): Promise<Record<string, GuideLink>> {
    const { root, docs, rel, abs } = await this.target(ws, page);
    if (!(await isA(abs, "file"))) throw new HubError(404, `no guide ${rel}`);
    const tree = await this.read(root);
    if (!tree) return {};
    const from = relative(docs, abs).split(sep).join("/");
    const pages = pagesOf(guideNodes(tree)).map((p) => p.path);
    const out = new Map<string, GuideLink>();
    for (const href of new Set(hrefs)) {
      const to = resolveLink(tree, from, href);
      if (!to) continue;
      if (to.kind === "operation") {
        out.set(href, { kind: "operation", path: to.path });
        continue;
      }
      if (to.kind !== "page" && to.kind !== "folder") continue;
      const own = to.kind === "page" ? pathOf(to.path) : await this.pageOfFolder(docs, to.path);
      const inIt = to.kind === "page" ? [] : pages.filter((p) => !to.path || p.startsWith(`${to.path}/`));
      for (const path of [...(own === undefined ? [] : [own]), ...inIt]) {
        if (!(await reads(path))) continue;
        const anchor = path === own ? await this.anchorOf(docs, path, href, to.heading) : undefined;
        out.set(href, { kind: "page", path, ...(anchor ? { anchor } : {}) });
        break;
      }
    }
    return Object.fromEntries(out);
  }

  /**
   * API-PUBLIC-ASSET: which of `hrefs`, as written in page `page`, lead to a file the hub serves (ASSET_TYPES), with its
   * path from the docs root.
   */
  async assetLinks(ws: unknown, page: unknown, hrefs: string[]): Promise<Record<string, string>> {
    const { root, docs, rel, abs } = await this.target(ws, page);
    if (!(await isA(abs, "file"))) throw new HubError(404, `no guide ${rel}`);
    const tree = await this.read(root);
    if (!tree) return {};
    const from = relative(docs, abs).split(sep).join("/");
    return Object.fromEntries(hrefs.flatMap((href): [string, string][] => {
      const to = resolveLink(tree, from, href);
      return to?.kind === "asset" && assetTypeOf(to.path) ? [[href, to.path]] : [];
    }));
  }

  /**
   * US-H9.2/AC1 (API-LINK-REPORT): each page's links, as `extract` reads them from its file, that lead to nothing by ODF's
   * resolveLink: no page, folder, asset or OpenAPI operation in the docs. The folder is read once.
   */
  async deadLinks(ws: unknown, extract: (markdown: string) => string[]): Promise<{ checked: number; pages: { path: string; title: string; links: string[] }[] }> {
    const at = await this.folder(ws);
    const tree = await this.read(at.root);
    if (!tree) return { checked: 0, pages: [] };
    const pages = pagesOf(guideNodes(tree));
    const out: { path: string; title: string; links: string[] }[] = [];
    for (const p of pages) {
      let abs: string;
      try {
        abs = await locate(at.docs, p.path, "page");
      } catch {
        continue;
      }
      const text = await readFile(abs, "utf8");
      const from = relative(at.docs, abs).split(sep).join("/");
      const links = [...new Set(extract(text))].filter((href) => resolveLink(tree, from, href) === null);
      if (links.length) out.push({ path: p.path, title: p.title, links });
    }
    return { checked: pages.length, pages: out };
  }

  /** API-GUIDE-GET: the page, its version, and who saved it last and when (else the file's time). */
  async get(ws: unknown, path: unknown): Promise<GuideRead> {
    const { root, rel, abs, title } = await this.target(ws, path);
    const bytes = await readIfExists(abs);
    if (!bytes) throw new HubError(404, `no guide ${rel}`);
    const text = bytes.toString("utf8");
    const m = pageMeta(text);
    const edit = await this.editorOf(root, rel);
    return {
      path: rel,
      title: await titleOf(rel, abs, m.title, title),
      ...withOrder(m.order),
      body: m.body,
      text,
      version: versionOf(bytes),
      updatedAt: edit?.at ?? (await stat(abs)).mtime.toISOString(),
      updatedBy: edit ? await this.user(edit.by) : null,
    };
  }

  /**
   * US-H7.4/AC1, AC3 (API-GUIDE-ASSET): the file at `path` from the docs root, of a type of ASSET_TYPES (404 for any
   * other); 400 for a path, or a symbolic link, that leads out of the folder.
   */
  async asset(ws: unknown, path: unknown): Promise<GuideAsset> {
    const rel = guideAssetPath(path);
    const { docs } = await this.folder(ws);
    const type = assetTypeOf(rel);
    if (!type) throw new HubError(404, `no asset ${rel}: the hub serves ${Object.keys(ASSET_TYPES).join(", ")} files only`);
    const real = await realpath(await onDisk(docs, rel)).catch(() => undefined);
    if (!real) throw new HubError(404, `no asset ${rel}`);
    await this.within(docs, real, rel);
    if (!(await isA(real, "file"))) throw new HubError(404, `no asset ${rel}`);
    const bytes = await readFile(real);
    return { path: rel, type, bytes, version: versionOf(bytes) };
  }

  /**
   * US-H7.4/AC5 (API-GUIDE-ASSET-UPLOAD): a pasted or dropped file, written next to page `page` where ODF's assetPath names
   * it (`assets/<name>`, `-2` and so on when the name is taken). Answers its path and the link to write in the page.
   */
  async addAsset(ws: unknown, page: unknown, name: unknown, bytes: Buffer, who: Principal): Promise<{ path: string; link: string; git?: GitResult }> {
    if (typeof name !== "string" || !name.trim()) throw new HubError(400, "name, the file's name, is required");
    const fileName: string = name;
    if (!assetTypeOf(fileName)) throw new HubError(415, `only ${Object.keys(ASSET_TYPES).join(", ")} files go next to the pages`);
    const { root, docs, rel, abs } = await this.target(ws, page);
    if (!(await isA(abs, "file"))) throw new HubError(404, `no guide ${rel}`);
    const from = relative(docs, abs).split(sep).join("/");
    return this.writeIn(ws, `move:${root}`, async () => {
      let path: string;
      try {
        path = guideAssetPath(assetPath(await readFolder(root), from, fileName));
      } catch (e) {
        throw asHub(e);
      }
      const file = join(docs, ...path.split("/"));
      await mkdir(dirname(file), { recursive: true });
      await this.within(docs, await realpath(dirname(file)), path);
      if (await exists(file)) throw new HubError(409, `${path} already exists`);
      await writeAtomic(file, bytes);
      return { path, link: relativeLink(from, path) } as { path: string; link: string; git?: GitResult };
    }, (out) => ({ verb: "add", files: [join(docs, ...out.path.split("/"))], user: who.user.id }), { who, path: rel });
  }

  /**
   * AC5 (API-GUIDE-SAVE): written only when `ifMatch` is the current version (409 otherwise, the file left as it is);
   * `If-None-Match: *` creates a new guide (409 when it exists). The text needs a title, in its frontmatter or as a `# `
   * heading (422); a page that never had one, as a repo may hold, is saved without (US-H7.3). who: the caller, whom the
   * folder's editors may leave out (403, UC-004).
   */
  async save(ws: unknown, path: unknown, text: string, opts: { ifMatch?: string; ifNoneMatch?: string; who?: Principal }): Promise<GuideWrite> {
    const user = opts.who?.user.id;
    const { root, rel, abs, title: rootTitle } = await this.target(ws, path);
    const bytes = Buffer.from(text, "utf8");
    if (bytes.length > this.maxBytes) throw new HubError(413, `a guide is at most ${this.maxBytes} bytes`);
    const own = pageMeta(text).title;
    const untitled = () => new HubError(422, "a guide needs a title: a frontmatter that has one (---, title: …, ---) or a # heading");
    const create = opts.ifNoneMatch?.trim() === "*";
    if (create && !own) throw untitled();
    const expected = tagOf(opts.ifMatch);
    if (!create && !expected) throw new HubError(428, "send If-Match with the guide's version, or If-None-Match: * to create it");
    const out = await this.writeIn(ws, abs, async (): Promise<GuideWrite> => {
      const current = await readIfExists(abs);
      if (create) {
        if (current) throw new HubError(409, `${rel} already exists: save it with its version instead`, { version: versionOf(current) });
      } else {
        if (!current) throw new HubError(404, `no guide ${rel}`);
        const version = versionOf(current);
        if (version !== expected) throw new HubError(409, `${rel} has changed since version ${expected}`, { version });
        if (!own && pageMeta(current.toString("utf8")).title) throw untitled();
      }
      await writeAtomic(abs, bytes);
      if (user) await this.setEditor(root, rel, { by: user, at: new Date().toISOString() });
      return { path: rel, title: await titleOf(rel, abs, own, rootTitle), version: versionOf(bytes), created: create };
    }, (w) => ({ verb: w.created ? "add" : "update", files: [abs], user, page: { path: rel, text } }), { who: opts.who, path: rel });
    // US-H7.7/AC2: a rebase on the remote's commits may have changed the file: its version is the one on disk now.
    if (out.git) {
      const now = await readIfExists(abs);
      if (now) out.version = versionOf(now);
    }
    return out;
  }

  /**
   * US-H7.2/AC4 (API-GUIDE-CREATE): a new page titled `title` in the folder `parent` ("" is the top), or a new folder with
   * its `index.md`; ODF names the file after the title. Answers the page that was written.
   */
  async create(ws: unknown, input: { kind?: unknown; parent?: unknown; title?: unknown }, who?: Principal): Promise<GuideWrite> {
    const { kind } = input;
    if (kind !== "page" && kind !== "folder") throw new HubError(400, "kind is page or folder");
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title || /[\r\n]/.test(title)) throw new HubError(400, "a title of one line is required");
    const parent = input.parent === undefined || input.parent === "" ? "" : guidePath(input.parent);
    const root = await this.root(ws);
    await mkdir(root, { recursive: true });
    return this.writeIn(ws, `move:${root}`, async () => {
      const { docs } = await this.folder(ws);
      if (parent && !(await isA(await locate(docs, parent, "folder"), "dir"))) throw new HubError(404, `no folder ${parent}`);
      const named = slugify(title).slice(0, MAX_SLUG);
      if (!isName(named)) throw new HubError(422, "the file is named after the title, which needs letters a-z or digits for that: create it with such a title, then change the title");
      let path: string;
      try {
        const tree = await readFolder(root);
        path = kind === "page" ? newPagePath(tree, parent, named) : `${newFolderPath(tree, parent, named)}/index.md`;
      } catch (e) {
        if (e instanceof OdfError) throw new HubError(422, e.message);
        throw e;
      }
      const text = kind === "page" ? setFrontmatter("", { title }) : folderPage({ title });
      return this.save(ws, path, text, { ifNoneMatch: "*", who });
    });
  }

  /**
   * US-H7.2/AC5 (API-GUIDE-DELETE): the page of an empty folder, to trash before `removeFolder`; undefined when it has
   * none. A folder is empty when it holds nothing but its own page and a `_group.md`; 409 otherwise. 403 when `who` may not
   * delete the folder, before its page goes (UC-004).
   */
  async emptyFolder(ws: unknown, path: unknown, who: Principal): Promise<{ path: string; version: string } | undefined> {
    const rel = guidePath(path);
    await this.checkEdit(who, checkName("workspace", ws), rel, "folder");
    const dir = await locate((await this.folder(ws)).docs, rel, "folder");
    const names = await readdir(dir);
    const page = await pageNameIn(dir);
    const other = names.find((n) => n !== page && n !== `${GROUP_FILE}.md`);
    if (other) throw new HubError(409, `${rel} is not empty: it holds ${other}`);
    const bytes = page ? await readIfExists(join(dir, page)) : undefined;
    return page && bytes ? { path: `${rel}/${pathOf(page)}`, version: versionOf(bytes) } : undefined;
  }

  /** US-H7.2/AC5: removes a folder `emptyFolder` checked, once its page is in the trash; 409 when a file came meanwhile. */
  async removeFolder(ws: unknown, path: unknown, who: Principal): Promise<void> {
    const rel = guidePath(path);
    const { root, docs } = await this.folder(ws);
    const dir = await locate(docs, rel, "folder");
    await this.writeIn(ws, `move:${root}`, async () => {
      await rm(join(dir, `${GROUP_FILE}.md`), { force: true });
      try {
        await rmdir(dir);
      } catch (e) {
        const { code } = e as NodeJS.ErrnoException;
        if (code === "ENOTEMPTY" || code === "EEXIST") throw new HubError(409, `${rel} is not empty`);
        if (code !== "ENOENT") throw e;
      }
    }, () => ({ verb: "delete", files: [dir], user: who.user.id }), { who, path: rel, kind: "folder" });
  }

  /**
   * US-H5.2 (API-GUIDE-MOVE): whether `path` is a page or a folder (a page when both exist); 404 for neither. `only`
   * (US-H7.2): the kind that is meant, 404 when there is none of it.
   */
  async kindOf(ws: unknown, path: unknown, only?: "page" | "folder"): Promise<"page" | "folder"> {
    const rel = guidePath(path);
    const { docs } = await this.folder(ws);
    if (only !== "folder" && (await isA(await locate(docs, rel, "page"), "file"))) return "page";
    if (only !== "page" && (await isA(await locate(docs, rel, "folder"), "dir"))) return "folder";
    throw new HubError(404, `no ${only === "page" ? "guide" : only ?? "guide or folder"} ${rel}`);
  }

  /**
   * US-H5.2 (API-GUIDE-MOVE): renames or moves a page, or a folder with everything in it; 409 when `to` is taken. Last
   * editors follow. `hooks.before` runs once the move is checked and before the files move (the audiences go first);
   * `hooks.failed` when moving the files fails. who: 403 unless they may edit at both ends (UC-004/E2).
   */
  async move(ws: unknown, fromIn: unknown, toIn: unknown, who: Principal, hooks: { kind?: "page" | "folder"; before?(kind: "page" | "folder"): Promise<void>; failed?(kind: "page" | "folder"): Promise<void> } = {}): Promise<GuideMove> {
    const from = guidePath(fromIn);
    const to = guidePath(toIn);
    if (from === to) throw new HubError(400, "from and to are the same path");
    if ([from, to].some((p) => p.split("/").pop() === GROUP_FILE)) throw new HubError(400, `${GROUP_FILE} holds a folder's settings: move the folder instead`);
    const kind = await this.kindOf(ws, from, hooks.kind);
    if (kind === "folder" && to.startsWith(`${from}/`)) throw new HubError(400, "a folder can't move into itself");
    const { root, docs } = await this.folder(ws);
    const src = await locate(docs, from, kind);
    const dst = await locate(docs, to, kind);
    return this.writeIn(ws, `move:${root}`, async () => {
      if ((await isA(dst, "file")) || (await isA(dst, "dir"))) throw new HubError(409, `${to} already exists`);
      await hooks.before?.(kind);
      try {
        await mkdir(dirname(dst), { recursive: true });
        await rename(src, dst);
      } catch (e) {
        await hooks.failed?.(kind);
        throw e;
      }
      await this.locks.run(`editors:${root}`, async () => {
        const all = await this.editors(root);
        let changed = false;
        for (const key of Object.keys(all)) {
          const next = kind === "page" ? (key === from ? to : undefined) : key.startsWith(`${from}/`) ? `${to}${key.slice(from.length)}` : undefined;
          if (next === undefined) continue;
          all[next] = all[key]!;
          delete all[key];
          changed = true;
        }
        if (changed) await this.writeEditors(root, all);
      });
      return { kind, from, to } as GuideMove;
    }, () => ({ verb: "move", files: [src, dst], user: who.user.id }), { who, path: from, to, kind });
  }

  /**
   * US-H4.6/AC1 (API-GUIDE-DELETE, delete_guide): the page moves to .trash/<id>, only when `ifMatch` is its current version
   * (409 otherwise, nothing moved). Its own audience and slug wait under `~<id>`, so a new page at the path doesn't get
   * them; they leave after the file, so the page never shows under its folder's audience. who: the caller, whom the folder's
   * editors may leave out (403, UC-004); the hub's own delete (attaching a source) names a `user` instead.
   */
  async trash(ws: unknown, path: unknown, opts: { ifMatch?: string; user?: string; who?: Principal }, settings: MoveSettings): Promise<{ id: string; path: string }> {
    const user = opts.who?.user.id ?? opts.user;
    const { root, rel, abs } = await this.target(ws, path);
    const expected = tagOf(opts.ifMatch);
    if (!expected) throw new HubError(428, "send If-Match with the guide's version");
    const workspaceId = await this.workspaceId(checkName("workspace", ws));
    return this.writeIn(ws, `move:${root}`, () => this.locks.run(abs, async () => {
      const current = await readIfExists(abs);
      if (!current) throw new HubError(404, `no guide ${rel}`);
      const version = versionOf(current);
      if (version !== expected) throw new HubError(409, `${rel} has changed since version ${expected}`, { version });
      const id = randomUUID();
      const dir = join(this.dataDir, TRASH_DIR, id);
      const kept = join(dir, TRASHED_GUIDE);
      const edit = await this.editorOf(root, rel);
      await mkdir(dir, { recursive: true });
      try {
        if (edit) await writeAtomic(join(dir, EDITORS), Buffer.from(`${JSON.stringify({ [rel]: edit }, null, 2)}\n`));
        await this.db.insert(this.t.trashItems).values({ id, workspaceId, kind: "guide", path: rel, deletedBy: user ?? null, deletedAt: new Date().toISOString() });
        await rename(abs, kept);
        try {
          await settings(rel, freedName(id));
        } catch (e) {
          await rename(kept, abs);
          throw e;
        }
      } catch (e) {
        // Only once the page is back in its place: else the trash has the only copy.
        if (await exists(abs)) {
          await this.db.delete(this.t.trashItems).where(eq(this.t.trashItems.id, id));
          await rm(dir, { recursive: true, force: true });
        }
        throw e;
      }
      return { id, path: rel };
    }), () => ({ verb: "delete", files: [abs], user }), { who: opts.who, path: rel });
  }

  /**
   * US-H4.6/AC3 (API-TRASH-RESTORE): a trashed page goes back to its path, or to `to`, with its last editor, audience and
   * slug; 409 when the path is taken. The audience goes first, so the page never shows under its folder's. Its new path.
   * who: 403 unless they may edit both where it was and where it goes, as for a move (UC-004).
   */
  async restore(ws: string, item: { id: string; path: string }, to: unknown, who: Principal, settings: MoveSettings): Promise<string> {
    const { root, rel, abs } = await this.target(ws, to ?? item.path);
    const dir = join(this.dataDir, TRASH_DIR, item.id);
    const kept = join(dir, TRASHED_GUIDE);
    return this.writeIn(ws, `move:${root}`, () => this.locks.run(abs, async () => {
      if (await exists(abs)) throw new HubError(409, `${rel} already exists: restore it under another name`, { name: rel });
      if (!(await exists(kept))) throw new HubError(404, `the file of ${item.path} is no longer in the trash`);
      const edit = await this.editorOf(dir, item.path);
      await settings(freedName(item.id), rel);
      try {
        await mkdir(dirname(abs), { recursive: true });
        await rename(kept, abs);
        try {
          await this.db.delete(this.t.trashItems).where(eq(this.t.trashItems.id, item.id));
        } catch (e) {
          await rename(abs, kept);
          throw e;
        }
      } catch (e) {
        if (!(await exists(abs))) await settings(rel, freedName(item.id));
        throw e;
      }
      if (edit) await this.setEditor(root, rel, edit);
      await rm(dir, { recursive: true, force: true });
      return rel;
    }), () => ({ verb: "restore", files: [abs] }), { who, path: item.path, to: rel });
  }

  /** AC7 (API-GUIDE-ENDPOINTS): the method and path of each of the workspace's request notebooks. */
  async endpoints(ws: unknown): Promise<Endpoint[]> {
    const name = checkName("workspace", ws);
    await this.root(name);
    const { workspaces: w, collections: c, notebooks: n } = this.t;
    const rows = await this.db.select({ col: c.name, file: n.path, name: n.name }).from(n)
      .innerJoin(c, eq(c.id, n.collectionId))
      .innerJoin(w, eq(w.id, c.workspaceId))
      .where(and(eq(w.name, name), eq(n.kind, "request")));
    const out: Endpoint[] = [];
    for (const r of rows) {
      const bytes = await readIfExists(inside(join(this.dataDir, name, r.col), r.file));
      const req = bytes ? requestOf(bytes) : undefined;
      const path = req ? endpointPath(req.url) : undefined;
      if (req && path) out.push({ method: req.method.toUpperCase(), path, name: r.name, collection: r.col, file: r.file });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method) || a.file.localeCompare(b.file));
  }

  // Helpers

  /** The guides folder `root` as ODF reads it; undefined while there is none. */
  private async read(root: string): Promise<Tree | undefined> {
    try {
      return await readFolder(root);
    } catch (e) {
      if (isMissing(e) && !(await exists(root))) return undefined;
      throw asHub(e);
    }
  }

  /** The guides folder, the docs root in it (its odf.json may name a sub-folder) and the title odf.json gives the root. */
  private async folder(ws: unknown): Promise<{ root: string; docs: string; title?: string }> {
    const root = await this.root(ws);
    try {
      const { root: docs, manifest } = await docsRoot(root);
      return { root, docs, title: manifest.title };
    } catch (e) {
      if (isMissing(e)) return { root, docs: root };
      throw asHub(e);
    }
  }

  private async pageOfFolder(docs: string, folder: string): Promise<string | undefined> {
    const name = await pageNameIn(folder ? await locate(docs, folder, "folder") : docs);
    return name && `${folder ? `${folder}/` : ""}${pathOf(name)}`;
  }

  /** The anchor the portal gives the heading ODF found; without one, the link's own, which the portal may know. */
  private async anchorOf(docs: string, path: string, href: string, heading?: string): Promise<string | undefined> {
    const at = href.indexOf("#");
    if (at < 0) return undefined;
    if (heading !== undefined) {
      const bytes = await readIfExists(await locate(docs, path, "page"));
      const headings = bytes ? headingsOf(pageMeta(bytes.toString("utf8")).body) : [];
      const id = headingIds(headings)[headings.findIndex((h) => h.text === heading)];
      if (id) return id;
    }
    try {
      return decodeURIComponent(href.slice(at + 1));
    } catch {
      return href.slice(at + 1);
    }
  }

  /** US-H7.4/AC3: 400 when `real`, the real path of `rel`, is not in the docs root: a symbolic link leads out of it. */
  private async within(docs: string, real: string, rel: string): Promise<void> {
    const home = await realpath(docs).catch(() => docs);
    const back = relative(home, real);
    if (back === ".." || back.startsWith(`..${sep}`) || isAbsolute(back)) throw new HubError(400, `${rel} leads out of the guides folder`);
  }

  /**
   * US-H7.6/AC4: a write of workspace `ws`, in its git queue (gitWork), then under `key`'s lock. US-H7.7: `change` names
   * what it changed, committed and pushed once it is written. UC-004: `edit` names the page (or folder), where it goes when it
   * moves, and who writes it, checked first; the hub's own writes name nobody.
   */
  private writeIn<T>(ws: unknown, key: string, task: () => Promise<T>, change?: (out: T) => GitChange | undefined, edit?: { who?: Principal; path: string; to?: string; kind?: "page" | "folder" }): Promise<T> {
    const name = checkName("workspace", ws);
    return this.gitWork(name, async () => {
      if (edit?.who) {
        await this.checkEdit(edit.who, name, edit.path, edit.kind);
        if (edit.to !== undefined) await this.checkEdit(edit.who, name, edit.to, edit.kind);
      }
      return this.locks.run(key, task);
    }, change);
  }

  /** The workspace's guides folder (US-H7.5: its git source's docs folder in it); 404 when there is no such workspace. */
  private async root(ws: unknown): Promise<string> {
    const name = checkName("workspace", ws);
    await this.workspaceId(name);
    const folder = await this.docsFolder(name);
    return join(this.dataDir, name, GUIDES_DIR, ...(folder ? folder.split("/") : []));
  }

  private async workspaceId(name: string): Promise<string> {
    const [row] = await this.db.select({ id: this.t.workspaces.id }).from(this.t.workspaces).where(eq(this.t.workspaces.name, name));
    if (!row) throw new HubError(404, `no workspace ${name}`);
    return row.id;
  }

  /** The path is checked first: nothing a request names can leave the workspace's guides folder. */
  private async target(ws: unknown, path: unknown) {
    const rel = guidePath(path);
    const at = await this.folder(ws);
    return { ...at, rel, abs: await locate(at.docs, rel, "page") };
  }

  private async editors(root: string): Promise<Record<string, Editor>> {
    const bytes = (await readIfExists(join(root, EDITORS))) ?? (await readIfExists(join(root, OLD_EDITORS)));
    if (!bytes) return {};
    try {
      const value: unknown = JSON.parse(bytes.toString("utf8"));
      return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, Editor>) : {};
    } catch {
      return {};
    }
  }

  private async editorOf(root: string, rel: string): Promise<Editor | undefined> {
    const all = await this.editors(root);
    const e = Object.hasOwn(all, rel) ? all[rel] : undefined;
    return e && typeof e.by === "string" && typeof e.at === "string" ? e : undefined;
  }

  private async setEditor(root: string, rel: string, edit: Editor): Promise<void> {
    await this.locks.run(`editors:${root}`, async () => {
      const all = await this.editors(root);
      all[rel] = edit;
      await this.writeEditors(root, all);
    });
  }

  /** US-H7.5: the file of before goes once its entries are in the new one. */
  private async writeEditors(root: string, all: Record<string, Editor>): Promise<void> {
    await writeAtomic(join(root, EDITORS), Buffer.from(`${JSON.stringify(all, null, 2)}\n`));
    await rm(join(root, OLD_EDITORS), { force: true });
  }

  private async user(id: string): Promise<{ email: string; name: string } | null> {
    const [u] = await this.db.select({ email: this.t.users.email, name: this.t.users.name }).from(this.t.users).where(eq(this.t.users.id, id));
    return u ? { email: u.email, name: u.name } : null;
  }
}
