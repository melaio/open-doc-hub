// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * The grips of the table under the pointer: one over its column, one beside
 * its row. Drag a grip to move the column or row, click it for its menu
 * (insert, align, delete); the "+" under the table adds a row. Column widths
 * are dragged on any cell's border (prosemirror-tables' columnResizing).
 */

import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, TextSelection, type Command, type EditorState } from 'prosemirror-state';
import {
  CellSelection, TableMap, TableView, addColumnAfter, addColumnBefore, addRow, addRowAfter, addRowBefore, deleteColumn, deleteRow,
  deleteTable, moveTableColumn, moveTableRow, selectedRect,
} from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { openMenu, type MenuEntry } from '../../menu';
import { editorSchema as s } from './schema';
import { svgIcon } from './slash';

type Axis = 'col' | 'row';

interface Hit {
  cell: HTMLElement;
  cellPos: number;
  table: PMNode;
  /** Where the table's content starts. */
  start: number;
  row: number;
  col: number;
}

class TableGrips {
  private host: HTMLElement;
  private col: HTMLButtonElement;
  private row: HTMLButtonElement;
  private add: HTMLButtonElement;
  private line: HTMLElement;
  private hit: Hit | null = null;
  private dragging = false;

  constructor(private view: EditorView) {
    this.host = view.dom.parentElement as HTMLElement;
    this.col = grip('col', 'more', 'Drag to move the column · click for options');
    this.row = grip('row', 'more', 'Drag to move the row · click for options');
    this.add = grip('add', 'plus', 'Add a row');
    this.line = document.createElement('div');
    this.line.className = 'dx-dropline';
    this.hide();
    this.host.append(this.col, this.row, this.add, this.line);
    this.col.addEventListener('mousedown', (e) => this.press(e, 'col'));
    this.row.addEventListener('mousedown', (e) => this.press(e, 'row'));
    this.add.addEventListener('mousedown', (e) => e.preventDefault());
    this.add.addEventListener('click', () => this.addRowAtEnd());
    this.host.addEventListener('mousemove', this.onMove);
    this.host.addEventListener('mouseleave', this.onLeave);
  }

  private hide() {
    this.hit = null;
    for (const el of [this.col, this.row, this.add, this.line]) el.style.display = 'none';
  }

  /** The cell of an editable table under the pointer; a table a card or a frozen block draws is not one. */
  private hitOf(target: EventTarget | null): Hit | null {
    const cell = (target as HTMLElement | null)?.closest?.<HTMLElement>('td, th');
    if (!cell || !this.view.dom.contains(cell)) return null;
    const $in = this.view.state.doc.resolve(this.view.posAtDOM(cell, 0));
    const role = $in.parent.type.spec.tableRole as string | undefined;
    if (role !== 'cell' && role !== 'header_cell') return null;
    const cellPos = $in.before();
    if (this.view.nodeDOM(cellPos) !== cell) return null;
    const table = $in.node(-2), start = $in.start(-2);
    const rect = TableMap.get(table).findCell(cellPos - start);
    return { cell, cellPos, table, start, row: rect.top, col: rect.left };
  }

  private onMove = (e: MouseEvent) => {
    // A button held: a selection, or a column being resized.
    if (this.dragging || e.buttons) return;
    if ((e.target as HTMLElement).closest?.('.dx-grip')) return;
    const hit = this.hitOf(e.target);
    const table = hit?.cell.closest('table');
    if (!hit || !table) { this.hide(); return; }
    this.hit = hit;
    const h = this.host.getBoundingClientRect();
    const c = hit.cell.getBoundingClientRect(), t = table.getBoundingClientRect();
    const place = (el: HTMLElement, left: number, top: number) => {
      el.style.display = '';
      el.style.left = `${left - h.left}px`;
      el.style.top = `${top - h.top + this.host.scrollTop}px`;
    };
    place(this.col, c.left + c.width / 2 - 14, t.top - 7);
    place(this.row, t.left - 7, c.top + c.height / 2 - 14);
    place(this.add, t.left + 10, t.bottom);
  };

  private onLeave = () => { if (!this.dragging) this.hide(); };

