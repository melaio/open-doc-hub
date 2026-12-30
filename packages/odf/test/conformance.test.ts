// US-H8.3: the conformance cases are complete and agree with their own files. US-H8.4: the reader gives each case's tree
// and link targets. US-H8.5: the writer gives each edit's exact files, and they read as the case's tree after.
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterAll, describe, expect, it } from "vitest";
import {
  assetPath, folderPage, newFolderPath, newPagePath, OdfError, readFolder, relativeLink, resolveLink, setFrontmatter,
} from "../src/index";

interface Node { kind: string; path: string; slug: string; title: string; order: number | null; page?: string; children?: Node[] }
interface Tree { odf: number; title?: string; page?: string; children: Node[] }
interface Target { kind: string; path: string; heading?: string; method?: string; endpoint?: string }
interface Edit {
  op: "set" | "new-page" | "new-folder" | "new-asset";
  at?: string;
  set?: Record<string, unknown>;
  in?: string;
  title?: string;
  page?: string;
  name?: string;
  content?: string;
  expect: { refused?: true; path?: string; link?: string; files?: Record<string, string> };
}
interface Expected extends Tree {
  links?: Record<string, { href: string; target: Target | null }[]>;
  edits?: Edit[];
  after?: Tree;
  refusedManifests?: string[];
  symlinks?: { path: string; to: string }[];
}
interface Case { name: string; expected: Expected; files: Map<string, string> }

const odf = fileURLToPath(new URL("../../../standard/odf/", import.meta.url));
const conformance = `${odf}conformance`;
const json = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

/** Every file under `dir`, by its NFC path, with its text (a byte order mark is kept). */
function filesIn(dir: string, prefix = "", out = new Map<string, string>()): Map<string, string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = `${prefix}${e.name.normalize("NFC")}`;
    if (e.isDirectory()) filesIn(`${dir}/${e.name}`, `${path}/`, out);
    else out.set(path, readFileSync(`${dir}/${e.name}`, "utf8"));
  }
  return out;
}

/** A case's files by their path from the root, which its manifest may move. */
function load(name: string): Case {
  const all = filesIn(`${conformance}/${name}/input`);
  const manifest = all.get("odf.json");
  const root = manifest ? (JSON.parse(manifest) as { root?: string }).root : undefined;
  const files = root
    ? new Map([...all].filter(([p]) => p.startsWith(`${root}/`)).map(([p, text]) => [p.slice(root.length + 1), text]))
    : all;
  return { name, expected: json(`${conformance}/${name}/expected.json`) as Expected, files };
}

const names = readdirSync(conformance, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const cases = names.map(load);
const byName = (name: string): Case => cases.find((c) => c.name === name)!;
const linkCases = cases.filter((c) => c.expected.links);
const writerCases = cases.filter((c) => c.expected.edits);

const validTree = new Ajv2020({ allowUnionTypes: true }).compile(json(`${odf}schema/tree.schema.json`) as object);

const nodesOf = (nodes: Node[]): Node[] => nodes.flatMap((n) => [n, ...nodesOf(n.children ?? [])]);
const levelsOf = (tree: Tree): Node[][] => [tree.children, ...nodesOf(tree.children).flatMap((n) => (n.children ? [n.children] : []))];
const isFolder = (files: Map<string, string>, path: string): boolean =>
  path === "" || [...files.keys()].some((f) => f.startsWith(`${path}/`));

/** A tree's paths that its files don't have, each node in its parent's folder; `[]` when all are there. */
function missing(tree: Tree, files: Map<string, string>): string[] {
  const walk = (nodes: Node[], folder: string): string[] =>
    nodes.flatMap((n) => {
      const there = n.kind === "folder" ? isFolder(files, n.path) : files.has(n.path);
      const placed = posix.dirname(n.path) === (folder || ".");
      const page = n.page === undefined || (files.has(n.page) && posix.dirname(n.page) === n.path);
      return [...(there && placed && page ? [] : [n.path]), ...walk(n.children ?? [], n.path)];
    });
  return [...(tree.page === undefined || files.has(tree.page) ? [] : [tree.page]), ...walk(tree.children, "")];
}

/** Slugs are unique in a folder, and items with an order come first, ascending (rules 4.5 and 5.3). */
function expectSound(tree: Tree): void {
  for (const level of levelsOf(tree)) {
    const slugs = level.map((n) => n.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const orders = level.map((n) => n.order ?? Infinity);
    expect(orders).toEqual([...orders].sort((a, b) => (a === b ? 0 : a - b)));
  }
}

/** The relative and `api:` links of a page, as written, without angle brackets. */
const hrefsIn = (text: string): string[] =>
  [...text.matchAll(/\]\((?:<([^>]+)>|([^)\s]+))\)/g)]
    .map((m) => m[1] ?? m[2]!)
    .filter((href) => /^api:/i.test(href) || !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href));

