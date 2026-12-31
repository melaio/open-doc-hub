// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Markdown ⇄ editor document, block by block.
 *
 * The point of this module is a promise: **saving a document you did not edit
 * changes nothing, and saving one you did edit changes only what you touched.**
 *
 * It works because ProseMirror's document is a persistent data structure.
 * Editing one paragraph produces a new node for that paragraph and leaves every
 * other node the same object it was before. So we can record each block's
 * original source in a `WeakMap` keyed by node identity, and on save ask each
 * top-level node whether it is still the one we parsed. If it is, its bytes go
 * back untouched. If it is not, and only then, it is re-serialised.
 *
 * No dirty flags, no diffing, no heuristics — the editor's own data structure
 * answers the question exactly.
 */

import MarkdownIt from 'markdown-it';
import { MarkdownParser, MarkdownSerializer, defaultMarkdownParser, defaultMarkdownSerializer, type MarkdownSerializerState } from 'prosemirror-markdown';
import { Fragment, type Node as PMNode } from 'prosemirror-model';
import { DIRECTIVE_OPEN, EDITABLE, directiveEnd, split, type BlockKind } from './blocks';
import { detectWrapWidth, rewrap } from './wrap';
import { editorSchema } from './schema';

/** Original source for every block that has not been edited yet. */
export type SourceMap = WeakMap<PMNode, string>;

/**
 * The order the untouched blocks had on disk. Dragging a block moves the same
 * node, so its source is still known — but the file did change, and the
 * "changed" count and the Save button must say so.
 */
const savedOrder = new WeakMap<SourceMap, PMNode[]>();

function knownOrder(doc: PMNode, sources: SourceMap): PMNode[] {
  const out: PMNode[] = [];
  doc.forEach((node) => { if (sources.get(node)) out.push(node); });
  return out;
}

/** The document's blocks as they stand are the file's: after a change from outside the editor was put in it. */
export function adoptOrder(doc: PMNode, sources: SourceMap): void {
  savedOrder.set(sources, knownOrder(doc, sources));
}

/** Blocks that moved: how many known blocks are not where they were. */
function moved(doc: PMNode, sources: SourceMap): number {
  const before = savedOrder.get(sources);
  if (!before) return 0;
  const now = knownOrder(doc, sources);
  const kept = now.filter((n) => before.includes(n));
  const was = before.filter((n) => now.includes(n));
  let n = 0;
  kept.forEach((node, i) => { if (was[i] !== node) n += 1; });
  return n;
}

export interface ParsedDocument {
  doc: PMNode;
  sources: SourceMap;
  /**
   * The column this file wraps prose at, or `null` when it does not wrap.
   * Rewritten paragraphs follow it, so editing a sentence in a hard-wrapped
   * document does not reflow the paragraph around it.
   */
  wrapWidth: number | null;
}

// ---------------------------------------------------------------------------
// Markdown → document
// ---------------------------------------------------------------------------

// CommonMark plus the two GFM pieces the editor now edits itself: pipe tables
// and ~~strikethrough~~. Raw HTML stays off — HTML blocks are frozen.
const tokenizer = MarkdownIt('commonmark', { html: false }).enable(['table', 'strikethrough']);

tokenizer.inline.ruler.before('link', 'api_link', (state, silent) => {
  const m = /^\[([^\]\n]+)\]\(<?(api:[A-Za-z]+)\s+(\/[^\s)>]*)>?\)/.exec(state.src.slice(state.pos, state.posMax));
  if (!m) return false;
  if (!silent) {
    const { pos, posMax } = state;
    state.push('link_open', 'a', 1).attrs = [['href', `${m[2]} ${m[3]}`]];
    state.pos = pos + 1;
    state.posMax = pos + 1 + m[1].length;
    state.md.inline.tokenize(state);
    state.push('link_close', 'a', -1);
    state.pos = pos;
    state.posMax = posMax;
  }
  state.pos += m[0].length;
  return true;
});

const alignOf = (tok: { attrGet(name: string): string | number | null }) =>
  /text-align:\s*(left|center|right)/.exec(String(tok.attrGet('style') ?? ''))?.[1] ?? null;

