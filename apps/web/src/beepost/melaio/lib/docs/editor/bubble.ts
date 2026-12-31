// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * The floating toolbar over selected text: block type, bold, italic, strike,
 * code, lists, quote and link. A table's own tools are its grips (tablegrips.ts).
 */

import { toggleMark } from 'prosemirror-commands';
import { Plugin, type EditorState } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { aiEditOf, openAIEdit } from './aiedit';
import { blockItem, blockKind, clearFormatting, inNode, markOn, openLists, openTextStyles } from './format';
import { editorSchema as s } from './schema';
import { keyGlyph } from '../../hotkeys';
import { svgIcon } from './slash';

interface Tool {
  icon?: string;
  /** The button's words, following the cursor (the block type). */
  label?: (st: EditorState) => string;
  title: string;
  cls?: string;
  /** Opens a menu: drawn with a chevron. */
  menu?: boolean;
  active?: (st: EditorState) => boolean;
  run(view: EditorView, button: HTMLElement): void;
}
type ToolButton = HTMLButtonElement & { tool?: Tool };

const mark = (name: string, icon: string, title: string): Tool => ({
  icon, title, active: (st) => markOn(st, name), run: (v) => { toggleMark(s.marks[name])(v.state, v.dispatch); v.focus(); },
});

class Bubble {
  private text: HTMLElement;
  private linkInput: HTMLInputElement | null = null;

  constructor(private view: EditorView, private aiEdit: boolean) {
    this.text = bar('dx-bubble');
    this.fill();
    (view.dom.parentElement as HTMLElement).append(this.text);
  }

  private tools(): (Tool | '|')[] {
    const ai: (Tool | '|')[] = this.aiEdit
      ? [{ icon: 'sparkle', label: () => 'Edit with AI', title: 'Edit with AI', cls: 'dx-bubble__ai', run: openAIEdit }, '|']
      : [];
    return [
      ...ai,
      { label: (st) => blockItem(blockKind(st))?.label ?? 'Text', title: 'Block type', menu: true, run: openTextStyles },
      '|',
      mark('strong', 'bold', `Bold (${keyGlyph('mod+b')})`),
      mark('em', 'italic', `Italic (${keyGlyph('mod+i')})`),
      mark('strike', 'strike', 'Strikethrough'),
      mark('code', 'code', `Code (${keyGlyph('mod+`')})`),
      { icon: 'eraser', title: 'Clear formatting', run: clearFormatting },
      '|',
      { icon: 'list', title: 'Lists', menu: true, active: (st) => inNode(st, 'list_item'), run: openLists },
      { icon: 'quote', title: 'Quote', active: (st) => inNode(st, 'blockquote'), run: (v) => blockItem('quote')?.run(v) },
      '|',
      { icon: 'link', title: 'Link', active: (st) => markOn(st, 'link'), run: () => this.editLink() },
    ];
  }

  private fill() {
    this.text.replaceChildren();
    for (const t of this.tools()) {
      if (t === '|') {
        const sep = document.createElement('span');
        sep.className = 'dx-bar__sep';
        this.text.appendChild(sep);
        continue;
      }
      const b: ToolButton = document.createElement('button');
      b.type = 'button';
      b.title = t.title;
      if (t.cls) b.className = t.cls;
      if (t.icon) b.append(svgIcon(t.icon, 15));
      if (t.label) {
        const words = document.createElement('span');
        words.textContent = t.label(this.view.state);
        b.append(words);
      }
      if (t.menu) b.append(svgIcon('chevD', 10));
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => t.run(this.view, b));
      b.tool = t;
      this.text.appendChild(b);
    }
  }

  update(view: EditorView) {
    this.view = view;
    const st = view.state;
    const host = view.dom.parentElement as HTMLElement;
    const h = host.getBoundingClientRect();
    const { from, to, empty } = st.selection;
    const inCode = st.selection.$from.parent.type === s.nodes.code_block;
    // Selected cells have their grip's menu and the toolbar above the text.
    const cells = st.selection instanceof CellSelection;
    if (!empty && (!inCode || this.aiEdit) && !cells && view.hasFocus() && !this.linkInput && !aiEditOf(st) && st.doc.textBetween(from, to).trim()) {
      this.text.style.display = '';
      // In code only "Edit with AI" applies: formatting has no place there.
      for (const el of Array.from(this.text.children) as HTMLElement[]) {
        el.style.display = inCode && !el.classList.contains('dx-bubble__ai') ? 'none' : '';
      }
      this.text.querySelectorAll<ToolButton>('button').forEach((btn) => {
        btn.classList.toggle('on', !!btn.tool?.active?.(st));
        const words = btn.querySelector('span');
        if (words && btn.tool?.label) words.textContent = btn.tool.label(st);
      });
      const a = view.coordsAtPos(from), b = view.coordsAtPos(to);
      const r = this.text.getBoundingClientRect();
      const left = Math.max(0, Math.min((a.left + b.left) / 2 - r.width / 2 - h.left, h.width - r.width));
      this.text.style.left = `${left}px`;
      // Under the selection when the page's sticky head would cover it above.
      const page = host.closest('.docpage')?.getBoundingClientRect();
      const above = a.top - r.height - 8;
      const top = page && above < page.top + 44 ? b.bottom + 8 : above;
      this.text.style.top = `${top - h.top + host.scrollTop}px`;
    } else if (!this.linkInput) this.text.style.display = 'none';
  }

  private editLink() {
    const { state } = this.view;
    const { from, to } = state.selection;
    let href = '';
    state.doc.nodesBetween(from, to, (n) => { const l = s.marks.link.isInSet(n.marks); if (l) href = l.attrs.href as string; });
    const input = document.createElement('input');
    input.className = 'dx-bubble__link';
    input.placeholder = 'Paste a link or a path, ↩ to apply';
    input.value = href;
    this.linkInput = input;
    this.text.replaceChildren(input);
    input.focus();
    const done = (apply: boolean) => {
      if (!this.linkInput) return;
      this.linkInput = null;
      const v = this.view;
      if (apply) {
        const tr = v.state.tr.removeMark(from, to, s.marks.link);
        if (input.value.trim()) tr.addMark(from, to, s.marks.link.create({ href: input.value.trim(), title: null }));
        v.dispatch(tr);
      }
      this.fill();
      v.focus();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); done(true); }
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
    });
    input.addEventListener('blur', () => done(true));
  }

  destroy() { this.text.remove(); }
}

function bar(cls: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'dx-bar ' + cls;
  el.style.display = 'none';
  el.addEventListener('mousedown', (e) => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault(); });
  return el;
}

/** `aiEdit`: the toolbar starts with "Edit with AI" (it needs aiEditPlugin). */
export function bubblePlugin(aiEdit = false): Plugin {
  return new Plugin({ view: (view) => new Bubble(view, aiEdit) });
}
