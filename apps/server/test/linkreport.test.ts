// US-H9.2 — the broken-link report: the links a page makes (AC1) and those that lead to nothing (AC2). Who may call it:
// roles.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { linksOf } from "../src/storage/linkcheck";
import { collection, startHub, type Hub } from "./hub";

const MD = { "content-type": "text/markdown" };
const SPEC = "openapi: 3.0.3\ninfo:\n  title: Ping\n  version: \"1\"\npaths:\n  /ping:\n    get:\n      responses:\n        \"200\":\n          description: OK\n";
const START = [
  "# Start",
  "",
  "[ok](other.md) [missing](missing.md) [ping](api:GET /ping) [nope](api:GET /nope)",
  "",
  "![shot](img/none.png) [out](https://example.com) [here](#start)",
  "",
  "```md",
  "[in code](inside.md)",
  "```",
  "",
  "And `[inline](inline.md)`.",
  "",
  "[ref]: gone.md",
  "",
].join("\n");

describe("US-H9.2 linksOf", () => {
  it("AC1: reads links, images, definitions and api: links, not code, anchors or external URLs", () => {
    expect(linksOf(START)).toEqual(["other.md", "missing.md", "api:GET /ping", "api:GET /nope", "img/none.png", "gone.md"]);
    expect(linksOf("[a](<api:POST /v1/carts>) [b](api:POST%20/v1/carts) [c](./a.md \"Title\")")).toEqual(["api:POST /v1/carts", "./a.md"]);
  });

  it.each([
    ["a fence in a list", "1. Step\n\n    ```md\n    [x](bad.md)\n    ```"],
    ["a fence on a list item's line", "- ```md\n  [x](bad.md)\n  ```"],
    ["a fence in a quote", "> ```\n> [x](bad.md)\n> ```"],
    ["a fence that holds a shorter one", "````md\n```\n[x](bad.md)\n```\n[x](bad.md)\n````"],
    ["an indented block", "Text:\n\n    [x](bad.md)\n\n    [x](bad.md)"],
    ["an indented block in a bullet", "- item\n\n      [x](bad.md)\n\n      [x](bad.md)"],
    ["an indented block in a numbered item", "10. item\n\n        [x](bad.md)"],
    ["an indented block in a nested item", "- item\n  - nested\n\n        [x](bad.md)"],
    ["an indented block after a nested item", "- item\n  - nested\n\n  text\n\n      [x](bad.md)"],
    ["an indented block on an item's line", "-     [x](bad.md)"],
    ["an indented block in a quote", "> text\n>\n>     [x](bad.md)"],
    ["inline code over two lines", "a `b\n[x](bad.md)`"],
    ["inline code that holds a backtick", "``a ` [x](bad.md)``"],
  ])("AC1: skips the links in %s and reads the one after it", (_, code) => {
    expect(linksOf(`${code}\n\n[y](keep.md)`)).toEqual(["keep.md"]);
  });

  it("AC1: reads the links in a list item's indented text, a wrapped line and after a stray backtick", () => {
    expect(linksOf("- item\n\n    [a](a.md)\n\ntext\n    [b](b.md)\n\na ` stray\n\n[c](c.md) ` more")).toEqual(["a.md", "b.md", "c.md"]);
  });

  it("AC1: reads the ordinary indented text of a bullet, a numbered and a nested item", () => {
    expect(linksOf("- item\n\n  [a](a.md)\n\n     [b](b.md)")).toEqual(["a.md", "b.md"]);
    expect(linksOf("10. item\n\n    [a](a.md)\n\n       [b](b.md)")).toEqual(["a.md", "b.md"]);
    expect(linksOf("- item\n  - nested\n\n    [a](a.md)\n\n  [b](b.md)")).toEqual(["a.md", "b.md"]);
    expect(linksOf("- item\n  - ```md\n    [x](bad.md)\n    ```\n\n    [a](a.md)")).toEqual(["a.md"]);
  });
});

describe("US-H9.2 API-LINK-REPORT", () => {
  let hub: Hub;
  const page = async (path: string, text: string) => {
    const res = await hub.app.inject({ method: "PUT", url: `/api/workspaces/w/guides/${path}`, headers: { ...MD, "if-none-match": "*" }, payload: text });
    expect(res.statusCode, res.body).toBe(201);
  };
  beforeAll(async () => {
    hub = await startHub();
    await collection(hub.app);
    const doc = await hub.app.inject({ method: "POST", url: "/api/workspaces/w/collections/c/openapi/apply", payload: { text: SPEC } });
    expect(doc.statusCode, doc.body).toBe(200);
  });
  afterAll(() => hub.close());

  it("AC2: a workspace with no guides has nothing to report", async () => {
    const res = await hub.app.inject({ method: "GET", url: "/api/workspaces/w/link-report" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ checked: 0, pages: [] });
  });

  it("AC2: lists each page's links that lead to no page, file or endpoint", async () => {
    await page("other", "# Other\n");
    await page("start", START);
    const res = await hub.app.inject({ method: "GET", url: "/api/workspaces/w/link-report" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["x-api-id"]).toBe("API-LINK-REPORT");
    expect(res.json()).toEqual({ checked: 2, pages: [{ path: "start", title: "Start", links: ["missing.md", "api:GET /nope", "img/none.png", "gone.md"] }] });
  });
});
