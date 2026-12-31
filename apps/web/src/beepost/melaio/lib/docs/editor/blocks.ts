// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Splitting a Markdown file into top-level blocks, without losing a byte.
 *
 * This is the foundation of the whole editing story. A WYSIWYG editor normally
 * has to re-serialise the entire document on every save, which silently
 * rewrites the parts the user never touched: list markers change, emphasis
 * switches from `_` to `*`, hard wraps collapse. In a knowledge base under
 * version control that turns a one-word fix into a hundred-line diff.
 *
 * So we cut the file into blocks first, keep each block's exact source, and on
 * save re-serialise **only the blocks that actually changed**. Everything else
 * is written back verbatim.
 *
 * The invariant that makes that safe, and which the tests enforce:
 *
 *     split(source).map(b => b.text).join('') === source
 *
 * Each block therefore carries its own trailing blank lines. Nothing lives
 * between blocks.
 *
 * This is not a Markdown parser. It only needs to know where one top-level
 * block ends and the next begins, which is a much smaller problem than knowing
 * what any of them mean.
 */

export type BlockKind =
  /** YAML front matter. Metadata, and never rendered. */
  | 'frontmatter'
  /** ``` or ~~~ fence, including mermaid. */
  | 'fence'
  /** An indented code block. */
  | 'indented-code'
  /** A `| a | b |` table. */
  | 'table'
  /** A raw HTML block. */
  | 'html'
  /** `<details><summary>…</summary> … </details>`: a toggle. */
  | 'toggle'
  /** A `:::tabs` or `:::columns` container, or a `:::note` callout. */
  | 'directive'
  /** `[label]: ./target.md` and footnote definitions. */
  | 'definition'
  /** Everything the rich editor can round-trip: prose, headings, lists, quotes. */
  | 'prose';

export interface Block {
  kind: BlockKind;
  /** Exact source, including the blank lines that follow it. */
  text: string;
  /** 0-based line where the block starts, for diagnostics. */
  line: number;
}

/**
 * Blocks the rich editor may take apart and rebuild. Everything else is shown
 * as-is and written back untouched, because a round trip through the editor
 * would not be faithful.
 */
export const EDITABLE: ReadonlySet<BlockKind> = new Set<BlockKind>(['prose', 'fence', 'table', 'toggle', 'directive']);

