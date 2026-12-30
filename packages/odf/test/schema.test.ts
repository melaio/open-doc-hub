// US-H8.2: the JSON Schemas of standard/odf/schema/, and the conformance cases (US-H8.3) against them.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";

const odf = fileURLToPath(new URL("../../../standard/odf/", import.meta.url));
const conformance = `${odf}conformance`;
const json = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

const ajv = new Ajv2020({ allErrors: true, allowUnionTypes: true });

/** Compiles a schema; the result gives a value's errors, `[]` when it is valid. */
function schema(name: string): (value: unknown) => string[] {
  const validate = ajv.compile(json(`${odf}schema/${name}`) as object);
  return (value) => (validate(value) ? [] : validate.errors!.map((e) => `${e.instancePath} ${e.message}`));
}

const manifest = schema("odf.schema.json");
const frontmatter = schema("frontmatter.schema.json");
const tree = schema("tree.schema.json");

describe("US-H8.2 standard/odf/schema", () => {
  it.each(["odf", "frontmatter", "tree"])("%s.schema.json is draft 2020-12 and its $id is its file name", (name) => {
    expect(json(`${odf}schema/${name}.schema.json`)).toMatchObject({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $id: `${name}.schema.json`,
    });
  });
});

describe("AC1 odf.schema.json", () => {
  it.each([
    { odf: 1 },
    { odf: 1, title: "Docs", root: "docs/en", ignore: ["drafts", "**/*.tmp.md"] },
    { odf: 1, root: "docs/..notes" },
    { odf: 1, "x-tool": { any: true } },
  ])("accepts %j", (value) => {
    expect(manifest(value)).toEqual([]);
  });

  it.each([
    {},
    { odf: 2 },
    { odf: "1" },
    { odf: 1, root: ".." },
    { odf: 1, root: "../docs" },
    { odf: 1, root: "docs/../../x" },
    { odf: 1, root: "docs/.." },
    { odf: 1, root: "/docs" },
    { odf: 1, title: 1 },
    { odf: 1, ignore: "drafts" },
    { odf: 1, ignore: [1] },
  ])("rejects %j", (value) => {
    expect(manifest(value)).not.toEqual([]);
  });
});

describe("AC2 frontmatter.schema.json", () => {
  it.each([
    {},
    { title: "Setup", order: 1.5, slug: "setup", description: "How to", tags: ["a", "b"], hidden: true },
    { title: "Setup", audience: ["team"], "x-tool": { any: true } },
  ])("accepts %j", (value) => {
    expect(frontmatter(value)).toEqual([]);
  });

  it.each([
    { title: 1 },
    { title: "" },
    { order: "1" },
    { slug: 1 },
    { slug: "" },
    { description: [] },
    { tags: "a" },
    { tags: [1] },
    { hidden: "yes" },
  ])("rejects %j", (value) => {
    expect(frontmatter(value)).not.toEqual([]);
  });
});

describe("AC3 tree.schema.json", () => {
  const page = { kind: "page", path: "guides/setup.md", slug: "setup", title: "Setup", order: null };
  const folder = { kind: "folder", path: "guides", slug: "guides", title: "Guides", order: 2, children: [page] };
  const of = (...children: unknown[]) => ({ odf: 1, children });
  const without = (node: object, key: string) => Object.fromEntries(Object.entries(node).filter(([k]) => k !== key));

  it("accepts every kind of node, nested, and a root with or without a title and page", () => {
    const api = { kind: "openapi", path: "api.yaml", slug: "api", title: "Shop API", order: null };
    const notebook = { kind: "notebook", path: "try.json", slug: "try", title: "Try it", order: null };
    expect(tree(of())).toEqual([]);
    expect(tree({ ...of(folder, api, notebook), title: "Docs", page: "index.md" })).toEqual([]);
  });

  it("accepts a folder with a page, and one with nothing but its page", () => {
    expect(tree(of({ ...folder, page: "guides/index.md" }))).toEqual([]);
    expect(tree(of({ ...folder, page: "guides/index.md", children: [] }))).toEqual([]);
  });

  it("accepts other keys", () => {
    expect(tree({ ...of({ ...page, "x-tool": 1 }), "x-tool": 1 })).toEqual([]);
  });

  it.each(["kind", "path", "slug", "title", "order"])("rejects a node without %s, at any depth", (key) => {
    expect(tree(of(without(page, key)))).not.toEqual([]);
    expect(tree(of({ ...folder, children: [without(page, key)] }))).not.toEqual([]);
  });

  it.each([
    ["no version", { children: [] }],
    ["another version", { odf: 2, children: [] }],
    ["no children at the root", { odf: 1 }],
    ["an unknown kind", of({ ...page, kind: "asset" })],
    ["a folder without children", of(without(folder, "children"))],
    ["a page with children", of({ ...page, children: [] })],
    ["a page with a page", of({ ...page, page: "a.md" })],
    ["an absolute path", of({ ...page, path: "/setup.md" })],
    ["a path that leaves the root", of({ ...page, path: "../setup.md" })],
    ["a folder path with a final /", of({ ...folder, path: "guides/" })],
    ["a slug with a /", of({ ...page, slug: "a/b" })],
    ["an order that is text", of({ ...page, order: "1" })],
  ])("rejects %s", (_, value) => {
    expect(tree(value)).not.toEqual([]);
  });
});

// The cases come with US-H8.3: these checks turn themselves on as soon as standard/odf/conformance/ is there.
describe.skipIf(!existsSync(conformance))("AC4 conformance cases", () => {
  const cases = existsSync(conformance)
    ? readdirSync(conformance, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
    : [];
  /** The errors of each case's file, by case; a case without the file is left out. */
  const errors = (file: string, check: (value: unknown) => string[]) =>
    cases
      .filter((name) => existsSync(`${conformance}/${name}/${file}`))
      .map((name) => ({ name, errors: check(json(`${conformance}/${name}/${file}`)) }));

  it("every expected.json is a valid tree", () => {
    const checked = errors("expected.json", tree);
    expect(checked.length).toBeGreaterThan(0);
    expect(checked.filter((c) => c.errors.length)).toEqual([]);
  });

  it("every fixture manifest is valid", () => {
    const checked = errors("input/odf.json", manifest);
    expect(checked.length).toBeGreaterThan(0);
    expect(checked.filter((c) => c.errors.length)).toEqual([]);
  });
});
