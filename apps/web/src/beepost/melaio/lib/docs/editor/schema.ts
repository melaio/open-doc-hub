// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * The editing schema: what a document can contain while it is being edited.
 *
 * Built on `prosemirror-markdown`'s schema, plus the Notion-style blocks below
 * and these three changes, each one there
 * to stop the editor from rewriting something it does not understand:
 *
 * - **`frozen`** — an atom holding the exact source of a block the rich editor
 *   will not take apart: front matter, fences, tables, HTML, link definitions.
 *   It is shown rendered, edited through its own source box, and written back
 *   byte for byte.
 * - **task list items** — `- [ ]` and `- [x]` are structure, not the literal
 *   text `[ ]`. Without this the default serializer escapes them into
 *   `\[ \]` and quietly destroys every checklist in the workspace.
 * - **bullet markers** — a list written with `-` stays `-`. The default
 *   serializer normalises everything to `*`, which is a whole-file diff for a
 *   one-word edit.
 */

import { schema as base } from 'prosemirror-markdown';
import { Schema, type MarkSpec, type NodeSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';

/**
 * Notion-style blocks, each stored as Markdown a forge still renders or at
 * least shows as readable text (see document.ts for the exact syntax):
 *
 * - **callout** — a GitHub/GitLab alert, `> [!NOTE]`, or a `:::note Title` container.
 * - **toggle** — `<details><summary>…</summary> … </details>`.
 * - **tabs / tab** and **columns / column** — `:::` container directives.
 * - **tables** — GFM pipe tables, edited cell by cell (prosemirror-tables).
 */
const CALLOUT_KINDS = ['note', 'info', 'tip', 'important', 'warning', 'caution', 'danger'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];
export const calloutKinds: readonly CalloutKind[] = CALLOUT_KINDS;

const tables = tableNodes({
  tableGroup: 'block',
  // A Markdown table cell holds one line of inline content.
  cellContent: 'inline*',
  cellAttributes: {
    align: {
      default: null,
      getFromDOM: (dom) => (dom as HTMLElement).style.textAlign || null,
      setDOMAttr: (value, attrs) => {
        if (value) attrs.style = `${(attrs.style as string) || ''}text-align: ${value as string};`;
      },
    },
  },
});

const blocks: Record<string, NodeSpec> = {
  callout: {
    group: 'block',
    content: 'block+',
    defining: true,
    // admonition: the name after `:::` when the file writes it that way, and its title.
    attrs: { kind: { default: 'note' }, admonition: { default: null }, title: { default: '' } },
    toDOM: (node) => ['div', { class: `callout callout--${node.attrs.kind as string}` }, 0],
  },
  toggle: {
    group: 'block',
    content: 'block+',
    defining: true,
    attrs: {
      summary: { default: 'Toggle' },
      /** `<details open>` in the file: shown expanded when read. */
      open: { default: false },
    },
    toDOM: (node) => ['details', { open: 'open' }, ['summary', node.attrs.summary as string], ['div', 0]],
  },
  tabs: {
    group: 'block',
    content: 'tab+',
    defining: true,
    toDOM: () => ['div', { class: 'md-tabs' }, 0],
  },
  tab: {
    content: 'block+',
    defining: true,
    attrs: { title: { default: 'Tab' } },
    toDOM: (node) => ['div', { class: 'md-tab', 'data-title': node.attrs.title as string }, 0],
  },
  columns: {
    group: 'block',
    content: 'column{2,4}',
    defining: true,
    toDOM: () => ['div', { class: 'md-columns' }, 0],
  },
  column: {
    content: 'block+',
    defining: true,
    toDOM: () => ['div', { class: 'md-column' }, 0],
  },
};

const strike: MarkSpec = {
  parseDOM: [{ tag: 's' }, { tag: 'del' }, { style: 'text-decoration=line-through' }],
  toDOM: () => ['s', 0],
};

/**
 * A stable `id` on every block that can sit at the top level: pages (stored as
 * JSON) link to and highlight blocks by it. Markdown never carries it — repo
 * files parse with `null` and serialize without it.
 */
const BLOCK_ID_TYPES = ['paragraph', 'heading', 'blockquote', 'code_block', 'horizontal_rule', 'ordered_list', 'bullet_list', 'frozen', 'table', 'callout', 'toggle', 'tabs', 'columns', 'diagram', 'beepost'] as const;
const withId = (spec: NodeSpec): NodeSpec => ({ ...spec, attrs: { ...(spec.attrs ?? {}), id: { default: null } } });

const plainNodes = base.spec.nodes
  .update('list_item', {
    ...(base.spec.nodes.get('list_item') as NodeSpec),
    attrs: {
      /** `null` for an ordinary item, `true`/`false` for a checked one. */
      checked: { default: null },
    },
  })
  .update('bullet_list', {
    ...(base.spec.nodes.get('bullet_list') as NodeSpec),
    attrs: {
      tight: { default: true },
      /** The marker the author used: `-`, `*` or `+`. */
      bullet: { default: '-' },
    },
  })
  .addToEnd('frozen', {
    group: 'block',
    atom: true,
    // Selection cannot enter it, so no keystroke can edit its inside.
    isolating: true,
    // And it cannot be *node-selected* either. A selectable atom can be
    // selected as a whole and then replaced by the next character typed —
    // which silently deleted a document's front matter in testing. Its source
    // is only ever changed through its own editor.
    selectable: false,
    defining: true,
    attrs: {
      kind: { default: 'fence' },
      /** Exact source, including its trailing blank lines. */
      source: { default: '' },
    },
    // Replaced by a node view in the editor; this is the fallback and what
    // tests see.
    toDOM: (node) => [
      'div',
      { class: 'frozen-block', 'data-kind': node.attrs.kind as string },
      node.attrs.source as string,
    ],
  } satisfies NodeSpec)
  .append(tables)
  .append(blocks)
  .addToEnd('mention', {
    // Pages only: a link to a page, a repository or a file citation, by id.
    // `kind`: page · repo · file; `ref`: the page id, the repo id, or
    // "<repoId>:<path>#<range|symbol>"; `label`: the text when it was inserted;
    // `href`: the link it came from on import (kept so Publish writes it back as it was).
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    // `snap`: a file citation's cited lines as they were when it was inserted (or last re-anchored) — "changed" shows when they differ.
    attrs: { kind: { default: 'page' }, ref: { default: '' }, label: { default: '' }, href: { default: null }, snap: { default: null } },
    toDOM: (node) => ['span', { class: `mention mention--${node.attrs.kind as string}`, 'data-kind': node.attrs.kind as string, 'data-ref': node.attrs.ref as string }, node.attrs.label as string],
    parseDOM: [{
      tag: 'span.mention[data-ref]',
      getAttrs: (dom) => ({ kind: (dom as HTMLElement).dataset.kind ?? 'page', ref: (dom as HTMLElement).dataset.ref ?? '', label: (dom as HTMLElement).textContent ?? '' }),
    }],
    leafText: (node) => node.attrs.label as string,
  } satisfies NodeSpec)
  .addToEnd('beepost', {
    // A notebook card (US-P97.5.3): its file is the whole content; the card
    // is drawn by its node view and writes only .melaio/beepost/<file>.
    group: 'block',
    atom: true,
    isolating: true,
    defining: true,
    selectable: true,
    attrs: { file: { default: '' } },
    toDOM: (node) => ['div', { class: 'beepost-block', 'data-beepost': node.attrs.file as string }],
    parseDOM: [{ tag: 'div.beepost-block[data-beepost]', getAttrs: (dom) => ({ file: (dom as HTMLElement).dataset.beepost ?? '' }) }],
  } satisfies NodeSpec)
  .addToEnd('diagram', {
    // Pages: a D2 diagram (P2, US-P2.2.1). An atom like `frozen`: its source
    // is edited in its own box and drawn by the node view (diagram.ts); in
    // Markdown it is a ```d2 fence (document.ts).
    group: 'block',
    atom: true,
    isolating: true,
    defining: true,
    // Selectable, unlike `frozen`: Enter on the selected block opens its
    // source, and diagramPlugin keeps a typed key from replacing it.
    selectable: true,
    attrs: { lang: { default: 'd2' }, src: { default: '' }, citations: { default: null } },
    toDOM: (node) => ['pre', { class: 'diagram-block', 'data-lang': node.attrs.lang as string, 'data-citations': JSON.stringify(node.attrs.citations) }, node.attrs.src as string],
    parseDOM: [{
      tag: 'pre.diagram-block',
      preserveWhitespace: 'full',
      getAttrs: (dom) => {
        const el = dom as HTMLElement;
        let citations: unknown = null;
        try { citations = JSON.parse(el.dataset.citations ?? 'null'); } catch { /* External paste without citation metadata. */ }
        return { lang: el.dataset.lang || 'd2', src: el.textContent ?? '', citations };
      },
    }],
  } satisfies NodeSpec);

const nodes = BLOCK_ID_TYPES.reduce((m, name) => m.update(name, withId(m.get(name) as NodeSpec)), plainNodes)
  // Pages: an image imported from a repo keeps the path it had there (`orig`), so Publish writes it back to the same place.
  .update('image', { ...(plainNodes.get('image') as NodeSpec), attrs: { ...((plainNodes.get('image') as NodeSpec).attrs ?? {}), orig: { default: null } } });

export const editorSchema = new Schema({ nodes, marks: base.spec.marks.addToEnd('strike', strike) });

export type EditorSchema = typeof editorSchema;

/** Node types that carry a block `id` (see BLOCK_ID_TYPES). */
export const blockIdTypes: ReadonlySet<string> = new Set(BLOCK_ID_TYPES);