const parser = new MarkdownParser(editorSchema, tokenizer, {
  ...defaultMarkdownParser.tokens,
  table: { block: 'table' },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: 'table_row' },
  th: { block: 'table_header', getAttrs: (tok) => ({ align: alignOf(tok) }) },
  td: { block: 'table_cell', getAttrs: (tok) => ({ align: alignOf(tok) }) },
  s: { mark: 'strike' },
});

const TASK = /^\[([ xX])\]\s+/;

export interface SourceOptions {
  /** Pages: a ```d2 fence is a diagram block (P2); repo files keep it as code. */
  diagrams?: boolean;
}

export function fromSource(source: string, opts: SourceOptions = {}): ParsedDocument {
  const sources: SourceMap = new WeakMap();
  const nodes: PMNode[] = [];

  for (const block of split(source)) {
    let node = blockToNode(block.kind, block.text);
    if (opts.diagrams) node = withDiagrams(node);
    sources.set(node, block.text);
    nodes.push(node);
  }

  // Always end on somewhere to type.
  //
  // Without this, a document whose last block is a table or a fence has no
  // position after it, and a new note is nothing but its own title. The
  // paragraph is recorded with an empty source, so a document that opens and
  // closes untouched still writes back byte for byte — it only becomes real
  // if something is typed into it.
  const last = nodes[nodes.length - 1];
  if (!last || !isEmptyParagraph(last)) {
    const empty = editorSchema.nodes.paragraph.create();
    sources.set(empty, '');
    nodes.push(empty);
  }

  const doc = editorSchema.topNodeType.create(null, nodes);
  savedOrder.set(sources, knownOrder(doc, sources));
  return { doc, sources, wrapWidth: detectWrapWidth(source) };
}

