// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * The handle beside every top-level block, as in Notion: "+" opens the block
 * menu and adds the one picked below, "⋮⋮" drags the block somewhere else or, on
 * a click, opens its menu — turn into, duplicate, move, delete, copy.
 *
 * Moving a block moves the same node, so a block that only changed place is
 * still written back byte for byte (document.ts keys sources by node).
 */

import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { openMenu, type MenuEntry } from '../../menu';
import { BLOCK_ITEMS, runOnBlock, type DiagramMode } from './commands';
import { serializeNode } from './document';
import { openBlockPicker } from './format';
import { editorSchema as s } from './schema';
import { svgIcon } from './slash';

const MARGIN = 64; // the handle's room left of the text
const HIDE_MS = 300;

interface Hit { node: PMNode; pos: number; dom: HTMLElement; index: number }

class Handle {
  private el: HTMLElement;
  private line: HTMLElement;
  private hit: Hit | null = null;
  private host: HTMLElement;
  /** Where the pointer shows the handle: the whole page, as the handle sits in the margin, outside the text. */
  private area: HTMLElement;
  private hiding = 0;

  constructor(private view: EditorView, private diagrams?: DiagramMode) {
    this.host = view.dom.parentElement as HTMLElement;
    this.area = this.host.closest<HTMLElement>('.docpage') ?? this.host;
    this.el = document.createElement('div');
    this.el.className = 'dx-handle';
    this.el.style.display = 'none';
    const add = button('plus', 'Add a block below');
    const grip = button('more', 'Drag to move · click for options');
    grip.classList.add('dx-handle__grip');
    this.el.append(add, grip);
    this.line = document.createElement('div');
    this.line.className = 'dx-dropline';
    this.line.style.display = 'none';
    this.host.append(this.el, this.line);

    add.addEventListener('mousedown', (e) => e.preventDefault());
    add.addEventListener('click', () => this.addBelow(add));
    grip.addEventListener('mousedown', (e) => this.startDrag(e));
    this.area.addEventListener('mousemove', this.onMove);
    this.area.addEventListener('mouseleave', this.onLeave);
  }

  private blocks(): Hit[] {
    const out: Hit[] = [];
    this.view.state.doc.forEach((node, offset, index) => {
      const dom = this.view.nodeDOM(offset);
      if (dom instanceof HTMLElement) out.push({ node, pos: offset, dom, index });
    });
    return out;
  }

