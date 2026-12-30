// US-H6.2: a comment's anchor from a selection on a rendered page. It is made over the same plain text as the hub's
// (plainOf), which isn't quite the rendered text: plainOf writes `a **b**.` as "a b .", the page shows "a b.". So the two
// are matched without the whitespace and marks they differ in, and the quote is cut from the plain text.
import { locateQuote, plainOf, QUOTE_CONTEXT, type TextQuote } from "@beepost-hub/format";

/** What plainOf turns into a space, and whitespace itself. */
const BLANK = /[\s`*_~>|]/;
const ink = (s: string): string => s.split("").filter((c) => !BLANK.test(c)).join("");

/** The text of a rendered page without its blanks, and where in it each text node starts. */
export interface Rendered { text: string; nodes: { at: number; node: Text }[] }

export function renderedText(root: Element): Rendered {
  const nodes: Rendered["nodes"] = [];
  let text = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const part = ink(node.nodeValue ?? "");
    if (!part) continue;
    nodes.push({ at: text.length, node: node as Text });
    text += part;
  }
  return { text, nodes };
}

/** The text node and offset of character `index` of a rendered text. */
function pointAt({ nodes }: Rendered, index: number): [Text, number] {
  const { at, node } = nodes.filter((n) => n.at <= index).at(-1)!;
  let offset = 0;
  for (let seen = at; ; offset++) {
    if (BLANK.test(node.data[offset])) continue;
    if (seen === index) return [node, offset];
    seen++;
  }
}

/**
 * US-H6.6/AC2: the passage of a rendered page that an anchor quotes, found as the hub finds it: by the quote and the text
 * around it. undefined when the page doesn't show that text.
 */
export function rangeOf(rendered: Rendered, anchor: TextQuote): Range | undefined {
  const quote = ink(anchor.quote);
  const found = locateQuote(rendered.text, { quote, prefix: ink(anchor.prefix), suffix: ink(anchor.suffix), offset: anchor.offset });
  if (found === undefined) return undefined;
  const [last, end] = pointAt(rendered, found + quote.length - 1);
  const range = document.createRange();
  range.setStart(...pointAt(rendered, found));
  range.setEnd(last, end + 1);
  return range;
}

/** US-H6.5/AC5: the element of rendered page `root` that an anchor's quote starts in. */
export const placeOf = (root: Element, anchor: TextQuote): Element | undefined =>
  rangeOf(renderedText(root), anchor)?.startContainer.parentElement ?? undefined;

/** The selected text, and the rendered page's text before and after it. */
export interface Selected { text: string; before: string; after: string }

/**
 * The anchor of a selection on a page whose Markdown is `markdown`: a guide's body, an API Reference page's markdown or a
 * notebook doc cell's text (the caller adds `cell`). undefined when the selection isn't in that text.
 */
export function anchorFor(markdown: string, { text, before, after }: Selected): TextQuote | undefined {
  const plain = plainOf(markdown);
  // The plain text's offset of each of its characters that is not blank.
  const offsets: number[] = [];
  for (let i = 0; i < plain.length; i++) if (!BLANK.test(plain[i])) offsets.push(i);
  const quote = ink(text);
  const lead = ink(before);
  const found = locateQuote(ink(plain), { quote, prefix: lead.slice(-QUOTE_CONTEXT), suffix: ink(after).slice(0, QUOTE_CONTEXT), offset: lead.length });
  if (found === undefined) return undefined;
  const start = offsets[found];
  const end = offsets[found + quote.length - 1] + 1;
  return {
    quote: plain.slice(start, end),
    prefix: plain.slice(Math.max(0, start - QUOTE_CONTEXT), start),
    suffix: plain.slice(end, end + QUOTE_CONTEXT),
    offset: start,
  };
}
