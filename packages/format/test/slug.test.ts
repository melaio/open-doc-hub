// US-H2.1/AC4 — heading anchors: one slug function for the portal's heading ids and the search index (US-H2.5).
import { describe, expect, it } from "vitest";
import { headingIds, slugify } from "../src/slug";

const PAGE = [
  { depth: 1, text: "Install the SDK" },
  { depth: 2, text: "Install" },
  { depth: 3, text: "With npm" },
  { depth: 3, text: "With pnpm" },
  { depth: 2, text: "Upgrade" },
  { depth: 3, text: "With npm" },
  { depth: 2, text: "Install" },
  { depth: 2, text: "!!!" },
];

describe("US-H2.1/AC4 heading anchors", () => {
  it("slugify: lower case, accents dropped, words joined by -", () => {
    expect(slugify("Install")).toBe("install");
    expect(slugify("Test your installation!")).toBe("test-your-installation");
    expect(slugify("  Café & crème — v2.1 ")).toBe("cafe-creme-v2-1");
    expect(slugify("API_KEY header")).toBe("api-key-header");
  });

  it("an h3 is prefixed with its h2, a repeat gets -1, the h1 prefixes nothing", () => {
    expect(headingIds(PAGE)).toEqual([
      "install-the-sdk", "install", "install-with-npm", "install-with-pnpm", "upgrade", "upgrade-with-npm", "install-1", "section",
    ]);
  });

  it("spells out the letters that have no accent to drop, as ODF 5.2 does", () => {
    expect(headingIds([{ depth: 2, text: "Trước khi bắt đầu" }, { depth: 3, text: "Đổi mật khẩu" }, { depth: 2, text: "Straße" }])).toEqual([
      "truoc-khi-bat-dau", "truoc-khi-bat-dau-doi-mat-khau", "strasse",
    ]);
  });

  it("is stable: the same headings give the same ids every time", () => {
    expect(headingIds(PAGE)).toEqual(headingIds(PAGE));
  });
});
