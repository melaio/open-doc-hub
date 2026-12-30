// US-H6.2/AC1 — a selection on the rendered page makes an anchor the hub finds in the page's plain text.
import { locateQuote, plainOf } from "@beepost-hub/format";
import { describe, expect, it } from "vitest";
import { anchorFor } from "./anchor";

const PAGE = "# Keys\n\nUse the **api key**, then `api_key` again.\n\nThe api key expires.\n";

describe("US-H6.2/AC1 anchorFor", () => {
  it("quotes the plain text of a selection that crosses Markdown marks", () => {
    const anchor = anchorFor(PAGE, { text: "api key, then api_key", before: "Keys\nUse the ", after: " again.\nThe api key expires." })!;
    const plain = plainOf(PAGE);
    expect(plain.slice(anchor.offset, anchor.offset + anchor.quote.length)).toBe(anchor.quote);
    expect(anchor.quote.startsWith("api key")).toBe(true);
    expect(anchor.quote.endsWith("api key")).toBe(true);
    expect(plain).toContain(anchor.prefix + anchor.quote + anchor.suffix);
    expect(locateQuote(plain, anchor)).toBe(anchor.offset);
  });

  it("picks the selected occurrence of repeated words", () => {
    const anchor = anchorFor(PAGE, { text: "api key", before: "Keys\nUse the api key, then api_key again.\nThe ", after: " expires." })!;
    expect(anchor).toMatchObject({ quote: "api key", offset: plainOf(PAGE).lastIndexOf("api key") });
  });

  it("makes none for text that is not the page's, or for no text", () => {
    expect(anchorFor(PAGE, { text: "Copy page", before: "", after: "" })).toBeUndefined();
    expect(anchorFor(PAGE, { text: " \n", before: "", after: "" })).toBeUndefined();
  });
});
