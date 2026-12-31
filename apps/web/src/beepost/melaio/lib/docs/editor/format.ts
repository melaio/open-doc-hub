// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * What the two formatting toolbars share — the fixed one above the text
 * (components/PageToolbar) and the one over a selection (bubble.ts): what the
 * cursor is in, and the menus of block types, lists and inserts.
 */

import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { openGroupMenu, openMenuBy, type MenuEntry } from '../../menu';
import { BLOCK_ITEMS, slashItems, type DiagramMode } from './commands';
import { editorSchema as s } from './schema';

export const blockItem = (id: string) => BLOCK_ITEMS.find((b) => b.id === id);

/** The block the cursor is in, named as the block menu names it. */
export function blockKind(st: EditorState): string {
  const { $from } = st.selection;
  for (let d = $from.depth; d > 0; d -= 1) {
    const n = $from.node(d);
    if (n.type === s.nodes.heading) return 'h' + String(n.attrs.level);
  }
  return 'text';
}

export function inNode(st: EditorState, name: string): boolean {
  const { $from } = st.selection;
  for (let d = $from.depth; d > 0; d -= 1) if ($from.node(d).type.name === name) return true;
  return false;
}

/** The cursor is in a checklist item (its list item carries `checked`). */
export function todoOn(st: EditorState): boolean {
  const { $from } = st.selection;
  for (let d = $from.depth; d > 0; d -= 1) {
    const n = $from.node(d);
    if (n.type === s.nodes.list_item) return n.attrs.checked !== null;
  }
  return false;
}

export function markOn(st: EditorState, name: string): boolean {
  const type = s.marks[name];
  const { from, to, empty, $from } = st.selection;
  return empty ? !!type.isInSet(st.storedMarks || $from.marks()) : st.doc.rangeHasMark(from, to, type);
}

/** Takes the text styles off the selection; a link is content, so it stays. */
export function clearFormatting(view: EditorView) {
  const { state } = view;
  const tr = state.tr;
  if (state.selection.empty) tr.setStoredMarks([]);
  else {
    for (const r of state.selection.ranges) {
      for (const name of ['strong', 'em', 'strike', 'code']) tr.removeMark(r.$from.pos, r.$to.pos, s.marks[name]);
    }
  }
  view.dispatch(tr);
  view.focus();
}

const ICONS: Record<string, string> = { text: 'type', number: 'listNumber', bullet: 'list', todo: 'listTodo', quote: 'quote', divider: 'minus' };

function openItems(view: EditorView, anchor: HTMLElement, ids: string[], more: MenuEntry[] = []) {
  const entries: MenuEntry[] = [];
  for (const id of ids) {
    const it = blockItem(id);
    if (id === '-') entries.push('-');
    else if (it) entries.push({ label: it.label, icon: ICONS[id] ?? it.icon, title: it.hint, run: () => it.run(view) });
  }
  openMenuBy(anchor, [...entries, ...more]);
}

export const openTextStyles = (view: EditorView, anchor: HTMLElement) => openItems(view, anchor, ['text', 'h1', 'h2', 'h3', '-', 'quote', 'callout', 'code']);

export const openLists = (view: EditorView, anchor: HTMLElement) => openItems(view, anchor, ['bullet', 'number', 'todo']);

export const openInserts = (view: EditorView, anchor: HTMLElement, diagrams: DiagramMode) => openItems(
  view, anchor, ['callout', 'info', 'tip', 'warning', 'danger', '-', 'toggle', 'tabs', 'columns', 'divider'],
  ['-', { label: 'All blocks…', icon: 'plus', run: () => openBlockPicker(view, anchor, diagrams) }],
);

/**
 * Every block "/" offers, in a menu with a search box. The document changes only once one is picked: `prepare` then
 * puts the caret where the block goes (a new line, for the "+" buttons). Closing the menu leaves the document as it was.
 */
export function openBlockPicker(view: EditorView, anchor: HTMLElement, diagrams?: DiagramMode, prepare?: () => void) {
  const entries: MenuEntry[] = [];
  let group = '';
  for (const it of slashItems('', diagrams)) {
    if (it.group !== group) {
      group = it.group;
      entries.push({ group });
    }
    entries.push({ label: it.label, icon: ICONS[it.id] ?? it.icon, title: it.hint, run: () => { prepare?.(); it.run(view); } });
  }
  const r = anchor.getBoundingClientRect();
  openGroupMenu(r.left, r.bottom + 6, entries, undefined, 'Find a block…');
}
