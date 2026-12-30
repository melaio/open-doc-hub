// US-H6.2: a comment thread's anchor, the selected text it is about. Its offset counts in the plain text (plainOf) of the
// page, or of one doc cell on a notebook; finding a quote again is shared with the web UI (packages/format).
import { locateQuote, type TextQuote } from "@beepost-hub/format";
import { HubError } from "../storage/errors";

/** cell: on a notebook only, the doc cell's index in the notebook's cells. */
export interface Anchor extends TextQuote { cell?: number }

/** What anchors point into: a page's plain text; a notebook's, cell by cell (undefined: not a doc cell). */
export type PageText = string | (string | undefined)[];

export const MAX_QUOTE_CHARS = 10_000;
export const MAX_CONTEXT_CHARS = 200;

/** AC1, AC5: a request's anchor, at the offset its quote has now; 400 when it is malformed or not in the page's text. */
export function anchorOf(input: unknown, page: PageText | undefined): Anchor {
  if (page === undefined) throw new HubError(400, "this page has no text of its own to comment on");
  const { quote, prefix, suffix, offset, cell } = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (typeof quote !== "string" || typeof prefix !== "string" || typeof suffix !== "string" || !quote.trim()) {
    throw new HubError(400, "an anchor has a quote, a prefix and a suffix");
  }
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw new HubError(400, "an anchor's offset is a position in the page's text");
  if (quote.length > MAX_QUOTE_CHARS || prefix.length > MAX_CONTEXT_CHARS || suffix.length > MAX_CONTEXT_CHARS) {
    throw new HubError(400, `an anchor's quote has at most ${MAX_QUOTE_CHARS} characters, its prefix and suffix ${MAX_CONTEXT_CHARS}`);
  }
  const anchor: Anchor = { quote, prefix, suffix, offset };
  let text: string | undefined;
  if (typeof page === "string") {
    if (cell !== undefined) throw new HubError(400, "only a notebook's anchor names a cell");
    text = page;
  } else {
    text = typeof cell === "number" ? page[cell] : undefined;
    if (text === undefined) throw new HubError(400, "a notebook's anchor names one doc cell");
    anchor.cell = cell as number;
  }
  const at = locateQuote(text, anchor);
  if (at === undefined) throw new HubError(400, "the selected text isn't in the page's current text");
  return { ...anchor, offset: at };
}

/** AC2, AC3: the anchor where its quote is now, its quote, prefix and suffix as they were; undefined when it is gone (AC4). */
export function reanchor(anchor: Anchor, page: PageText): Anchor | undefined {
  const text = typeof page === "string" ? page : page[anchor.cell ?? -1];
  const at = text === undefined ? undefined : locateQuote(text, anchor);
  if (at !== undefined) return { ...anchor, offset: at };
  if (typeof page === "string") return undefined;
  // Cells have no id and one added or removed above shifts the others: the anchor follows its cell only when another one
  // has the quote with all the text that was around it.
  const passage = anchor.prefix + anchor.quote + anchor.suffix;
  if (passage === anchor.quote) return undefined;
  const cell = page.findIndex((t) => t?.includes(passage));
  return cell < 0 ? undefined : { ...anchor, cell, offset: page[cell]!.indexOf(passage) + anchor.prefix.length };
}
