// US-H7.4/AC2 — images and files next to the pages render through API-GUIDE-ASSET, by the renderer the portal
// (SCR-GUIDE-DETAIL) and the editor's preview (SCR-MANAGE-CONTENT) share; both pass the page's path (their own tests).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "../Markdown";
import { assetPathOf, guideMarkdown } from "./markdown";

const A = "/api/workspaces/acme/guide-assets";

const html = (text: string, page?: string): string =>
  renderToStaticMarkup(createElement(Markdown, { text, remarkPlugins: [[guideMarkdown, { ws: "acme", endpoints: new Set<string>(), editor: false, page }]] }));
const srcs = (h: string): string[] => [...h.matchAll(/src="([^"]*)"/g)].map((m) => m[1]!);
// Only the links: React adds <link rel="preload" href=…> for each image.
const hrefs = (h: string): string[] => [...h.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]!);

describe("US-H7.4/AC2 images next to the pages", () => {
  it("![](./img/shot.png) and ![](../assets/x.svg) render through API-GUIDE-ASSET", () => {
    const out = html("![](./img/shot.png)\n\n![](../assets/x.svg)\n", "guide/intro");
    expect(srcs(out)).toEqual([`${A}/guide/img/shot.png`, `${A}/assets/x.svg`]);
  });

  it("a folder's page, a root page, encoded names, a reference image and a link to a PDF", () => {
    expect(srcs(html("![](img/a.webp)", "guide/index"))).toEqual([`${A}/guide/img/a.webp`]);
    const out = html("![a](img/My%20shot.PNG) ![b][s] [Spec](files/spec.pdf)\n\n[s]: <./Ảnh.jpg>\n", "top");
    expect(srcs(out)).toEqual([`${A}/img/My%20shot.PNG`, `${A}/${encodeURIComponent("Ảnh")}.jpg`]);
    expect(hrefs(out)).toEqual([`${A}/files/spec.pdf`]);
  });

  it("what is not a relative link to a file the hub serves stays as written", () => {
    const out = html("![](https://cdn.test/x.png) ![](/static/x.png) ![](../../out.png) ![](./notes.txt) [doc](./other.md)\n", "guide/intro");
    expect(srcs(out)).toEqual(["https://cdn.test/x.png", "/static/x.png", "../../out.png", "./notes.txt"]);
    expect(hrefs(out)).toEqual(["./other.md"]);
    // Without the page's path nothing is resolved.
    expect(srcs(html("![](./img/shot.png)"))).toEqual(["./img/shot.png"]);
  });

  it("assetPathOf resolves a link from the page's folder and refuses one that leads out", () => {
    expect(assetPathOf("guide/intro", "./img/shot.png")).toBe("guide/img/shot.png");
    expect(assetPathOf("guide/intro", "../assets/x.svg")).toBe("assets/x.svg");
    expect(assetPathOf("guide/intro", "img/a%20b.png?v=2#top")).toBe("guide/img/a b.png");
    expect(assetPathOf("guide/intro", "../../x.png")).toBeUndefined();
    expect(assetPathOf("top", "../x.png")).toBeUndefined();
    expect(assetPathOf("guide/intro", "#x")).toBeUndefined();
    expect(assetPathOf("guide/intro", "mailto:x@y.test")).toBeUndefined();
  });
});