  private onMove = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const h = this.host.getBoundingClientRect();
    const onHandle = !!t.closest('.dx-handle');
    if (!onHandle && (t.closest('.dochead') || e.clientX < h.left - MARGIN || e.clientX > h.right)) { this.onLeave(); return; }
    clearTimeout(this.hiding);
    this.hiding = 0;
    if (onHandle) return;
    const y = e.clientY;
    const hit = this.blocks().find((b) => { const r = b.dom.getBoundingClientRect(); return y >= r.top - 4 && y <= r.bottom + 4; });
    if (!hit) return;
    this.hit = hit;
    const r = hit.dom.getBoundingClientRect();
    const lineH = parseFloat(getComputedStyle(hit.dom).lineHeight) || 24;
    this.el.style.display = '';
    this.el.style.top = `${r.top - h.top + this.host.scrollTop + Math.max(0, (Math.min(lineH, r.height) - 24) / 2)}px`;
    this.el.style.left = `${r.left - h.left - 52}px`;
  };

  /** Hidden a moment later: a pointer that only slips off on its way to the buttons keeps them. */
  private onLeave = () => {
    if (this.hiding || document.body.classList.contains('dx-dragging')) return;
    this.hiding = window.setTimeout(() => { this.hiding = 0; this.el.style.display = 'none'; }, HIDE_MS);
  };

  private addBelow(button: HTMLElement) {
    const hit = this.hit;
    if (!hit) return;
    openBlockPicker(this.view, button, this.diagrams, () => {
      const tr = this.view.state.tr;
      // An empty line is used as it is; any other block gets a new line below it.
      const empty = hit.node.type === s.nodes.paragraph && hit.node.content.size === 0;
      const at = empty ? hit.pos : hit.pos + hit.node.nodeSize;
      if (!empty) tr.insert(at, s.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, at + 1));
      this.view.dispatch(tr);
    });
  }

  private startDrag(e: MouseEvent) {
    e.preventDefault();
    const from = this.hit;
    if (!from) return;
    const x0 = e.clientX, y0 = e.clientY;
    let dragging = false;
    let target = -1; // index of the block to drop before (blocks.length = at the end)
    const move = (ev: MouseEvent) => {
      if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      dragging = true;
      document.body.classList.add('dx-dragging');
      from.dom.classList.add('dx-dragged');
      const blocks = this.blocks();
      target = blocks.length;
      for (const b of blocks) {
        const r = b.dom.getBoundingClientRect();
        if (ev.clientY < r.top + r.height / 2) { target = b.index; break; }
      }
      const h = this.host.getBoundingClientRect();
      // At the end: under the last block on screen (the ones in a folded section have no place).
      const at = blocks[target] ?? [...blocks].reverse().find((b) => b.dom.getClientRects().length) ?? blocks[blocks.length - 1];
      const ref = at.dom.getBoundingClientRect();
      const y = target >= blocks.length ? ref.bottom + 2 : ref.top - 3;
      this.line.style.display = '';
      this.line.style.top = `${y - h.top + this.host.scrollTop}px`;
      this.line.style.left = `${ref.left - h.left}px`;
      this.line.style.width = `${ref.width}px`;
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('dx-dragging');
      from.dom.classList.remove('dx-dragged');
      this.line.style.display = 'none';
      if (!dragging) { this.openBlockMenu(from, x0, y0); return; }
      if (target === from.index || target === from.index + 1) return;
      this.moveBlock(from, target);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  /** Move a top-level block before the block at `target` (or to the end). */
  private moveBlock(from: Hit, target: number) {
    const { state } = this.view;
    let at = 0;
    state.doc.forEach((_n, offset, i) => { if (i === target) at = offset; });
    if (target >= state.doc.childCount) at = state.doc.content.size;
    const tr = state.tr.delete(from.pos, from.pos + from.node.nodeSize);
    const dest = tr.mapping.map(at);
    tr.insert(dest, from.node);
    tr.setSelection(TextSelection.near(tr.doc.resolve(dest + 1)));
    this.view.dispatch(tr.scrollIntoView());
    this.view.focus();
  }

  private openBlockMenu(hit: Hit, x: number, y: number) {
    const v = this.view;
    const count = v.state.doc.childCount;
    const entries: MenuEntry[] = [
      { label: 'Turn into…', icon: 'refresh', run: () => this.openTurnInto(hit, x, y) },
      { label: 'Duplicate', icon: 'copy', run: () => v.dispatch(v.state.tr.insert(hit.pos + hit.node.nodeSize, hit.node.copy(hit.node.content))) },
      { label: 'Move up', icon: 'chevU', disabled: hit.index === 0, run: () => this.moveBlock(hit, hit.index - 1) },
      { label: 'Move down', icon: 'chevD', disabled: hit.index >= count - 1, run: () => this.moveBlock(hit, hit.index + 2) },
      { label: 'Copy as Markdown', icon: 'clipboard', run: () => void navigator.clipboard?.writeText(serializeNode(hit.node)) },
      '-',
      { label: 'Delete', icon: 'trash', danger: true, run: () => v.dispatch(v.state.tr.delete(hit.pos, hit.pos + hit.node.nodeSize)) },
    ];
    openMenu(x + 8, y, entries);
  }

  private openTurnInto(hit: Hit, x: number, y: number) {
    const textual = hit.node.isTextblock || ['bullet_list', 'ordered_list', 'blockquote', 'callout'].includes(hit.node.type.name);
    const items = BLOCK_ITEMS.filter((it) => it.turnInto);
    if (!textual) return;
    openMenu(x + 8, y, items.map((it) => ({ label: it.label, icon: it.icon, run: () => runOnBlock(this.view, hit.pos, it) })));
  }

  update(view: EditorView) { this.view = view; }

  destroy() {
    clearTimeout(this.hiding);
    this.area.removeEventListener('mousemove', this.onMove);
    this.area.removeEventListener('mouseleave', this.onLeave);
    this.el.remove();
    this.line.remove();
  }
}

function button(icon: string, title: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.title = title;
  b.append(svgIcon(icon, 14));
  return b;
}

export function handlePlugin(diagrams?: DiagramMode): Plugin {
  return new Plugin({ view: (view) => new Handle(view, diagrams) });
}
