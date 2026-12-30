// US-H8.4/AC3: YAML frontmatter, where the body starts, and pages whose frontmatter is broken.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseFrontmatter, readFolder } from "../src/index";

const bodyOf = (text: string): string => text.slice(parseFrontmatter(text).bodyStart);

describe("US-H8.4/AC3 parseFrontmatter", () => {
  it("reads YAML, not only flat keys", () => {
    const text = [
      "---", "title: >-", "  A folded", "  title", "tags:", "  - one", "  - two # a comment",
      "x-owner: { team: docs, people: [a, b] }", "---", "# Body", "",
    ].join("\n");
    const { data, keys, valid } = parseFrontmatter(text);
    expect(valid).toBe(true);
    expect(data).toEqual({ title: "A folded title", tags: ["one", "two"], "x-owner": { team: "docs", people: ["a", "b"] } });
    expect(keys).toEqual({ title: "A folded title", tags: ["one", "two"] });
    expect(bodyOf(text)).toBe("# Body\n");
  });

  it.each([
    ["LF", "---\ntitle: A\n---\nBody\n", "Body\n"],
    ["CRLF and a byte order mark", "\uFEFF---\r\ntitle: A\r\n---\r\nBody\r\n", "Body\r\n"],
    ["an empty block", "---\n---\nBody", "Body"],
    ["nothing after the closing line", "---\ntitle: A\n---", ""],
    ["a later --- line", "---\ntitle: A\n---\nOne\n\n---\nTwo", "One\n\n---\nTwo"],
    ["no frontmatter", "# Body\n", "# Body\n"],
    ["no frontmatter, a byte order mark", "\uFEFF# Body\n", "# Body\n"],
    ["no closing line", "---\ntitle: A\n", "---\ntitle: A\n"],
    ["broken YAML", "---\ntitle: A: b\n---\nBody", "Body"],
  ])("gives the body's start offset: %s", (_, text, body) => {
    expect(bodyOf(text)).toBe(body);
  });

  it.each([
    ["title: 1.10", { title: "1.10" }],
    ["title: true", { title: "true" }],
    ["order: '2'", { order: 2 }],
    ["order: -1.5", { order: -1.5 }],
    ["order: ''", {}],
    ["order: .inf", {}],
    ["title: ''\nslug: ''", {}],
    ["title: [a]\nslug: 2\ntags: [1]\nhidden: 'yes'\ndescription: {}", {}],
    ["hidden: true", { hidden: true }],
  ])("reads the standard keys of %j", (yaml, keys) => {
    expect(parseFrontmatter(`---\n${yaml}\n---\n`).keys).toEqual(keys);
  });

  it("leaves no carriage return in the values of a CRLF file", () => {
    const text = "---\r\nslug: a\r\ntitle: Windows file\r\n---\r\nBody\r\n";
    expect(parseFrontmatter(text).data).toEqual({ slug: "a", title: "Windows file" });
  });

  it.each(["title: A: b", "title: [a", "title: A\ntitle: B", "title: *missing", "- a\n- b", "only text"])(
    "has no keys when the block is not a YAML mapping: %j",
    (yaml) => {
      expect(parseFrontmatter(`---\n${yaml}\n---\nBody`)).toMatchObject({ data: {}, keys: {}, valid: false });
    },
  );
});

describe("US-H8.4/AC3 pages with broken frontmatter", () => {
  it("are still pages, titled by the H1 or the file name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "odf-frontmatter-"));
    try {
      writeFileSync(join(dir, "with-heading.md"), "---\ntitle: A: b\norder: 1\n---\n# From the heading\n");
      writeFileSync(join(dir, "02-no_heading.md"), "---\ntitle: [a\n---\nText.\n");
      expect((await readFolder(dir)).children).toEqual([
        { kind: "page", path: "02-no_heading.md", slug: "no-heading", title: "No heading", order: null },
        { kind: "page", path: "with-heading.md", slug: "with-heading", title: "From the heading", order: null },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
