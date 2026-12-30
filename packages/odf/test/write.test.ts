// US-H8.5: edits the conformance cases don't have: other YAML forms, what is refused, and names the tree doesn't show.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  assetPath, folderPage, newFolderPath, newPagePath, OdfError, parseFrontmatter, readFolder, relativeLink, resolveLink,
  setFrontmatter, type FrontmatterPatch, type Tree,
} from "../src/index";

const page = (yaml: string): string => `---\n${yaml}\n---\nBody\n`;

describe("US-H8.5/AC1 setFrontmatter", () => {
  it.each<[string, string, FrontmatterPatch, string]>([
    ["a list on its own lines, comments kept", "tags: # labels\n  - a\n  - b\n# about x\nx: 1", { tags: ["c", "d"] }, "tags: [c, d] # labels\n# about x\nx: 1"],
    ["a list that is not indented", "tags:\n- a\n- b\nx: 1", { tags: ["c"] }, "tags: [c]\nx: 1"],
    ["a block scalar and its comment", "title: >- # menu\n  Old\n  title\nx: 1", { title: "New" }, "title: New # menu\nx: 1"],
    ["a value on two lines", "title: Old\n  title\nx: 1", { title: "New" }, "title: New\nx: 1"],
    ["a key without a value", "title: # to do\nx: 1", { title: "New" }, "title: New # to do\nx: 1"],
    ["an anchor that nothing uses", "title: &t Old", { title: "New" }, "title: &t New"],
    ["a quoted key and value", "\"title\":   'Old'  # c", { title: "New" }, "\"title\":   New  # c"],
    ["an indented mapping", "  title: Old\n  x: 1", { order: 2 }, "  title: Old\n  x: 1\n  order: 2"],
    ["a flow mapping", "{ title: Old, x: 1 }", { title: "New", order: 2 }, "{ title: \"New\", x: 1, \"order\": 2 }"],
    ["an empty flow mapping", "{}", { order: 2 }, "{\"order\": 2}"],
    ["only a comment", "# note", { title: "New" }, "# note\ntitle: New"],
    ["a tool's own key", "x-owner: ops # on call", { "x-owner": "docs" }, "x-owner: docs # on call"],
  ])("sets only the given keys: %s", (_, before, patch, after) => {
    expect(setFrontmatter(page(before), patch)).toBe(page(after));
  });

  it.each<[string, string, FrontmatterPatch, string]>([
    ["an empty block", "---\n---\nBody", { title: "New" }, "---\ntitle: New\n---\nBody"],
    ["nothing after the closing line", "---\ntitle: Old\n---", { title: "New" }, "---\ntitle: New\n---"],
    ["CRLF", "---\r\ntags:\r\n  - a\r\n---\r\nBody\r\n", { tags: ["b"], order: 2 }, "---\r\ntags: [b]\r\norder: 2\r\n---\r\nBody\r\n"],
    ["no block, CRLF and a byte order mark", "\uFEFF# Body\r\n", { title: "New" }, "\uFEFF---\r\ntitle: New\r\n---\r\n# Body\r\n"],
    ["no closing line", "---\ntitle: A\n", { title: "New" }, "---\ntitle: New\n---\n---\ntitle: A\n"],
    ["an empty file", "", { title: "New" }, "---\ntitle: New\n---\n"],
    ["new keys in the standard's order, then a tool's", "Body", { "x-b": 1, hidden: true, order: 1, title: "New" }, "---\ntitle: New\norder: 1\nhidden: true\nx-b: 1\n---\nBody"],
  ])("keeps the rest of the file: %s", (_, before, patch, after) => {
    expect(setFrontmatter(before, patch)).toBe(after);
  });

  it.each<[string, FrontmatterPatch]>([
    ["# Body\n", {}],
    ["# Body\n", { title: undefined }],
    [page("title:   'Same'"), { title: "Same" }],
    [page("title: 1.10\norder: '2'"), { title: "1.10", order: 2 }],
    [page("tags: [ a,b ]"), { tags: ["a", "b"] }],
    [page("title: A: b"), {}],
  ])("changes nothing when no key changes: %j %j", (text, patch) => {
    expect(setFrontmatter(text, patch)).toBe(text);
  });

  it.each([
    "API: overview", "a # b", "# h", "- a", "yes", "null", "1.10", "2024-01-01", "\"q\" it's", "[a", "@x", "---", " a ", "a\n---\nb",
    "Hướng dẫn", `${"long words ".repeat(30)}end`,
  ])("writes a title that reads back the same: %j", (title) => {
    for (const text of ["Body\n", page("title: Old\nx: 1"), page("{ title: Old, x: 1 }")]) {
      expect(parseFrontmatter(setFrontmatter(text, { title })).keys.title).toBe(title);
    }
  });

  it.each([
    "title: A: b", "title: [a", "title: A\ntitle: B", "- a\n- b", "only text",
    // Setting the title would change `x` too.
    "title: &t Old\nx: *t",
  ])("refuses frontmatter it can't edit safely: %j", (yaml) => {
    expect(() => setFrontmatter(page(yaml), { title: "New" })).toThrow(OdfError);
  });
});