const FENCE = /^(\s{0,3})(`{3,}|~{3,})(.*)$/;
const DETAILS_OPEN = /^\s{0,3}<details[\s>]/i;
const DETAILS_CLOSE = /<\/details>\s*$/i;
/** `:::tabs`, `::::columns` — the colon count pairs the opener with its closer. */
export const DIRECTIVE_OPEN = /^(:{3,})\s*(tabs|columns|note|info|tip|hint|important|warning|caution|danger|attention|error)\b(.*)$/;
const TABLE_DELIMITER = /^\s{0,3}\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const DEFINITION = /^\s{0,3}\[[^\]]+\]:\s/;
const HTML_OPEN = /^\s{0,3}<(\/?[A-Za-z][A-Za-z0-9-]*|!--)/;
const HEADING = /^\s{0,3}#{1,6}(\s|$)/;
/**
 * A list or quote that may start right under a paragraph line (CommonMark): an
 * item needs text (a bare `-` underlines a heading), a numbered one starts at 1.
 */
const INTERRUPTS = /^\s{0,3}(>|([-*+]|1[.)])\s+\S)/;

export function split(source: string): Block[] {
  const lines = source.split('\n');
  // `split` on the final newline produces a trailing empty string that is not
  // a line. Remembering it separately keeps the join invariant exact.
  const trailingNewline = lines.length > 0 && lines[lines.length - 1] === '';
  if (trailingNewline) lines.pop();

  const blocks: Block[] = [];
  let i = 0;
  // First line not yet claimed by a block. Blank lines between blocks belong to
  // whichever block comes next, so that nothing lives in the gaps — including
  // blank lines at the very top of the file.
  let pending = 0;

  const emit = (kind: BlockKind, from: number, to: number) => {
    // Absorb the blank lines that follow too, so a block owns its own spacing.
    let end = to;
    while (end < lines.length && lines[end].trim() === '') end += 1;
    const isLast = end >= lines.length;
    const text =
      lines.slice(pending, end).join('\n') + (isLast ? (trailingNewline ? '\n' : '') : '\n');
    blocks.push({ kind, text, line: from });
    pending = end;
    i = end;
  };

  // Front matter, only at the very top.
  if (lines[0]?.trim() === '---') {
    for (let j = 1; j < lines.length; j += 1) {
      const t = lines[j].trim();
      if (t === '---' || t === '...') {
        emit('frontmatter', 0, j + 1);
        break;
      }
    }
  }

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') {
      i += 1;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[2][0];
      const width = fence[2].length;
      let j = i + 1;
      while (j < lines.length) {
        const close = FENCE.exec(lines[j]);
        if (close && close[2][0] === marker && close[2].length >= width && !close[3].trim()) {
          j += 1;
          break;
        }
        j += 1;
      }
      // An unterminated fence runs to the end of the file, which is what every
      // Markdown renderer does and what a half-typed document looks like.
      emit('fence', i, j);
      continue;
    }

    // An indented code block, but only where it cannot be list continuation.
    if (/^(\t| {4})/.test(line) && !insideList(lines, i)) {
      let j = i;
      while (j < lines.length && (/^(\t| {4})/.test(lines[j]) || lines[j].trim() === '')) j += 1;
      while (j > i && lines[j - 1].trim() === '') j -= 1;
      emit('indented-code', i, j);
      continue;
    }

    // A toggle runs to its matching </details>, blank lines and all.
    if (DETAILS_OPEN.test(line)) {
      let depth = 0;
      let j = i;
      for (; j < lines.length; j += 1) {
        depth += (lines[j].match(/<details[\s>]/gi) ?? []).length;
        depth -= (lines[j].match(/<\/details>/gi) ?? []).length;
        if (depth <= 0 && DETAILS_CLOSE.test(lines[j])) break;
      }
      if (j < lines.length) {
        emit('toggle', i, j + 1);
        continue;
      }
      // Unclosed: fall through and let it be HTML, frozen as it is.
    }

    if (DIRECTIVE_OPEN.test(line)) {
      const j = directiveEnd(lines, i);
      if (j >= 0) {
        emit('directive', i, j + 1);
        continue;
      }
    }

    if (DEFINITION.test(line)) {
      let j = i;
      while (j < lines.length && DEFINITION.test(lines[j])) j += 1;
      emit('definition', i, j);
      continue;
    }

    if (HTML_OPEN.test(line)) {
      let j = i;
      // A comment runs to its `-->`, blank lines and all (CommonMark's HTML block 2): Publish keeps a diagram's D2 in one.
      if (/^\s{0,3}<!--/.test(line)) {
        const from = line.indexOf('<!--') + 4;
        while (j < lines.length && !lines[j].includes('-->', j === i ? from : 0)) j += 1;
      }
      while (j < lines.length && lines[j].trim() !== '') j += 1;
      emit('html', i, j);
      continue;
    }

    // A table is a header row followed by a delimiter row.
    if (line.includes('|') && i + 1 < lines.length && TABLE_DELIMITER.test(lines[i + 1])) {
      let j = i;
      while (j < lines.length && lines[j].trim() !== '') j += 1;
      emit('table', i, j);
      continue;
    }

    // Prose: everything up to the next blank line, or the next block that
    // starts something else. A blank line inside a list keeps the list going,
    // which is why lists are scanned rather than cut at the first gap.
    let j = i;
    if (isListStart(line)) {
      j = scanList(lines, i);
    } else {
      while (j < lines.length && lines[j].trim() !== '') {
        // A fence or table can begin immediately after a paragraph line.
        if (j > i && (FENCE.test(lines[j]) || HTML_OPEN.test(lines[j]))) break;
        // So can a list, a quote or a heading, and a heading is one line: kept
        // together they parse to two nodes, and the block would be frozen.
        if (j > i && (INTERRUPTS.test(lines[j]) || HEADING.test(lines[j]) || HEADING.test(lines[j - 1]))) break;
        j += 1;
      }
    }
    emit('prose', i, j);
  }

  // A file of nothing but whitespace still has to come back out unchanged.
  if (pending < lines.length) {
    const text = lines.slice(pending).join('\n') + (trailingNewline ? '\n' : '');
    blocks.push({ kind: 'prose', text, line: pending });
  }

  return blocks;
}

/**
 * The line that closes the `:::` container opened at `start`, or -1. Openers
 * (`:::name …`) and closers (a bare `:::`) are counted, so hand-written nesting
 * with equal colon counts works too; fenced code inside is skipped.
 */
export function directiveEnd(lines: string[], start: number, end = lines.length): number {
  let depth = 0;
  let fence: string | null = null;
  for (let j = start; j < end; j += 1) {
    const f = FENCE.exec(lines[j]);
    if (f) {
      if (fence === null) fence = f[2];
      else if (f[2][0] === fence[0] && f[2].length >= fence.length && !f[3].trim()) fence = null;
      continue;
    }
    if (fence !== null) continue;
    if (/^:{3,}\s*[A-Za-z]/.test(lines[j])) depth += 1;
    else if (/^:{3,}\s*$/.test(lines[j])) {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return -1;
}

const LIST_START = /^\s{0,3}([-*+]|\d{1,9}[.)])(\s|$)/;
const QUOTE_START = /^\s{0,3}>/;

function isListStart(line: string): boolean {
  return LIST_START.test(line) || QUOTE_START.test(line);
}

/**
 * Which construct a line begins, or `null` for anything else.
 *
 * The distinction matters because a block must parse to exactly *one* node —
 * `blockToNode` freezes anything that does not. A bullet list followed by an
 * ordered list is two nodes, so it has to be two blocks.
 */
type Marker = 'bullet' | 'ordered' | 'quote';

function markerOf(line: string): Marker | null {
  if (QUOTE_START.test(line)) return 'quote';
  const m = LIST_START.exec(line);
  if (!m) return null;
  return /\d/.test(m[1]) ? 'ordered' : 'bullet';
}

/**
 * Follow a list — or a block quote — to its end.
 *
 * A single blank line inside one does not end it; two do, and so does a
 * non-indented line that starts something else.
 *
 * "Something else" includes *a different kind of list*, which is the subtle
 * part. This function used to continue across a blank line whenever the next
 * line was any list-or-quote marker, so
 *
 *     - bullet
 *
 *     1. ordered
 *
 * came out as one block. That block parses to two top-level nodes, and
 * `blockToNode` freezes anything that is not exactly one — so an ordinary pair
 * of lists turned into an uneditable source box in the editor. Continuation now
 * requires indentation, or the *same* marker the block started with.
 */
function scanList(lines: string[], start: number): number {
  const kind = markerOf(lines[start]);
  let j = start;
  let lastContent = start;
  while (j < lines.length) {
    const line = lines[j];
    if (line.trim() === '') {
      // A blank line ends a quote: "> a", blank, "> b" are two quotes (and
      // the second may be a callout).
      if (kind === 'quote') break;
      // Two blank lines in a row close the list.
      if (j + 1 >= lines.length || lines[j + 1].trim() === '') break;
      // So does a following line that is neither indented nor more of the same.
      const next = lines[j + 1];
      if (!/^(\t| {2,})/.test(next) && markerOf(next) !== kind) break;
      j += 1;
      continue;
    }
    if (j > start && !/^(\t| {1,})/.test(line)) {
      const here = markerOf(line);
      // A different construct starting flush left ends this one — a quote after
      // a list, or a list after a quote, is a sibling rather than a child.
      if (here !== null && here !== kind) break;
      if (here === null) {
        // A flush-left paragraph line right after an item is lazy continuation,
        // which belongs to the list. A heading or fence does not.
        if (
          FENCE.test(line) ||
          /^\s{0,3}#{1,6}\s/.test(line) ||
          /^\s{0,3}(-{3,}|_{3,}|\*{3,})\s*$/.test(line)
        ) {
          break;
        }
      }
    }
    lastContent = j;
    j += 1;
  }
  return lastContent + 1;
}

/** Indented lines directly after a list belong to it, not to a code block. */
function insideList(lines: string[], i: number): boolean {
  for (let j = i - 1; j >= 0; j -= 1) {
    if (lines[j].trim() === '') continue;
    return isListStart(lines[j]) || /^(\t| {1,})/.test(lines[j]);
  }
  return false;
}