/** A ```beepost <file> fence with nothing in it: the live card of that notebook (US-P97.5.3). */
const EMBED_CLOSE = /^ {0,3}(?:`{3,}|~{3,})\s*$/;
function notebookFence(text: string): PMNode | null {
  const lines = text.replace(/\n+$/, '').split('\n');
  const info = /^ {0,3}`{3,}\s*(.*)$/.exec(lines[0] ?? '')?.[1]?.trim() ?? '';
  const [lang, arg = ''] = info.split(/\s+/);
  if (lang.toLowerCase() !== 'beepost' || !arg) return null;
  if (!EMBED_CLOSE.test(lines[lines.length - 1] ?? '') || lines.slice(1, -1).join('').trim()) return null;
  const file = arg.replace(/^\.melaio\/beepost\//i, '');
  // A path outside the notebooks stays a card: the card explains the refusal, and nothing is read (AC5).
  return editorSchema.nodes.beepost.create({ file });
}

function blockToNode(kind: BlockKind, text: string): PMNode {
  if (kind === 'fence') {
    const embed = notebookFence(text);
    if (embed) return embed;
  }
  if (!EDITABLE.has(kind)) return frozen(kind, text);
  if (kind === 'toggle') return parseToggle(text) ?? frozen('html', text);
  if (kind === 'directive') return parseDirective(text) ?? frozen('html', text);

  let parsed: PMNode | null;
  try {
    parsed = parser.parse(text);
  } catch {
    // A block the parser chokes on is still a block. Freeze it rather than
    // lose it.
    return frozen(kind, text);
  }

  // A source block must map to exactly one node, or the recorded source would
  // cover several nodes and be written out more than once. Anything else is
  // preserved as source instead of guessed at.
  if (!parsed || parsed.childCount !== 1) {
    if (parsed && parsed.childCount === 0) {
      return editorSchema.nodes.paragraph.create();
    }
    return frozen(kind, text);
  }

  return withAuthorsConventions(parsed.child(0), text);
}

/** The blocks inside a container (toggle, tab, column), parsed the same way as the file's. */
function parseBlocks(md: string): PMNode[] {
  const out = split(md.replace(/^\n+/, ''))
    .map((b) => blockToNode(b.kind, b.text))
    .filter((n) => !isEmptyParagraph(n));
  return out.length ? out : [editorSchema.nodes.paragraph.create()];
}

/** `<details [open]><summary>Title</summary> … </details>` → a toggle. */
function parseToggle(text: string): PMNode | null {
  const m = /^\s*<details(\s+open)?[^>]*>\s*(?:<summary>([\s\S]*?)<\/summary>)?([\s\S]*)<\/details>\s*$/i.exec(text);
  if (!m) return null;
  const summary = unescapeHtml((m[2] ?? '').replace(/<[^>]+>/g, '').trim());
  return editorSchema.nodes.toggle.create({ summary, open: !!m[1] }, parseBlocks(m[3].trim() + '\n'));
}

/**
 * `:::note`, `:::warning Title`… (a callout) and `:::tabs` / `:::columns` containers. Each child opens with fewer colons than
 * its parent (`:::tab Title` … `:::`), so containers nest without ambiguity.
 */
function parseDirective(text: string): PMNode | null {
  const lines = text.replace(/\n+$/, '').split('\n');
  const head = DIRECTIVE_OPEN.exec(lines[0]);
  if (!head || !/^:{3,}\s*$/.test(lines[lines.length - 1])) return null;
  if (head[2] !== 'tabs' && head[2] !== 'columns') {
    const kind = ADMONITION_KIND[head[2]] ?? head[2];
    return editorSchema.nodes.callout.create({ kind, admonition: head[2], title: head[3].trim() }, parseBlocks(lines.slice(1, -1).join('\n') + '\n'));
  }
  const kind = head[2];
  const childName = kind === 'tabs' ? 'tab' : 'column';
  const body = lines.slice(1, -1);
  const children: PMNode[] = [];
  for (let i = 0; i < body.length; i += 1) {
    if (!body[i].trim()) continue;
    const open = new RegExp(`^(:{3,})\\s*${childName}\\b\\s*(.*)$`).exec(body[i]);
    if (!open) return null; // stray content between children: keep the source as it is
    const j = directiveEnd(body, i);
    if (j < 0) return null;
    const content = parseBlocks(body.slice(i + 1, j).join('\n') + '\n');
    const title = open[2].trim().replace(/^"(.*)"$/, '$1');
    children.push(kind === 'tabs'
      ? editorSchema.nodes.tab.create({ title: title || `Tab ${children.length + 1}` }, content)
      : editorSchema.nodes.column.create(null, content));
    i = j;
  }
  try {
    const node = editorSchema.nodes[kind].createChecked(null, children);
    return node;
  } catch {
    return null; // e.g. one column, or five
  }
}

/** Names that mean another kind, as the reader draws them (renderer.ts). */
const ADMONITION_KIND: Record<string, string> = { hint: 'tip', attention: 'warning', error: 'danger' };

/** GitHub's five kinds, plus INFO and DANGER, which a forge shows as a plain quote. Same list as renderer.ts. */
const ALERT = /^\[!(NOTE|INFO|TIP|IMPORTANT|WARNING|CAUTION|DANGER)\]\s*/i;

/** `> [!NOTE]` … — a GitHub/GitLab alert — is a callout, not a quote. */
function asCallout(node: PMNode): PMNode | null {
  if (node.type.name !== 'blockquote') return null;
  const first = node.firstChild;
  const lead = first?.firstChild;
  if (first?.type.name !== 'paragraph' || !lead?.isText) return null;
  const m = ALERT.exec(lead.text ?? '');
  if (!m) return null;
  const rest = (lead.text ?? '').slice(m[0].length);
  const inline: PMNode[] = [];
  if (rest) inline.push(editorSchema.text(rest, lead.marks));
  first.forEach((c, _o, i) => { if (i > 0) inline.push(c); });
  const children: PMNode[] = [];
  if (inline.length) children.push(editorSchema.nodes.paragraph.create(first.attrs, inline));
  node.forEach((c, _o, i) => { if (i > 0) children.push(c); });
  if (!children.length) children.push(editorSchema.nodes.paragraph.create());
  return editorSchema.nodes.callout.create({ kind: m[1].toLowerCase() }, children);
}

function unescapeHtml(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function isEmptyParagraph(node: PMNode): boolean {
  return node.type.name === 'paragraph' && node.content.size === 0;
}

function frozen(kind: BlockKind, source: string): PMNode {
  return editorSchema.nodes.frozen.create({ kind, source });
}

/** Pages: every ```d2 code block, at any depth, as a diagram block (P2, US-P2.2.1). */
export function withDiagrams(node: PMNode): PMNode {
  if (node.type === editorSchema.nodes.code_block) {
    const lang = ((node.attrs.params as string) || '').trim().split(/\s+/)[0];
    return lang === 'd2' ? editorSchema.nodes.diagram.create({ lang: 'd2', src: node.textContent }) : node;
  }
  if (node.isTextblock || node.isLeaf) return node;
  let touched = false;
  const kids: PMNode[] = [];
  node.forEach((c) => {
    const n = withDiagrams(c);
    if (n !== c) touched = true;
    kids.push(n);
  });
  return touched ? node.copy(Fragment.from(kids)) : node;
}

/**
 * Restore the two things the CommonMark parser throws away but the file cares
 * about: which bullet character the author used, and whether a list item is a
 * checkbox rather than an item whose text happens to start with `[ ]`.
 */
function withAuthorsConventions(node: PMNode, source: string): PMNode {
  const bullet = /^\s{0,3}([-*+])\s/.exec(source)?.[1] ?? '-';

  const convert = (n: PMNode): PMNode => {
    if (n.isText || n.isLeaf) return n;

    const children: PMNode[] = [];
    let touched = false;
    n.forEach((child) => {
      const next = convert(child);
      if (next !== child) touched = true;
      children.push(next);
    });

    if (n.type.name === 'list_item') {
      const first = children[0];
      const lead = first?.firstChild;
      if (first?.type.name === 'paragraph' && lead?.isText) {
        const match = TASK.exec(lead.text ?? '');
        if (match) {
          const rest = (lead.text ?? '').slice(match[0].length);
          const inline: PMNode[] = [];
          if (rest) inline.push(editorSchema.text(rest, lead.marks));
          first.forEach((c, _offset, index) => {
            if (index > 0) inline.push(c);
          });
          children[0] = editorSchema.nodes.paragraph.create(first.attrs, inline);
          return n.type.create(
            { ...n.attrs, checked: match[1].toLowerCase() === 'x' },
            children,
            n.marks,
          );
        }
      }
    }

    if (n.type.name === 'blockquote') {
      const quote = touched ? n.type.create(n.attrs, children, n.marks) : n;
      return asCallout(quote) ?? quote;
    }

    if (n.type.name === 'bullet_list' && n.attrs.bullet !== bullet) {
      return n.type.create({ ...n.attrs, bullet }, children, n.marks);
    }

    // Untouched subtrees keep their identity, which is what makes the
    // "unchanged blocks are written back verbatim" check work.
    return touched ? n.type.create(n.attrs, children, n.marks) : n;
  };

  return convert(node);
}

// ---------------------------------------------------------------------------
// Document → Markdown
// ---------------------------------------------------------------------------

const serializer = new MarkdownSerializer(
  {
    ...defaultMarkdownSerializer.nodes,

    // A page mention outside Publish (which turns it into a link first): its label.
    mention(state, node) {
      state.text(node.attrs.label as string);
    },

    frozen(state, node) {
      // Source, exactly as it was, including its own trailing blank lines.
      state.text(node.attrs.source as string, false);
      state.closeBlock(node);
    },

    // ```beepost <file> ``` — the card is the file, so the fence carries only its name.
    beepost(state, node) {
      state.text('```beepost ' + String(node.attrs.file ?? '') + '\n```', false);
      state.closeBlock(node);
    },

    // ```d2 … ``` — with a fence longer than any run of backticks inside.
    diagram(state, node) {
      const src = (node.attrs.src as string).replace(/\n+$/, '');
      const fence = '`'.repeat(Math.max(3, ...(src.match(/`{3,}/g) ?? []).map((m) => m.length + 1)));
      state.text(`${fence}${(node.attrs.lang as string) || 'd2'}\n${src ? src + '\n' : ''}${fence}`, false);
      state.closeBlock(node);
    },

    bullet_list(state, node) {
      state.renderList(node, '  ', () => `${(node.attrs.bullet as string) || '-'} `);
    },

    list_item(state, node) {
      const checked = node.attrs.checked as boolean | null;
      if (checked !== null) state.write(checked ? '[x] ' : '[ ] ');
      state.renderContent(node);
    },

    // > [!NOTE]
    // > Text
    // or, when the file wrote it so, :::note Title … :::
    callout(state, node) {
      if (node.attrs.admonition) {
        const inner = blocksMarkdown(node.content);
        const colons = fenceOver([inner]);
        const title = node.attrs.title as string;
        state.text(`${colons}${node.attrs.admonition as string}${title ? ` ${title}` : ''}\n${inner}\n${colons}`, false);
        state.closeBlock(node);
        return;
      }
      state.wrapBlock('> ', null, node, () => {
        state.write(`[!${(node.attrs.kind as string).toUpperCase()}]`);
        state.ensureNewLine();
        state.renderContent(node);
      });
    },

    // <details><summary>Title</summary> … </details>
    toggle(state, node) {
      const open = node.attrs.open ? ' open' : '';
      const inner = blocksMarkdown(node.content);
      state.text(`<details${open}>\n<summary>${escapeHtml(node.attrs.summary as string)}</summary>\n\n${inner}\n\n</details>`, false);
      state.closeBlock(node);
    },

    tabs(state, node) { container(state, node, 'tabs', 'tab', (c) => ` ${c.attrs.title as string}`); },
    columns(state, node) { container(state, node, 'columns', 'column', () => ''); },
    tab(state, node) { state.renderContent(node); },
    column(state, node) { state.renderContent(node); },

    table(state, node) {
      const rows: string[][] = [];
      const aligns: (string | null)[] = [];
      node.forEach((row, _o, r) => {
        const cells: string[] = [];
        row.forEach((cell) => {
          if (r === 0) aligns.push(cell.attrs.align as string | null);
          cells.push(inlineMarkdown(cell.content));
        });
        rows.push(cells);
      });
      const width = Math.max(...rows.map((r) => r.length));
      const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
      const rule = Array.from({ length: width }, (_, i) => {
        const a = aligns[i];
        return a === 'center' ? ':---:' : a === 'right' ? '---:' : a === 'left' ? ':---' : '---';
      });
      const out = [line(rows[0] ?? []), `| ${rule.join(' | ')} |`, ...rows.slice(1).map(line)];
      state.text(out.join('\n'), false);
      state.closeBlock(node);
    },
    // Cells and rows are written by `table` itself.
    table_row() {},
    table_cell() {},
    table_header() {},
  },
  {
    ...defaultMarkdownSerializer.marks,
    strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
  },
);

/** A run of blocks (a container's content) as Markdown, without trailing blank lines. */
function blocksMarkdown(content: Fragment): string {
  return serializer.serialize(editorSchema.topNodeType.create(null, content), { tightLists: true }).replace(/\n+$/, '');
}

/** A table cell's inline content as one line of Markdown, pipes escaped. */
function inlineMarkdown(content: Fragment): string {
  if (!content.size) return '';
  const p = editorSchema.nodes.paragraph.create(null, content);
  return blocksMarkdown(Fragment.from(p)).replace(/\n+/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();
}

/** The colons of a container around this content: more than anything inside it has. */
function fenceOver(parts: string[]): string {
  return ':'.repeat(Math.max(2, ...parts.flatMap((p) => (p.match(/^:{3,}/gm) ?? []).map((m) => m.length))) + 1);
}

/**
 * `:::tabs` … `:::` — every child opens with one colon fewer than its
 * parent, and with more than anything inside it, so nesting stays unambiguous.
 */
function container(state: MarkdownSerializerState, node: PMNode, name: string, child: string, args: (c: PMNode) => string) {
  const parts: string[] = [];
  node.forEach((c) => parts.push(blocksMarkdown(c.content)));
  const inner = fenceOver(parts);
  const outer = inner + ':';
  const out = [`${outer}${name}`];
  node.forEach((c, _o, i) => out.push(`${inner}${child}${args(c)}`, parts[i], inner));
  out.push(outer);
  state.text(out.join('\n'), false);
  state.closeBlock(node);
}

/**
 * Rebuild the file.
 *
 * Every top-level node still known to `sources` — that is, every block the user
 * has not touched — contributes its original bytes. The rest are serialised.
 */
export function toSource(doc: PMNode, sources: SourceMap, wrapWidth: number | null = null): string {
  return pieces(doc, sources, wrapWidth).map((p) => p.text).join('');
}

interface Piece { node: PMNode; text: string }

/**
 * What each top-level node writes: its original bytes, or its Markdown when it
 * was edited. Blocks that were next to each other on disk keep the spacing they
 * had; anywhere else a blank line goes between them. Without it a block added
 * after the last line of a file ran into that line and was read back as part
 * of it.
 */
function pieces(doc: PMNode, sources: SourceMap, wrapWidth: number | null): Piece[] {
  const order = savedOrder.get(sources) ?? [];
  const at = new Map(order.map((n, i) => [n, i]));
  // After a drag, a block that was last in the file (no blank line after it)
  // may now sit in the middle: then every block gets a full blank line.
  const reordered = moved(doc, sources) > 0;

  /** Whether the node at `i` stands where the file had a block right after `prev`, so their spacing is the author's. */
  const asOnDisk = (prev: PMNode, node: PMNode, i: number): boolean => {
    const before = at.get(prev);
    if (before === undefined) return false;
    const here = at.get(node);
    if (here !== undefined) return here === before + 1;
    let next = order.length;
    for (let j = i + 1; j < doc.childCount; j += 1) {
      const known = at.get(doc.child(j));
      if (known !== undefined) { next = known; break; }
    }
    // An edited block took the place of one that was there; an added one took nobody's. A paragraph needs the blank
    // line all the same, unless what is above it can't run on into it.
    return next - before > 1
      && (node.type.name !== 'paragraph' || ['heading', 'horizontal_rule', 'code_block'].includes(prev.type.name));
  };

  const out: Piece[] = [];
  doc.forEach((node, _o, i) => {
    const original = sources.get(node);
    // An empty paragraph the user never typed into contributes nothing.
    if (original === '' || (original === undefined && isEmptyParagraph(node))) return;
    const text = original
      ?? (node.type.name === 'frozen' ? (node.attrs.source as string) : `${rewrap(serializeNode(node), wrapWidth)}\n\n`);
    const prev = out[out.length - 1];
    if (prev && !prev.text.endsWith('\n')) prev.text += '\n\n';
    else if (prev && !/\n[^\S\n]*\n$/.test(prev.text) && (reordered || !asOnDisk(prev.node, node, i))) prev.text += '\n';
    out.push({ node, text });
  });
  return out;
}

/** Serialise a single top-level node, without the document around it. */
export function serializeNode(node: PMNode): string {
  return serializer.serialize(editorSchema.topNodeType.create(null, node), {
    tightLists: true,
  });
}

/**
 * Declare the document saved, without touching the document.
 *
 * After a successful write, every block *is* now what is on disk, so each one
 * that had been edited records the bytes it just contributed. The alternative —
 * re-parsing the written file — would build a new document and throw away the
 * cursor mid-sentence.
 *
 * The values recorded here are the ones `toSource` writes, block for block, because
 * anything else would make the next save disagree with the last one.
 */
export function markSaved(doc: PMNode, sources: SourceMap, wrapWidth: number | null = null): void {
  const written = pieces(doc, sources, wrapWidth);
  // A block the file no longer has: when an undo brings it back, that is a change to save.
  const here = new Set<PMNode>();
  doc.forEach((node) => { here.add(node); });
  for (const node of savedOrder.get(sources) ?? []) if (!here.has(node)) sources.delete(node);
  doc.forEach((node) => { if (sources.get(node) === undefined) sources.set(node, ''); });
  for (const p of written) sources.set(p.node, p.text);
  savedOrder.set(sources, knownOrder(doc, sources));
}

/**
 * Column widths have no place in Markdown: a table that only got new widths
 * still is the block on disk, so it keeps its original bytes.
 */
export function keepTableSources(before: PMNode, after: PMNode, sources: SourceMap): void {
  if (before.childCount !== after.childCount) return;
  after.forEach((node, _o, i) => {
    const old = before.child(i);
    if (old === node || node.type.name !== 'table' || sources.get(node) !== undefined) return;
    const source = sources.get(old);
    if (source !== undefined && serializeNode(old) === serializeNode(node)) sources.set(node, source);
  });
}

/**
 * How many top-level blocks differ from the file as it was opened. Drives the
 * "3 blocks changed" hint, and is the same question `toSource` asks.
 */
export function changedBlocks(doc: PMNode, sources: SourceMap): number {
  let n = 0;
  doc.forEach((node) => {
    if (sources.get(node) === undefined) n += 1;
  });
  n += moved(doc, sources);
  // Blocks only taken out leave no edited block behind, and the file changes all the same.
  return n || Math.max(0, (savedOrder.get(sources)?.length ?? 0) - knownOrder(doc, sources).length);
}
