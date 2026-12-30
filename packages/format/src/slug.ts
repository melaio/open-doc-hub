// Heading anchors (US-H2.1/AC4): the one slug function of the docs portal's heading ids, shared with the search index
// (US-H2.5) so that a search hit opens a page at the same anchor the page gives its heading.

/** A heading's text as an anchor: lower case, accents dropped, letters and digits kept, everything else one `-`. */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

const LETTERS: Record<string, string> = { đ: "d", ð: "d", ł: "l", ø: "o", ı: "i", ß: "ss", æ: "ae", œ: "oe" };

/** Lower-case text with the letters no accent rule splits spelled out, as in ODF's rule 5.2 (`đ` → `d`). */
export const plainLetters = (text: string): string => text.replace(/[đðłøıßæœ]/g, (c) => LETTERS[c]!);

/**
 * US-H5.5: a public URL's slug: slugify kept to a–z, 0–9 and single `-` (`đ` → `d`, other letters outside a–z dropped),
 * at most `max` characters; "" when nothing is left.
 */
export function urlSlug(text: string, max = 60): string {
  return slugify(text.replace(/[đĐ]/g, "d"))
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
}

export interface HeadingText { depth: number; text: string }

/**
 * The ids of a page's headings, in page order. An h2 is its own slug (`Install` → `install`); a deeper heading is
 * prefixed with the id of the heading it sits under (`With npm` under `Install` → `install-with-npm`), so the same
 * sub-heading in two sections gets two anchors. A repeated id gets `-1`, `-2`…; a heading with no letter or digit is
 * `section`. The h1 (the page's title) prefixes nothing. The same headings always give the same ids.
 */
export function headingIds(headings: readonly HeadingText[]): string[] {
  const seen = new Map<string, number>();
  const open: { depth: number; id: string }[] = [];
  return headings.map(({ depth, text }) => {
    while (open.length && open[open.length - 1]!.depth >= depth) open.pop();
    const own = plainLetters(slugify(text)) || "section";
    const parent = depth > 2 ? open[open.length - 1]?.id : undefined;
    const base = parent ? `${parent}-${own}` : own;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const id = n ? `${base}-${n}` : base;
    if (depth >= 2) open.push({ depth, id });
    return id;
  });
}