const bodyOf = (text: string): string => text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, "");

describe("US-H8.3/AC1 layout", () => {
  it.each(names)("%s is an input folder and an expected.json, nothing else", (name) => {
    expect(name).toMatch(/^\d{2}-[a-z0-9-]+$/);
    expect(readdirSync(`${conformance}/${name}`).filter((f) => f !== ".DS_Store").sort()).toEqual(["expected.json", "input"]);
  });

  it.each(cases)("$name: every path of its tree is in its input", ({ expected, files }) => {
    expect(files.size).toBeGreaterThan(0);
    expect(missing(expected, files)).toEqual([]);
    expectSound(expected);
  });

  it("CRLF line ends and byte order marks survive the checkout", () => {
    expect(byName("01-titles").files.get("crlf.md")).toBe("\uFEFF---\r\ntitle: Windows file\r\n---\r\nText.\r\n");
    expect(byName("16-write-title").files.get("windows.md")).toMatch(/^\uFEFF---\r\n/);
  });
});

describe("US-H8.3/AC2 coverage", () => {
  it.each([
    ["H1 titles", "01-titles", ["heading.md"]],
    ["number prefixes", "02-number-prefixes", ["01-intro.md", "2_setup.md", "10 usage.md"]],
    ["index.md pages", "03-index-page", ["index.md", "guides/index.md"]],
    ["README.md pages", "04-readme-page", ["README.md", "install/README.md"]],
    ["an OpenAPI file and a notebook", "05-documents", ["api/openapi.yaml", "api/try-checkout.json"]],
    ["_group.md", "06-group-legacy", ["setup/_group.md", "both/_group.md"]],
    ["non-ASCII and spaced names", "07-names", ["Hướng dẫn/01-Cài đặt.md", "Getting Started.md", "日本語.md"]],
    ["slug collisions", "08-slug-collisions", ["01-setup.md", "02-setup.md", "Setup.md"]],
    ["dot entries and node_modules", "09-ignored", [".draft.md", ".example-tool/notes.md", "node_modules/pkg/README.md"]],
    ["a guides folder of H2", "11-guides", ["getting-started/_group.md", "getting-started/install.md"]],
  ])("%s: %s", (_, name, paths) => {
    const { files } = byName(name);
    expect(paths.filter((p) => !files.has(p.normalize("NFC")))).toEqual([]);
  });

  it("a folder with only an OpenAPI file and a notebook has no page", () => {
    const api = byName("05-documents").expected.children.find((n) => n.path === "api")!;
    expect(api.page).toBeUndefined();
    expect(api.children!.map((n) => n.kind)).toEqual(["openapi", "notebook"]);
  });

  it("no tree lists a dot entry, node_modules or _group.md", () => {
    const paths = cases.flatMap((c) => nodesOf(c.expected.children).map((n) => n.path));
    expect(paths.filter((p) => /(^|\/)(\.|node_modules(\/|$)|_group\.md$)/.test(p))).toEqual([]);
  });

  it("odf.json has a root and ignore globs, and the manifests to refuse are not version 1", () => {
    const manifest = json(`${conformance}/10-manifest/input/odf.json`) as { root: string; ignore: string[] };
    expect(manifest.root).toBe("docs");
    expect(manifest.ignore.length).toBeGreaterThan(0);
    const refused = byName("10-manifest").expected.refusedManifests!;
    expect(refused.length).toBeGreaterThan(0);
    for (const text of refused) expect((JSON.parse(text) as { odf?: unknown }).odf).not.toBe(1);
  });
});

describe("US-H8.3/AC3 links", () => {
  it("page, api: and asset links each have targets and links to nothing", () => {
    for (const name of ["13-links-pages", "14-links-api", "15-links-assets"]) {
      const targets = Object.values(byName(name).expected.links!).flat().map((l) => l.target);
      expect(targets.some((t) => t === null), name).toBe(true);
      expect(targets.some((t) => t !== null), name).toBe(true);
    }
  });

  it.each(linkCases)("$name: lists every relative and api: link of its pages, in order", ({ expected, files }) => {
    for (const [page, links] of Object.entries(expected.links!)) {
      expect(links.map((l) => l.href)).toEqual(hrefsIn(files.get(page)!));
    }
  });

  it.each(linkCases)("$name: every target is there", ({ expected, files }) => {
    const kinds = new Map(nodesOf(expected.children).map((n) => [n.path, n.kind]));
    for (const { href, target } of Object.values(expected.links!).flat()) {
      if (!target) continue;
      if (target.kind === "folder") {
        expect(isFolder(files, target.path), href).toBe(true);
        continue;
      }
      const text = files.get(target.path);
      expect(text, href).toBeDefined();
      if (target.kind === "operation") {
        expect(kinds.get(target.path), href).toBe("openapi");
        expect(text, href).toContain(target.endpoint);
      } else if (target.kind === "asset") {
        expect(kinds.has(target.path), href).toBe(false);
      } else {
        // A hidden page is a target that the tree doesn't list.
        expect(kinds.get(target.path) ?? "page", href).toBe(target.kind);
      }
      if (target.heading) expect(text!.split("\n"), href).toContainEqual(expect.stringMatching(new RegExp(`^#+ ${target.heading}$`)));
    }
  });
});

