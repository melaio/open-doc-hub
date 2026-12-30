// US-H9.2: the links a guide page's Markdown makes, for the broken-link report (API-LINK-REPORT): inline links and images,
// reference definitions and api: links; not those inside code. Anchors on the page itself (#…) and external URLs are
// left out: the hub can't tell whether those lead somewhere.

/** A fenced code block, in a list or quote too, to its closing fence or the end of the text. */
const FENCE = /^([ \t]*(?:(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*)(`{3,}|~{3,})[^`\n]*\n[\s\S]*?(?:^[ \t>]*\2[`~]*[ \t]*$|(?![\s\S]))/gm;
/** Inline code: it may span lines, not a blank one, and hold shorter or longer runs of backticks. */
const CODE = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;
/** A list item's marker and the spaces after it. */
const ITEM = /^(?:[-*+]|\d{1,9}[.)])(?:([ \t]+)|$)/;
/** An item that can't start in the middle of a paragraph: an empty one, or one numbered other than 1. */
const WEAK_ITEM = /^(?:(?!1[.)])\d{1,9}[.)]|(?:[-*+]|\d{1,9}[.)])$)/;
const RULE = /^([-*_])[ \t]*(?:\1[ \t]*){2,}$/;
const HEADING = /^#{1,6}(?:[ \t]|$)/;
/** `[text](target)` and `![alt](target)`, the target with or without angle brackets; `[name]: target`. */
const INLINE = /\]\(\s*(?:<([^>\n]*)>|((?:[^\s()]|\([^\s()]*\))+))/g;
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]*)>|(\S+))/gm;
/** `[label](api:METHOD /path)`, whose space INLINE stops at. */
const API_TEXT = /\]\(<?api:([A-Za-z]+)\s+(\/[^\s)>]*)>?\)/g;
const API_URL = /^api:([A-Za-z]+)(?:\s|%20)+(\/\S*)$/;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

const apiLink = (method: string, path: string): string => `api:${method} ${path}`;

/** How an endpoint is named in a set of known ones: `GET /v1/carts`. */
export const endpointKeyOf = (method: string, path: string): string => `${method.toUpperCase()} ${path}`;

/** The endpoint an `api:METHOD /path` link names, as endpointKeyOf writes it; undefined for another link. */
export function apiLinkKey(href: string): string | undefined {
  const m = /^api:([A-Za-z]+) (\/\S*)$/.exec(href);
  return m ? endpointKeyOf(m[1]!, m[2]!) : undefined;
}

/**
 * The text without its indented code blocks: the lines 4 or more columns past the text of the list item they are in (past
 * the margin outside one), after a blank line or a heading; in a quote, counted from its `>`. As CommonMark has it, and so
 * the portal's react-markdown.
 */
function withoutIndentedCode(text: string): string {
  // Per quote depth, the columns where the text of the items around the line starts, the innermost last.
  const quotes: number[][] = [[]];
  let code = false;
  // Whether an indented line can start a code block here: in a paragraph it only goes on with it.
  let open = true;
  return text.split("\n").filter((raw) => {
    const quote = /^ {0,3}>(?: {0,3}>)* ?/.exec(raw)?.[0] ?? "";
    const depth = quote.split(">").length - 1;
    if (depth >= quotes.length) open = true;
    while (quotes.length <= depth) quotes.push([]);
    if (raw.trim()) quotes.length = depth + 1;
    const items = quotes[depth]!;

    // Tabs stop every 4 columns.
    const line = raw.slice(quote.length).replace(/^[ \t]+/, (s) => " ".repeat([...s].reduce((n, c) => (c === "\t" ? n + 4 - (n % 4) : n + 1), 0)));
    let rest = line.trim();
    if (!rest) {
      open = true;
      return true;
    }
    let column = line.search(/\S/);
    if (!open && column >= (items.at(-1) ?? 0) && WEAK_ITEM.test(rest)) return true;
    const starts = ITEM.test(rest) || RULE.test(rest) || HEADING.test(rest);
    if (open || starts) while (items.length && column < items.at(-1)!) items.pop();
    const past = column - (items.at(-1) ?? 0);
    code = past >= 4 && (open || code);
    if (code) return false;
    open = false;
    if (past >= 4) return true;

    for (let m = ITEM.exec(rest); m && !RULE.test(rest); m = ITEM.exec(rest)) {
      const gap = m[1]?.length ?? 1;
      const marker = m[0].length - (m[1]?.length ?? 0);
      // 5 spaces or more after the marker: the item starts with a code block.
      items.push(column + marker + (gap > 4 ? 1 : gap));
      if (gap > 4) {
        open = code = true;
        return false;
      }
      column += marker + gap;
      rest = rest.slice(m[0].length);
      if (!rest) open = true;
    }
    if (HEADING.test(rest) || RULE.test(rest)) open = true;
    return true;
  }).join("\n");
}

/** AC1: the page's links as written, in the order they come, each once (at most 1 000). */
export function linksOf(markdown: string): string[] {
  const text = withoutIndentedCode(markdown.replace(FENCE, "$1")).replace(CODE, "");
  const found: { at: number; href: string }[] = [];
  for (const m of text.matchAll(API_TEXT)) found.push({ at: m.index, href: apiLink(m[1]!, m[2]!) });
  for (const m of [...text.matchAll(INLINE), ...text.matchAll(DEFINITION)]) {
    const href = (m[1] ?? m[2] ?? "").trim();
    // `api:GET` is the start of a `[label](api:GET /path)` link, read above.
    if (!href || href.startsWith("#") || /^api:[A-Za-z]+$/i.test(href)) continue;
    const api = API_URL.exec(href);
    if (api) found.push({ at: m.index, href: apiLink(api[1]!, api[2]!) });
    else if (!EXTERNAL.test(href)) found.push({ at: m.index, href });
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.href))].slice(0, 1000);
}
