// Anchors on a page's text (US-H6.2), like the W3C TextQuoteSelector: a quote, the text around it and an offset hint, over
// the page's plain text. The server and the web UI share this file, so they agree on offsets (UTF-16 code units).

/** A passage of a plain text. prefix and suffix: the text just before and after it; offset: where it was last found. */
export interface TextQuote { quote: string; prefix: string; suffix: string; offset: number }

/** How much text around a quote a new anchor keeps on each side. */
export const QUOTE_CONTEXT = 32;

/** Markdown as the plain text a reader sees, for anchors, search snippets and previews. */
export function plainOf(markdown: string): string {
  return markdown
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/[`*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** How many characters `a` and `b` share from their start. */
function sharedStart(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** How many characters `a` and `b` share at their end. */
function sharedEnd(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/**
 * Where the quote is in `text` now; undefined when it is gone. Of several occurrences, the one whose surroundings share
 * the most with prefix and suffix; of equal ones, the nearest to the old offset.
 */
export function locateQuote(text: string, { quote, prefix, suffix, offset }: TextQuote): number | undefined {
  if (!quote) return undefined;
  let best: number | undefined;
  let bestScore = -1;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    const score = sharedEnd(text.slice(Math.max(0, at - prefix.length), at), prefix) + sharedStart(text.slice(end, end + suffix.length), suffix);
    if (best === undefined || score > bestScore || (score === bestScore && Math.abs(at - offset) < Math.abs(best - offset))) {
      best = at;
      bestScore = score;
    }
  }
  return best;
}