  private press(e: MouseEvent, axis: Axis) {
    e.preventDefault();
    const hit = this.hit;
    const table = hit?.cell.closest('table');
    if (e.button !== 0 || !hit || !table) return;
    const $cell = this.view.state.doc.resolve(hit.cellPos);
    const sel = axis === 'col' ? CellSelection.colSelection($cell) : CellSelection.rowSelection($cell);
    this.view.dispatch(this.view.state.tr.setSelection(sel));
    this.view.focus();

    const x0 = e.clientX, y0 = e.clientY;
    const from = axis === 'col' ? hit.col : hit.row;
    let to = from;
    const move = (ev: MouseEvent) => {
      if (!this.dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      this.dragging = true;
      document.body.classList.add('dx-dragging');
      const parts: Element[] = axis === 'col' ? Array.from(table.rows[0]?.cells ?? []) : Array.from(table.rows);
      const boxes = parts.map((p) => p.getBoundingClientRect());
      const at = boxes.findIndex((b) => (axis === 'col' ? ev.clientX < b.right : ev.clientY < b.bottom));
      to = at < 0 ? boxes.length - 1 : at;
      if (to === from || !boxes[to]) { this.line.style.display = 'none'; return; }
      const b = boxes[to], t = table.getBoundingClientRect(), h = this.host.getBoundingClientRect();
      const edge = axis === 'col' ? (to > from ? b.right : b.left) : (to > from ? b.bottom : b.top);
      const left = axis === 'col' ? edge - 1 : t.left;
      const top = axis === 'col' ? t.top : edge - 1;
      this.line.style.display = '';
      this.line.style.left = `${left - h.left}px`;
      this.line.style.top = `${top - h.top + this.host.scrollTop}px`;
      this.line.style.width = axis === 'col' ? '3px' : `${t.width}px`;
      this.line.style.height = axis === 'col' ? `${t.height}px` : '3px';
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('dx-dragging');
      this.line.style.display = 'none';
      const dragged = this.dragging;
      this.dragging = false;
      if (!dragged) { this.openOptions(axis, hit); return; }
      if (to === from) return;
      const opts = { from, to, pos: hit.cellPos + 1 };
      this.run(axis === 'col' ? moveTableColumn(opts) : moveTableRow(opts));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  private run(cmd: Command) {
    cmd(this.view.state, this.view.dispatch);
    this.view.focus();
  }

  private openOptions(axis: Axis, hit: Hit) {
    const item = (label: string, icon: string, cmd: Command, more: { danger?: boolean; disabled?: boolean } = {}): MenuEntry =>
      ({ label, icon, run: () => this.run(cmd), ...more });
    // Markdown's first row is the header: nothing goes above it, and it goes away only with the table.
    const header = hit.row === 0 && hit.table.firstChild?.firstChild?.type === s.nodes.table_header;
    const entries: MenuEntry[] = axis === 'col'
      ? [
        item('Insert column left', 'colBefore', addColumnBefore),
        item('Insert column right', 'colAfter', addColumnAfter),
        '-',
        item('Align left', 'alignLeft', alignColumn('left')),
        item('Align center', 'alignCenter', alignColumn('center')),
        item('Align right', 'alignRight', alignColumn('right')),
        '-',
        item('Reset column widths', 'refresh', resetWidths, { disabled: !hasWidths(hit.table) }),
        item('Delete column', 'trash', deleteColumn, { danger: true, disabled: TableMap.get(hit.table).width < 2 }),
      ]
      : [
        item('Insert row above', 'rowBefore', addRowBefore, { disabled: header }),
        item('Insert row below', 'rowAfter', addRowAfter),
        '-',
        item('Delete row', 'trash', deleteRow, { danger: true, disabled: header || hit.table.childCount < 2 }),
      ];
    entries.push(item('Delete table', 'trash', deleteTable, { danger: true }));
    const r = (axis === 'col' ? this.col : this.row).getBoundingClientRect();
    openMenu(axis === 'col' ? r.left : r.right + 4, axis === 'col' ? r.bottom + 4 : r.top, entries);
  }

  private addRowAtEnd() {
    const hit = this.hit;
    if (!hit) return;
    const { table, start } = hit;
    const map = TableMap.get(table);
    const tr = addRow(this.view.state.tr, { map, table, tableStart: start, left: 0, top: 0, right: map.width, bottom: map.height }, map.height);
    // The caret goes into the new row's first cell.
    tr.setSelection(TextSelection.create(tr.doc, start + table.content.size + 2));
    this.view.dispatch(tr.scrollIntoView());
    this.view.focus();
  }

  update(view: EditorView, prev: EditorState) {
    this.view = view;
    // Positions moved: the next pointer move places the grips again.
    if (prev.doc !== view.state.doc && !this.dragging) this.hide();
  }

  destroy() {
    this.host.removeEventListener('mousemove', this.onMove);
    this.host.removeEventListener('mouseleave', this.onLeave);
    for (const el of [this.col, this.row, this.add, this.line]) el.remove();
  }
}

/** Some column was sized by hand (its width is on every cell, the first row's included). */
function hasWidths(table: PMNode): boolean {
  let found = false;
  table.firstChild?.forEach((cell) => { if (cell.attrs.colwidth) found = true; });
  return found;
}

/** Every column of the table goes back to its automatic width. */
const resetWidths: Command = (state, dispatch) => {
  const { map, table, tableStart } = selectedRect(state);
  const tr = state.tr;
  for (const pos of new Set(map.map)) {
    const cell = table.nodeAt(pos);
    if (cell?.attrs.colwidth) tr.setNodeMarkup(tableStart + pos, undefined, { ...cell.attrs, colwidth: null });
  }
  dispatch?.(tr);
  return true;
};

/** Markdown aligns whole columns: set it on every cell of the selected ones. */
function alignColumn(align: 'left' | 'center' | 'right'): Command {
  return (state, dispatch) => {
    const rect = selectedRect(state);
    const tr = state.tr;
    for (let row = 0; row < rect.map.height; row += 1) {
      for (let col = rect.left; col < rect.right; col += 1) {
        const pos = rect.tableStart + rect.map.map[row * rect.map.width + col];
        const cell = tr.doc.nodeAt(pos);
        if (cell) tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align });
      }
    }
    dispatch?.(tr);
    return true;
  };
}

function grip(kind: string, icon: string, title: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.tabIndex = -1;
  b.className = `dx-grip dx-grip--${kind}`;
  b.title = title;
  b.append(svgIcon(icon, 12));
  return b;
}

export function tableGripsPlugin(): Plugin {
  return new Plugin({
    // The view that draws the column widths. It is given here, not by columnResizing: that plugin sets its own only when
    // its state is created, so a session reconfigured with new plugins had none — and resizing a table without its
    // <colgroup> takes the table's rows for columns and removes some.
    props: { nodeViews: { table: (node) => new TableView(node, 48) } },
    view: (view) => new TableGrips(view),
  });
}