describe("US-H8.4 reader", () => {
  const temp = mkdtempSync(join(tmpdir(), "odf-conformance-"));
  afterAll(() => rmSync(temp, { recursive: true, force: true }));

  /** A case's tree, without the extra keys of standard/odf/README.md. */
  const treeOf = ({ links, edits, after, refusedManifests, symlinks, ...tree }: Expected): Tree => tree;
  let copies = 0;
  /** A copy of the whole case, so that what its symbolic links lead to is there too; gives its input folder. */
  function copyOf(name: string): string {
    const to = join(temp, `${++copies}-${name}`);
    cpSync(`${conformance}/${name}`, to, { recursive: true });
    return join(to, "input");
  }
  /** The case's input folder, a copy with the symbolic links when it has some. */
  function inputOf({ name, expected }: Case): string {
    if (!expected.symlinks) return `${conformance}/${name}/input`;
    const input = copyOf(name);
    for (const { path, to } of expected.symlinks) symlinkSync(to, join(input, path));
    return input;
  }

  it.each(cases)("AC1 $name: reads to its expected tree", async (c) => {
    const tree = await readFolder(inputOf(c));
    expect(tree).toStrictEqual(treeOf(c.expected));
    expect(validTree(tree), JSON.stringify(validTree.errors)).toBe(true);
  });

  it("AC1 refuses the manifests that are not version 1", async () => {
    const input = copyOf("10-manifest");
    for (const text of byName("10-manifest").expected.refusedManifests!) {
      writeFileSync(join(input, "odf.json"), text);
      await expect(readFolder(input), text).rejects.toThrow(OdfError);
    }
  });

  it("AC1 refuses a root outside the folder, also through a symbolic link", async () => {
    const input = copyOf("10-manifest");
    symlinkSync("..", join(input, "out"));
    for (const root of ["../input", "/docs", "out", "missing"]) {
      writeFileSync(join(input, "odf.json"), JSON.stringify({ odf: 1, root }));
      await expect(readFolder(input), root).rejects.toThrow(OdfError);
    }
  });

  it.each(linkCases)("AC2 $name: resolves every link to its expected target", async (c) => {
    const tree = await readFolder(inputOf(c));
    for (const [page, links] of Object.entries(c.expected.links!)) {
      expect(links.map(({ href }) => ({ href, target: resolveLink(tree, page, href) }))).toStrictEqual(links);
    }
  });

  it("AC2 a path that leaves the folder, has a NUL or goes through a symbolic link out of it is null", async () => {
    const base = join(temp, "escape");
    mkdirSync(join(base, "docs/guides"), { recursive: true });
    mkdirSync(join(base, "other"));
    writeFileSync(join(base, "secret.md"), "# Secret\n");
    writeFileSync(join(base, "other/page.md"), "# Other\n");
    writeFileSync(join(base, "docs/guides/use.md"), "# Use\n");
    symlinkSync("../secret.md", join(base, "docs/file.md"));
    symlinkSync("../other", join(base, "docs/folder"));
    symlinkSync("guides/use.md", join(base, "docs/inside.md"));
    const tree = await readFolder(join(base, "docs"));
    const target = (href: string) => resolveLink(tree, "guides/use.md", href);

    for (const href of [
      "../../secret.md", "/../secret.md", "%2e%2e/%2e%2e/secret.md", "../../docs/guides/use.md",
      "use.md%00", "use.md\0", "%zz.md",
      "../file.md", "../folder", "../folder/page.md",
    ]) expect(target(href), href).toBeNull();
    expect(target("../inside.md")).toEqual({ kind: "page", path: "inside.md" });
  });

  it("AC2 an external link is undefined, and a copy of the tree is refused", async () => {
    const tree = await readFolder(`${conformance}/13-links-pages/input`);
    for (const href of ["https://example.com/docs", "//example.com/docs", "mailto:docs@example.com"]) {
      expect(resolveLink(tree, "index.md", href), href).toBeUndefined();
    }
    expect(() => resolveLink(structuredClone(tree), "index.md", "setup.md")).toThrow(/readFolder/);
  });
});

