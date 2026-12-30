// Names, slugs and natural order: rules 3.3, 4.4 to 4.6 and 5.2 of standard/odf/v1.md.

const LETTERS: Record<string, string> = { đ: "d", ð: "d", ł: "l", ø: "o", ı: "i", ß: "ss", æ: "ae", œ: "oe" };

/** Steps 1 to 3 of rule 5.2: accents dropped, lower case, special letters spelled out. */
const fold = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[đðłøıßæœ]/g, (c) => LETTERS[c]!);

/** A text as a slug (rule 5.2). */
export const slugify = (text: string): string =>
  fold(text)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "")
    .normalize("NFC") || "item";

/** A name without its extension, split into its number prefix (rule 4.4) and the rest. */
export function splitPrefix(stem: string): { prefix?: number; rest: string } {
  const m = /^(\d{1,3})[-_ ]+(.+)$/s.exec(stem);
  return m ? { prefix: Number(m[1]), rest: m[2]! } : { rest: stem };
}

/** A name without its extension as a title (rule 3.3); a name of separators only stays as it is. */
export function humanize(stem: string): string {
  const text = splitPrefix(stem).rest.replace(/[-_ ]+/g, " ").trim();
  return text ? text.replace(/^./su, (c) => c.toUpperCase()) : stem;
}

/** A UTF-16 unit's rank by code point: surrogates come after U+E000 to U+FFFF. */
const rank = (unit: number): number => (unit >= 0xe000 ? unit - 0x800 : unit >= 0xd800 ? unit + 0x2000 : unit);

export function byCodePoint(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== y) return rank(x) - rank(y);
  }
  return a.length - b.length;
}

/** A title cut into digit runs (without leading zeros) and single characters, for `byNaturalOrder`. */
export const naturalKey = (title: string): string[] =>
  (fold(title).match(/[0-9]+|[^0-9]/gu) ?? []).map((part) => part.replace(/^0+(?=[0-9])/, ""));

const isNumber = (part: string): boolean => /^[0-9]/.test(part);

/** Natural order (rule 4.6) of two `naturalKey`s. */
export function byNaturalOrder(a: string[], b: string[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x === y) continue;
    // Of two numbers without leading zeros, the longer one is the larger.
    if (isNumber(x) && isNumber(y) && x.length !== y.length) return x.length - y.length;
    return byCodePoint(x, y);
  }
  return a.length - b.length;
}
