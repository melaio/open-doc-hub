// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * The blocks a document can be given — what the "/" menu, the block handle's
 * "Turn into" and the "+" button offer — and how each one is inserted.
 *
 * Text-like blocks (headings, lists, quotes, code) change the block the cursor
 * is in; structural ones (tables, toggles, tabs, columns, diagrams) replace an
 * empty paragraph or go right after the current block.
 */

import { setBlockType, wrapIn } from 'prosemirror-commands';
import type { Node as PMNode, NodeType } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { editorSchema as s, type CalloutKind } from './schema';

/** Which diagrams an editor knows (P2): pages draw D2 only, repo files and notes keep Mermaid. */
export type DiagramMode = 'd2' | 'mermaid';

export interface BlockItem {
  id: string;
  label: string;
  hint: string;
  /** An Icon name (components/Icon). */
  icon: string;
  group: 'Basic' | 'Advanced' | 'Diagram';
  keywords?: string;
  /** Can turn an existing text block into this (the handle's "Turn into"). */
  turnInto?: boolean;
  /** Only where diagrams are these: the D2 block in pages, the Mermaid templates in repo files and notes. */
  diagrams?: DiagramMode;
  run(view: EditorView): void;
}

/** Mermaid starting points, one per diagram kind (docgen.Diagrams): repo files and notes only. */
export const DIAGRAM_TEMPLATES: Record<string, { label: string; hint: string; source: string }> = {
  sequence: { label: 'Sequence diagram', hint: 'Calls between components over time', source: 'sequenceDiagram\n  participant C as Client\n  participant A as API\n  participant D as Database\n  C->>A: POST /orders\n  A->>D: insert order\n  A-->>C: 201 Created' },
  flowchart: { label: 'Flowchart', hint: 'Decisions and branches', source: 'flowchart TD\n  A[Request] --> B{Valid?}\n  B -- yes --> C[Save]\n  B -- no --> D[400 Bad Request]' },
  architecture: { label: 'Architecture', hint: 'Components and how they connect', source: 'flowchart LR\n  subgraph svc [service]\n    API[API]\n  end\n  API --> DB[(Postgres)]\n  API -- events --> Q[[Kafka]]' },
  er: { label: 'ER diagram', hint: 'Entities, keys and relations', source: 'erDiagram\n  ORDER ||--o{ ORDER_ITEM : contains\n  ORDER {\n    uuid id PK\n    string status\n  }\n  ORDER_ITEM {\n    uuid order_id FK\n    int qty\n  }' },
  state: { label: 'State machine', hint: 'Statuses and what moves between them', source: 'stateDiagram-v2\n  [*] --> pending\n  pending --> paid : Pay\n  paid --> shipped : Ship\n  shipped --> [*]' },
  class: { label: 'Class diagram', hint: 'Types and their relations', source: 'classDiagram\n  class Service {\n    +Handle(ctx) error\n  }\n  class Repository {\n    <<interface>>\n    +Save(ctx) error\n  }\n  Service --> Repository' },
};

/** The top-level block the selection is in: its node and position. */
export function currentBlock(state: EditorState): { node: PMNode; pos: number } | null {
  const $from = state.selection.$from;
  if ($from.depth === 0) return null;
  const pos = $from.before(1);
  return { node: state.doc.child($from.index(0)), pos };
}

/** The textblock the cursor is in, when it is empty. */
function emptyTextblock(state: EditorState): { from: number; to: number } | null {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.content.size > 0) return null;
  return { from: $from.before(), to: $from.after() };
}

/**
 * Put a structural block where the cursor is: in place of an empty paragraph,
 * or after the block the cursor is in. The cursor lands in its first text,
 * or with `select` the block itself is selected (an atom: a diagram).
 */