describe("US-H8.5 writer", () => {
  const temp = mkdtempSync(join(tmpdir(), "odf-writer-"));
  afterAll(() => rmSync(temp, { recursive: true, force: true }));

  /** Makes one edit in the folder `input` and gives what it did, in the form of the edit's `expect`. */
  async function make(input: string, edit: Edit): Promise<Edit["expect"]> {
    const tree = await readFolder(input);
    const done = (files: Record<string, string>, more: { path?: string; link?: string } = {}): Edit["expect"] => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(input, posix.dirname(path)), { recursive: true });
        // What an edit adds must not replace a file.
        writeFileSync(join(input, path), text, { flag: edit.op === "set" ? "w" : "wx" });
      }
      return { ...more, files };
    };

    if (edit.op === "new-page") {
      const path = newPagePath(tree, edit.in!, edit.title!);
      return done({ [path]: setFrontmatter("", { title: edit.title! }) }, { path });
    }
    if (edit.op === "new-folder") {
      const path = newFolderPath(tree, edit.in!, edit.title!);
      return done({ [`${path}/index.md`]: folderPage({ title: edit.title! }) }, { path });
    }
    if (edit.op === "new-asset") {
      const path = assetPath(tree, edit.page!, edit.name!);
      return done({ [path]: edit.content! }, { path, link: relativeLink(edit.page!, path) });
    }

    const node = nodesOf(tree.children).find((n) => n.path === edit.at)!;
    if (node.kind === "folder" && !node.page) {
      const group = join(input, node.path, "_group.md");
      return done({ [`${node.path}/index.md`]: folderPage(edit.set!, existsSync(group) ? readFileSync(group, "utf8") : undefined) });
    }
    const path = node.page ?? node.path;
    const before = readFileSync(join(input, path), "utf8");
    try {
      const text = setFrontmatter(before, edit.set!);
      return done(text === before ? {} : { [path]: text });
    } catch (error) {
      if (error instanceof OdfError) return { refused: true };
      throw error;
    }
  }

  it.each(writerCases)("AC1 AC2 AC3 AC4 $name: gives each edit's exact files and paths, then reads as the tree after", async (c) => {
    const input = join(temp, c.name);
    cpSync(`${conformance}/${c.name}/input`, input, { recursive: true });
    const files = new Map(c.files);
    for (const edit of c.expected.edits!) {
      expect(await make(input, edit), JSON.stringify(edit)).toStrictEqual(edit.expect);
      for (const [path, text] of Object.entries(edit.expect.files ?? {})) files.set(path, text);
      // Every other file is as it was.
      expect(filesIn(input)).toEqual(files);
    }
    expect(await readFolder(input)).toStrictEqual(c.expected.after);
  });
});

describe("US-H8.3/AC4 edits", () => {
  it("cover title, order, a new page, a new folder and a new asset", () => {
    const edits = writerCases.flatMap((c) => c.expected.edits!);
    expect(new Set(edits.map((e) => e.op))).toEqual(new Set(["set", "new-page", "new-folder", "new-asset"]));
    expect(new Set(edits.flatMap((e) => Object.keys(e.set ?? {})))).toEqual(new Set(["title", "order"]));
  });

  it.each(writerCases)("$name: each edit gives exact files, and they hold the tree after", ({ expected, files }) => {
    const now = new Map(files);
    for (const edit of expected.edits!) {
      const { refused, path, link, files: written } = edit.expect;
      if (refused) {
        expect(edit.expect).toEqual({ refused: true });
        continue;
      }
      expect(written).toBeDefined();
      if (edit.op === "set") {
        const before = now.get(edit.at!);
        if (before === undefined) expect(isFolder(now, edit.at!)).toBe(true);
        else expect(bodyOf(written![edit.at!] ?? before)).toBe(bodyOf(before));
      } else {
        // What an edit adds is new in any letter case.
        const taken = [...now.keys()].map((p) => p.toLowerCase());
        expect(path).toBeDefined();
        expect(taken.some((p) => p === path!.toLowerCase() || p.startsWith(`${path!.toLowerCase()}/`))).toBe(false);
        expect(Object.keys(written!)).toEqual([edit.op === "new-folder" ? `${path}/index.md` : path]);
      }
      if (edit.op === "new-asset") expect(path!.endsWith(decodeURIComponent(link!))).toBe(true);
      for (const [p, text] of Object.entries(written!)) now.set(p, text);
    }
    const after = expected.after!;
    expect(validTree(after), JSON.stringify(validTree.errors)).toBe(true);
    expect(missing(after, now)).toEqual([]);
    expectSound(after);
  });
});