describe("US-H8.5/AC2 AC3 names", () => {
  const temp = mkdtempSync(join(tmpdir(), "odf-write-"));
  afterAll(() => rmSync(temp, { recursive: true, force: true }));
  let folders = 0;
  async function treeWith(files: Record<string, string>): Promise<Tree> {
    const dir = join(temp, String(++folders));
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    return readFolder(dir);
  }

  it("AC2 names that the tree doesn't show are taken too", async () => {
    const tree = await treeWith({
      "odf.json": JSON.stringify({ odf: 1, ignore: ["draft-*"] }),
      "draft-plan.md": "# Plan\n",
      "only-images/a.png": "",
    });
    expect(newPagePath(tree, "", "Draft plan")).toBe("draft-plan-2.md");
    expect(newFolderPath(tree, "", "Only images")).toBe("only-images-2");
    expect(newFolderPath(tree, "", "Index")).toBe("index-2");
    expect(newPagePath(tree, "only-images", "A")).toBe("only-images/a.md");
    expect(() => newPagePath(tree, "missing", "A")).toThrow(OdfError);
    expect(() => newPagePath(tree, "../out", "A")).toThrow(OdfError);
  });

  it("AC2 a folder's first page keeps what its _group.md says", () => {
    const group = "---\ntitle: Old\norder: 3\nx: 1\n---\n";
    expect(folderPage({ order: 1 }, group)).toBe("---\ntitle: Old\norder: 1\n---\n");
    expect(folderPage({ title: "New" })).toBe("---\ntitle: New\n---\n");
  });

  it("AC3 an asset keeps its own name only, free in any letter case", async () => {
    const tree = await treeWith({ "a.md": "# A\n", "Assets/Logo.png": "" });
    expect(assetPath(tree, "a.md", "logo.png")).toBe("assets/logo-2.png");
    expect(assetPath(tree, "a.md", "C:\\pictures\\.env")).toBe("assets/env");
    expect(assetPath(tree, "a.md", "../..")).toBe("assets/item");
    expect(() => assetPath(tree, "missing/a.md", "logo.png")).toThrow(OdfError);
  });

  it("AC3 refuses an assets folder that is ignored", async () => {
    const tree = await treeWith({
      "odf.json": JSON.stringify({ odf: 1, ignore: ["assets"] }),
      "a.md": "# A\n",
      "assets/logo.png": "",
    });
    expect(() => assetPath(tree, "a.md", "logo.png")).toThrow(OdfError);
  });

  it("AC3 the link to an asset is encoded and resolves to it", async () => {
    const path = "guides/assets/a (1) #2.png";
    const tree = await treeWith({ "guides/use.md": "# Use\n", [path]: "" });
    const link = relativeLink("guides/use.md", path);
    expect(link).toBe("assets/a%20%281%29%20%232.png");
    expect(resolveLink(tree, "guides/use.md", link)).toEqual({ kind: "asset", path });
    expect(relativeLink("guides/use.md", "logo.png")).toBe("../logo.png");
  });
});