export function insertBlock(view: EditorView, node: PMNode, select = false) {
  const { state } = view;
  let tr: Transaction;
  let at: number;
  const empty = emptyTextblock(state);
  if (empty) {
    tr = state.tr.replaceWith(empty.from, empty.to, node);
    at = empty.from;
  } else {
    const $from = state.selection.$from;
    at = $from.depth > 0 ? $from.after(1) : state.doc.content.size;
    tr = state.tr.insert(at, node);
  }
  // A paragraph after a block that is not text, so there is somewhere to keep typing.
  const after = at + node.nodeSize;
  if (after >= tr.doc.content.size || !tr.doc.resolve(after).nodeAfter) tr.insert(after, s.nodes.paragraph.create());
  // The first place to type inside the new block (a table's first cell, a tab's paragraph…).
  tr.setSelection(select ? NodeSelection.create(tr.doc, at) : Selection.findFrom(tr.doc.resolve(at), 1, true) ?? TextSelection.near(tr.doc.resolve(at + 1)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

function textType(view: EditorView, type: NodeType, attrs?: Record<string, unknown>) {
  setBlockType(type, attrs)(view.state, view.dispatch);
  view.focus();
}

function wrapping(view: EditorView, type: NodeType, attrs?: Record<string, unknown>) {
  // A heading or code block cannot sit in a list: make it a paragraph first.
  const $from = view.state.selection.$from;
  if ($from.parent.type !== s.nodes.paragraph) setBlockType(s.nodes.paragraph)(view.state, view.dispatch);
  if (type === s.nodes.bullet_list || type === s.nodes.ordered_list) wrapInList(type, attrs)(view.state, view.dispatch);
  else wrapIn(type, attrs)(view.state, view.dispatch);
  view.focus();
}

function todo(view: EditorView) {
  wrapping(view, s.nodes.bullet_list);
  const { state } = view;
  const $from = state.selection.$from;
  for (let d = $from.depth; d > 0; d -= 1) {
    if ($from.node(d).type === s.nodes.list_item) {
      view.dispatch(state.tr.setNodeMarkup($from.before(d), undefined, { ...$from.node(d).attrs, checked: false }));
      return;
    }
  }
}

const para = (text?: string) => s.nodes.paragraph.create(null, text ? s.text(text) : undefined);

export function makeTable(cols = 3, rows = 3): PMNode {
  const row = (header: boolean) => s.nodes.table_row.create(null, Array.from({ length: cols }, () => (header ? s.nodes.table_header : s.nodes.table_cell).create()));
  return s.nodes.table.create(null, [row(true), ...Array.from({ length: rows - 1 }, () => row(false))]);
}

export function makeDiagram(kind: string): PMNode {
  const t = DIAGRAM_TEMPLATES[kind] ?? DIAGRAM_TEMPLATES.flowchart;
  return s.nodes.code_block.create({ params: 'mermaid' }, s.text(t.source));
}

/** The D2 block's starter (US-P2.2.1): a person, a service and a store, with labelled arrows. */
export const D2_STARTER = 'direction: right\nuser: User {shape: person}\napi: API\ndb: Database {shape: cylinder}\nuser -> api: request\napi -> db: query';

/** Pages: a Beegram diagram block (P2) — a `diagram` node, not a code block; its source is D2 or Mermaid. */
export function makeD2Diagram(src = D2_STARTER): PMNode {
  return s.nodes.diagram.create({ lang: 'd2', src });
}

const callout = (kind: CalloutKind) => (view: EditorView) => {
  const empty = emptyTextblock(view.state);
  if (empty) insertBlock(view, s.nodes.callout.create({ kind }, para()));
  else wrapping(view, s.nodes.callout, { kind });
};

const ALL_ITEMS: BlockItem[] = [
  { id: 'text', label: 'Text', hint: 'Plain paragraph', icon: 'edit', group: 'Basic', turnInto: true, run: (v) => textType(v, s.nodes.paragraph) },
  { id: 'h1', label: 'Heading 1', hint: 'Big section heading', icon: 'tag', group: 'Basic', keywords: 'title h1', turnInto: true, run: (v) => textType(v, s.nodes.heading, { level: 1 }) },
  { id: 'h2', label: 'Heading 2', hint: 'Section heading', icon: 'tag', group: 'Basic', keywords: 'h2', turnInto: true, run: (v) => textType(v, s.nodes.heading, { level: 2 }) },
  { id: 'h3', label: 'Heading 3', hint: 'Small heading', icon: 'tag', group: 'Basic', keywords: 'h3', turnInto: true, run: (v) => textType(v, s.nodes.heading, { level: 3 }) },
  { id: 'bullet', label: 'Bulleted list', hint: 'A simple list', icon: 'rows', group: 'Basic', keywords: 'ul unordered', turnInto: true, run: (v) => wrapping(v, s.nodes.bullet_list) },
  { id: 'number', label: 'Numbered list', hint: 'Steps in order', icon: 'rows', group: 'Basic', keywords: 'ol ordered steps', turnInto: true, run: (v) => wrapping(v, s.nodes.ordered_list) },
  { id: 'todo', label: 'To-do list', hint: 'Track tasks', icon: 'checkCircle', group: 'Basic', keywords: 'checkbox task', turnInto: true, run: todo },
  { id: 'quote', label: 'Quote', hint: 'Quoted text', icon: 'message', group: 'Basic', keywords: 'blockquote', turnInto: true, run: (v) => wrapping(v, s.nodes.blockquote) },
  { id: 'divider', label: 'Divider', hint: 'A line between sections', icon: 'minimize', group: 'Basic', keywords: 'hr rule separator', run: (v) => insertBlock(v, s.nodes.horizontal_rule.create()) },
  { id: 'code', label: 'Code', hint: 'Code with syntax colours', icon: 'code', group: 'Basic', keywords: 'snippet fence', turnInto: true, run: (v) => textType(v, s.nodes.code_block, { params: '' }) },
  { id: 'callout', label: 'Callout', hint: 'Note that stands out', icon: 'info', group: 'Advanced', keywords: 'note info alert', turnInto: true, run: callout('note') },
  { id: 'info', label: 'Info', hint: 'Callout for background or a link', icon: 'info', group: 'Advanced', keywords: 'information callout', turnInto: true, run: callout('info') },
  { id: 'warning', label: 'Warning', hint: 'Callout for a risk', icon: 'alert', group: 'Advanced', keywords: 'caution danger callout', turnInto: true, run: callout('warning') },
  { id: 'danger', label: 'Danger', hint: 'Callout for something harmful', icon: 'alert', group: 'Advanced', keywords: 'error caution callout', turnInto: true, run: callout('danger') },
  { id: 'tip', label: 'Tip', hint: 'Callout for advice', icon: 'sparkle', group: 'Advanced', keywords: 'hint callout', turnInto: true, run: callout('tip') },
  { id: 'toggle', label: 'Toggle', hint: 'Content that opens and closes', icon: 'chevR', group: 'Advanced', keywords: 'details collapse accordion', run: (v) => insertBlock(v, s.nodes.toggle.create({ summary: 'Details' }, para())) },
  { id: 'table', label: 'Table', hint: 'Rows and columns', icon: 'columns', group: 'Advanced', keywords: 'grid', run: (v) => insertBlock(v, makeTable()) },
  { id: 'tabs', label: 'Tabs', hint: 'Alternatives side by side (curl / Go / JS)', icon: 'layout', group: 'Advanced', keywords: 'tab switch language', run: (v) => insertBlock(v, s.nodes.tabs.create(null, [s.nodes.tab.create({ title: 'curl' }, para()), s.nodes.tab.create({ title: 'Go' }, para())])) },
  { id: 'columns', label: 'Columns', hint: 'Two columns side by side', icon: 'columns', group: 'Advanced', keywords: 'layout grid side', run: (v) => insertBlock(v, s.nodes.columns.create(null, [s.nodes.column.create(null, para()), s.nodes.column.create(null, para())])) },
  { id: 'd2', label: 'Beegram', hint: 'D2 or Mermaid, drawn as you type', icon: 'nodeBranch', group: 'Diagram', keywords: 'beegram diagram d2 mermaid chart graph flow sequence state class', diagrams: 'd2', run: (v) => insertBlock(v, makeD2Diagram(), true) },
  ...Object.entries(DIAGRAM_TEMPLATES).map(([id, t]): BlockItem => ({
    id: 'diagram-' + id, label: t.label, hint: t.hint, icon: 'nodeBranch', group: 'Diagram', keywords: 'diagram mermaid chart ' + id, diagrams: 'mermaid',
    run: (v) => insertBlock(v, makeDiagram(id)),
  })),
];

/** Not offered in the hub: its pages don't draw them. */
const NOT_DRAWN = new Set(['callout', 'info', 'warning', 'danger', 'tip', 'toggle', 'tabs', 'columns']);
export const BLOCK_ITEMS: BlockItem[] = ALL_ITEMS.filter((it) => !NOT_DRAWN.has(it.id));

/** Items matching what was typed after "/". */
export function filterItems(query: string, items = BLOCK_ITEMS): BlockItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter((it) => `${it.label} ${it.keywords ?? ''} ${it.id}`.toLowerCase().includes(q))
    .sort((a, b) => Number(!a.label.toLowerCase().startsWith(q)) - Number(!b.label.toLowerCase().startsWith(q)));
}

/** What "/" offers in an editor with these diagrams: pages get the D2 block, repo files and notes the Mermaid templates. */
export function slashItems(query: string, diagrams: DiagramMode = 'mermaid'): BlockItem[] {
  return filterItems(query, BLOCK_ITEMS.filter((it) => !it.diagrams || it.diagrams === diagrams));
}

/** Select the start of the top-level block at `pos`, then run an item on it (Turn into). */
export function runOnBlock(view: EditorView, pos: number, item: BlockItem) {
  const tr = view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos + 1)));
  view.dispatch(tr);
  item.run(view);
}
