// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Keeping a hard-wrapped file hard-wrapped.
 *
 * Plenty of engineers wrap Markdown prose at 80 columns, and every Markdown
 * serialiser in existence emits one long line per paragraph. Editing one
 * sentence would then reflow the paragraph, and a reviewer would see a
 * three-line change where one word moved.
 *
 * So: notice whether the file is hard-wrapped, and if it is, re-wrap the
 * paragraphs we rewrite to the same width.
 *
 * The tricky part is *where* a line may break. `[a link](./with a path.md)` and
 * `` `code span` `` must never be split — the first would stop being a link and
 * the second would stop being code. Wrapping therefore happens between atoms,
 * where an atom is a word or one of those indivisible constructs.
 */

/** Wrap widths outside this range are more likely noise than a convention. */
const MIN_WIDTH = 50;
const MAX_WIDTH = 120;

/**
 * What the user asked for, which is not the same as what a file does.
 *
 * `follow` — the default — means "whatever this file was already doing", and it
 * is the only setting that can never convert a file from one convention to the
 * other behind the user's back. `off` writes one line per paragraph, the shape
 * every Markdown serialiser emits. A number is a column to impose.
 */
export type WrapMode = 'follow' | 'off' | number;

/** The choices offered in Settings → Editor, in order. */
export const WRAP_CHOICES: WrapMode[] = ['follow', 'off', 72, 80, 100];

export function wrapModeLabel(mode: WrapMode): string {
  if (mode === 'follow') return 'Follow the file';
  if (mode === 'off') return 'One long line';
  return `${mode} columns`;
}

/** Read a persisted setting, falling back to `follow` on anything unexpected. */
export function parseWrapMode(raw: string): WrapMode {
  if (raw === 'off') return 'off';
  const n = Number(raw);
  return Number.isInteger(n) && n >= MIN_WIDTH && n <= MAX_WIDTH ? n : 'follow';
}

/** The column a save should wrap to, given what the file itself was doing. */
export function resolveWrapWidth(mode: WrapMode, detected: number | null): number | null {
  if (mode === 'off') return null;
  if (typeof mode === 'number') return mode;
  return detected;
}

/**
 * The column a file wraps its prose at, or `null` when it does not wrap.
 *
 * The evidence for "this file wraps" is a paragraph that actually wrapped, plus
 * the absence of counter-evidence: no prose line anywhere runs past the width
 * that paragraph suggests. A document with one wrapped paragraph and several
 * 300-character ones is not wrapped, whatever that one paragraph looks like.
 *
 * Requiring *two* wrapped paragraphs was the first rule tried, and it missed
 * real files — a page of headings, lists and tables with a single prose
 * paragraph is a common shape for documentation.
 */
export function detectWrapWidth(source: string): number | null {
  const paragraphs = source
    .split(/\n\s*\n/)
    // A file's final newline leaves an empty line on the last paragraph; it is
    // not part of it.
    .map((p) => p.split('\n').filter((l) => l.trim() !== ''))
    // Only plain prose: lists, quotes, tables, fences and headings all have
    // their own line discipline.
    .filter(
      (lines) =>
        lines.length > 0 &&
        lines.every((l) => !/^\s{0,3}([-*+>#|]|\d+[.)]|```|~~~|\s{4})/.test(l)),
    );

  const multiLine = paragraphs.filter((lines) => lines.length > 1);
  if (multiLine.length === 0) return null;

  let width = 0;
  for (const lines of multiLine) {
    // The last line of a paragraph is short by definition; it says nothing
    // about the width the author was aiming for.
    for (const line of lines.slice(0, -1)) width = Math.max(width, line.length);
  }
  if (width < MIN_WIDTH || width > MAX_WIDTH) return null;

  // Counter-evidence: a prose line that blows past the suggested width means
  // the file is not wrapped and that one paragraph is a coincidence.
  const OVERRUN = 20;
  for (const lines of paragraphs) {
    for (const line of lines) {
      if (line.length > width + OVERRUN) return null;
    }
  }
  return width;
}

/** Split into pieces that a line break may fall between, but never inside. */
export function atoms(text: string): string[] {
  const out: string[] = [];
  let i = 0;

  const readDelimited = (open: string, close: string): number => {
    // Returns the index just past `close`, or -1 when unbalanced.
    let depth = 0;
    for (let j = i; j < text.length; j += 1) {
      if (text[j] === '\n') return -1;
      if (text[j] === '\\') {
        j += 1;
        continue;
      }
      if (text[j] === open) depth += 1;
      else if (text[j] === close) {
        depth -= 1;
        if (depth === 0) return j + 1;
      }
    }
    return -1;
  };

  while (i < text.length) {
    if (/\s/.test(text[i])) {
      i += 1;
      continue;
    }
    const start = i;

    if (text[i] === '`') {
      // A code span is delimited by a run of backticks of the same length.
      const run = /^`+/.exec(text.slice(i))![0];
      const end = text.indexOf(run, i + run.length);
      i = end === -1 ? text.length : end + run.length;
    } else if (text[i] === '[' || (text[i] === '!' && text[i + 1] === '[')) {
      if (text[i] === '!') i += 1;
      const afterLabel = readDelimited('[', ']');
      if (afterLabel === -1) {
        i = start + 1;
      } else {
        i = afterLabel;
        // A destination or a reference may follow, and both belong to the link.
        if (text[i] === '(') {
          const afterDest = readDelimited('(', ')');
          i = afterDest === -1 ? i : afterDest;
        } else if (text[i] === '[') {
          const afterRef = readDelimited('[', ']');
          i = afterRef === -1 ? i : afterRef;
        }
      }
    } else if (text[i] === '<') {
      const end = text.indexOf('>', i);
      i = end === -1 ? i + 1 : end + 1;
    }

    // Run on to the end of the word, so `**bold**,` and `word.` stay whole.
    while (i < text.length && !/\s/.test(text[i])) {
      if (text[i] === '`' || text[i] === '[' || text[i] === '<') break;
      i += 1;
    }
    if (i === start) i += 1;
    out.push(text.slice(start, i));
  }

  return out;
}

/**
 * Greedily wrap one paragraph. Atoms longer than the width get a line of their
 * own rather than being broken — a long URL sticking out is better than a URL
 * that no longer works.
 */
export function wrapParagraph(text: string, width: number): string {
  const lines: string[] = [];
  let line = '';
  for (const atom of atoms(text.replace(/\s*\n\s*/g, ' '))) {
    if (line === '') {
      line = atom;
    } else if (line.length + 1 + atom.length <= width) {
      line += ` ${atom}`;
    } else {
      lines.push(line);
      line = atom;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

/**
 * Re-wrap the paragraphs of a serialised block, leaving everything else alone.
 *
 * Lists, quotes and headings keep their own shape: their continuation lines
 * need indentation and markers that this function has no business inventing.
 */
export function rewrap(markdown: string, width: number | null): string {
  if (width === null) return markdown;
  // Only a plain paragraph — one that starts no other construct — is rewrapped.
  if (/^\s{0,3}([-*+>#|]|\d+[.)]|```|~~~|\s{4})/.test(markdown)) return markdown;
  if (markdown.includes('\n\n')) return markdown;
  return wrapParagraph(markdown, width);
}
