// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * How the Notion-style blocks look and behave while editing: code blocks with
 * a language and a live diagram preview, callouts with a kind picker, toggles
 * that fold, tabs with a tab bar. Plain DOM node views; ProseMirror owns the
 * editable content inside each (contentDOM).
 */

import type { Node as PMNode } from 'prosemirror-model';
import { NodeSelection, Plugin, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView, type NodeView } from 'prosemirror-view';
import { openMenu } from '../../menu';
import { startMermaidInlineEdit, type InlineEditor } from './diagraminline';
import { calloutKinds, editorSchema as s } from './schema';
import { svgIcon } from './slash';

type GetPos = () => number | undefined;

const LANGS = ['', 'bash', 'go', 'ts', 'js', 'json', 'yaml', 'sql', 'python', 'http', 'mermaid', 'text'];
/** The languages a code block's Format button rewrites. */
const FORMATTABLE = new Set(['json', 'sql']);

/** The code, formatted: JSON re-indented, SQL by sql-formatter (loaded the first time). Throws on code it can't read. */
async function formatCode(lang: string, text: string): Promise<string> {
  if (lang === 'json') return JSON.stringify(JSON.parse(text), null, 2);
  const { format } = await import('sql-formatter');
  return format(text, { language: 'sql', keywordCase: 'upper', tabWidth: 2 }).trimEnd();
}
const CALLOUT_ICON: Record<string, string> = { note: 'info', info: 'info', danger: 'alert', tip: 'sparkle', important: 'bolt', warning: 'alert', caution: 'alert' };

const isDark = () => document.documentElement.dataset.theme === 'dark' || document.documentElement.classList.contains('dark');

function utf8b64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

// ---------------------------------------------------------------- code & diagrams

/**
 * Which diagrams a code block draws. Repo files and notes ('mermaid') preview
 * a `mermaid` block with the renderer they pass in; pages ('d2', P2) don't
 * offer Mermaid and show such a block as plain code with "Convert to D2",
 * through the converter they pass in. Each world brings its own engine, so
 * this shared module imports neither (NFR-P2.5).
 */
export type CodeViewOpts =
  | { diagrams: 'mermaid'; renderMermaid(root: HTMLElement, theme: 'dark' | 'light'): Promise<void> }
  | { diagrams: 'd2'; toD2(mermaid: string, onWarning: (w: string) => void): Promise<{ d2: string } | null> };

export class CodeBlockView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private lang: HTMLSelectElement;
  private convertBtn: HTMLButtonElement;
  private sourceBtn: HTMLButtonElement;
  private formatBtn: HTMLButtonElement;
  /** A drawn diagram shows its drawing alone until its source is asked for, or the caret enters it. */
  private open = false;
  private preview: HTMLElement;
  private note: HTMLElement;
  private inline: InlineEditor | null = null;
  private timer = 0;
  private drawn = '';

  constructor(private node: PMNode, private view: EditorView, private getPos: GetPos, private opts: CodeViewOpts) {
    this.dom = document.createElement('div');
    this.dom.className = 'dx-code';
    const bar = document.createElement('div');
    bar.className = 'dx-code__bar';
    bar.contentEditable = 'false';
    this.lang = document.createElement('select');
    this.lang.className = 'dx-code__lang';
    this.lang.title = 'Language';
    this.lang.addEventListener('change', () => this.setLang(this.lang.value));
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'dx-code__btn';
    copy.textContent = 'Copy';
    copy.addEventListener('mousedown', (e) => e.preventDefault());
    copy.addEventListener('click', () => { void navigator.clipboard?.writeText(this.node.textContent); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); });
    this.convertBtn = document.createElement('button');
    this.convertBtn.type = 'button';
    this.convertBtn.className = 'dx-code__btn dx-code__convert';
    this.convertBtn.textContent = 'Convert to D2';
    this.convertBtn.title = 'Pages draw D2: turn this Mermaid flowchart into a D2 diagram';
    this.convertBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.convertBtn.addEventListener('click', () => void this.convert());
    this.sourceBtn = document.createElement('button');
    this.sourceBtn.type = 'button';
    this.sourceBtn.className = 'dx-code__btn dx-code__source';
    this.sourceBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.sourceBtn.addEventListener('click', () => this.toggleSource());
    this.formatBtn = document.createElement('button');
    this.formatBtn.type = 'button';
    this.formatBtn.className = 'dx-code__btn dx-code__format';
    this.formatBtn.textContent = 'Format';
    this.formatBtn.title = 'Prettify this code (JSON, SQL)';
    this.formatBtn.addEventListener('mousedown', (e) => e.preventDefault());
    this.formatBtn.addEventListener('click', () => void this.format());
    bar.append(this.lang, this.sourceBtn, this.convertBtn, this.formatBtn, copy);
    const pre = document.createElement('pre');
    pre.className = 'dx-code__pre';
    this.contentDOM = document.createElement('code');
    pre.appendChild(this.contentDOM);
    this.preview = document.createElement('div');
    this.preview.className = 'dx-code__preview';
    this.preview.contentEditable = 'false';
    this.preview.addEventListener('dblclick', (e) => {
      if (this.opts.diagrams !== 'mermaid' || !this.view.editable || this.params().split(/\s+/)[0] !== 'mermaid') return;
      this.inline?.close();
      this.inline = startMermaidInlineEdit(
        this.preview,
        e.target,
        () => this.node.textContent,
        (next) => this.replaceCode(next),
        (msg) => this.showNote(msg),
      );
      if (this.inline) {
        e.preventDefault();
        e.stopPropagation();
      }
    });
    this.note = document.createElement('div');
    this.note.className = 'dx-code__note';
    this.note.contentEditable = 'false';
    this.note.hidden = true;
    this.dom.append(bar, pre, this.preview, this.note);
    this.sync();
  }

  private params() { return ((this.node.attrs.params as string) || '').trim(); }

  private setLang(lang: string) {
    const pos = this.getPos();
    if (pos === undefined) return;
    const rest = this.params().split(/\s+/).slice(1).join(' ');
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, params: [lang, rest].filter(Boolean).join(' ') }));
  }

  /** Show the diagram's source with the caret in it, or leave only the drawing. */
  private toggleSource() {
    const pos = this.getPos();
    if (pos === undefined) return;
    this.open = !this.open;
    this.sync();
    const { state } = this.view;
    if (this.open) {
      this.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos + 1)));
      this.view.focus();
    } else if (state.selection.from > pos && state.selection.from < pos + this.node.nodeSize) {
      // The caret can't stay in hidden text: the block itself is selected instead.
      this.view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
    }
  }

  private sync() {
    const lang = this.params().split(/\s+/)[0] ?? '';
    const mermaid = this.opts.diagrams === 'mermaid';
    const langs = mermaid ? LANGS : LANGS.filter((l) => l !== 'mermaid');
    // A block's own language stays listed, even one not offered (a `mermaid` block in a page).
    const opts = langs.includes(lang) ? langs : [...langs, lang];
    this.lang.replaceChildren(...opts.map((l) => { const o = document.createElement('option'); o.value = l; o.textContent = l === 'mermaid' && mermaid ? 'diagram (mermaid)' : l || 'plain'; return o; }));
    this.lang.value = lang;
    this.convertBtn.hidden = mermaid || lang !== 'mermaid' || !this.view.editable;
    this.formatBtn.hidden = !FORMATTABLE.has(lang) || !this.view.editable || !this.node.textContent.trim();
    if (lang !== 'mermaid') this.showNote('');
    const diagram = mermaid && lang === 'mermaid';
    this.dom.classList.toggle('dx-code--diagram', diagram);
    // An empty diagram has nothing to draw: its source stays in view.
    const empty = !this.node.textContent.trim();
    this.dom.classList.toggle('dx-code--closed', diagram && !this.open && !empty);
    this.sourceBtn.hidden = !diagram || empty;
    this.sourceBtn.textContent = this.open ? 'Hide code' : 'Edit code';
    this.preview.style.display = diagram ? '' : 'none';
    if (diagram) {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.draw(), 350);
    }
  }

  /** Redraw the diagram from the source, only when it changed. */
  private draw() {
    const src = this.node.textContent;
    if (src === this.drawn) return;
    this.inline?.close();
    this.drawn = src;
    const fig = document.createElement('figure');
    fig.className = 'mermaid-block';
    fig.dataset.mermaid = utf8b64(src);
    this.preview.replaceChildren(fig);
    if (this.opts.diagrams === 'mermaid') void this.opts.renderMermaid(this.preview, isDark() ? 'dark' : 'light').catch(() => undefined);
  }

  private showNote(text: string) {
    this.note.textContent = text;
    this.note.hidden = !text;
  }

  /** Replace the code block's text in one undoable transaction and redraw immediately. */
  private replaceCode(next: string) {
    const pos = this.getPos();
    if (pos === undefined || next === this.node.textContent) return;
    this.showNote('');
    const content = next ? s.text(next) : [];
    this.view.dispatch(this.view.state.tr.replaceWith(pos + 1, pos + this.node.nodeSize - 1, content));
    clearTimeout(this.timer);
    this.draw();
  }

  /** Rewrites the block's code formatted (one undo step); code that doesn't parse stays as it is, with why. */
  private async format() {
    const node = this.node;
    const text = node.textContent;
    const lang = this.params().split(/\s+/)[0] ?? '';
    if (!text.trim() || !FORMATTABLE.has(lang)) return;
    this.formatBtn.disabled = true;
    this.showNote('');
    try {
      const out = await formatCode(lang, text);
      const pos = this.getPos();
      if (pos === undefined || this.view.state.doc.nodeAt(pos) !== node) return; // typed into meanwhile
      if (!out || out === text) return;
      this.view.dispatch(this.view.state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, s.text(out)));
    } catch (err) {
      this.showNote(`Couldn't format: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.formatBtn.disabled = false;
    }
  }

  /** Pages: the Mermaid flowchart converter (US-P2.1.3) turns the block into a D2 diagram; what it can't convert stays code, with why. */
  private async convert() {
    if (this.opts.diagrams !== 'd2') return;
    const node = this.node;
    const warnings: string[] = [];
    this.convertBtn.disabled = true;
    this.showNote('');
    try {
      const res = await this.opts.toD2(node.textContent, (w) => warnings.push(w));
      const pos = this.getPos();
      if (!res) this.showNote(warnings.join(' ') || 'This diagram cannot be converted to D2 yet; it stays as code.');
      else if (pos === undefined || this.view.state.doc.nodeAt(pos) !== node) this.showNote('The block changed while converting; try again.');
      else this.view.dispatch(this.view.state.tr.replaceWith(pos, pos + node.nodeSize, s.nodes.diagram.create({ lang: 'd2', src: res.d2, id: node.attrs.id })).scrollIntoView());
    } catch (err) {
      this.showNote(`Conversion failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.convertBtn.disabled = false;
    }
  }

  update(node: PMNode, decorations: readonly Decoration[]) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    if (decorations.some((d) => d.spec.caretInCode)) this.open = true;
    this.sync();
    return true;
  }

  stopEvent(e: Event) { return (e.target as HTMLElement).closest?.('.dx-code__bar, .dx-code__preview') != null; }

  ignoreMutation(m: { type: string; target: Node }) {
    return !this.contentDOM.contains(m.target) || m.type === 'attributes';
  }

  destroy() { clearTimeout(this.timer); this.inline?.close(); }
}

/** Marks the code block the caret is in, so a diagram showing only its drawing opens its source (CodeBlockView.update). */
export function codeCaretPlugin(): Plugin {
  return new Plugin({
    props: {
      decorations(st) {
        const { $from } = st.selection;
        if ($from.parent.type !== s.nodes.code_block) return null;
        return DecorationSet.create(st.doc, [Decoration.node($from.before(), $from.after(), {}, { caretInCode: true })]);
      },
    },
  });
}

// ---------------------------------------------------------------- callout

export class CalloutView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private icon: HTMLButtonElement;

  constructor(private node: PMNode, private view: EditorView, private getPos: GetPos) {
    this.dom = document.createElement('div');
    this.icon = document.createElement('button');
    this.icon.type = 'button';
    this.icon.className = 'callout__icon';
    this.icon.contentEditable = 'false';
    this.icon.title = 'Change the kind';
    this.icon.addEventListener('mousedown', (e) => e.preventDefault());
    this.icon.addEventListener('click', () => {
      if (!this.view.editable) return;
      const r = this.icon.getBoundingClientRect();
      openMenu(r.left, r.bottom + 4, calloutKinds.map((k) => ({
        label: k[0].toUpperCase() + k.slice(1), icon: CALLOUT_ICON[k],
        run: () => { const pos = this.getPos(); if (pos !== undefined) this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, kind: k, admonition: this.node.attrs.admonition ? k : null })); },
      })));
    });
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'callout__body';
    this.dom.append(this.icon, this.contentDOM);
    this.paint();
  }

  private paint() {
    const kind = this.node.attrs.kind as string;
    this.dom.className = `callout callout--${kind}`;
    // The same heading the reader gives it: its title, or its kind.
    const title = (this.node.attrs.title as string).replace(/^"(.*)"$/, '$1').replace(/^\[(.*)\]$/, '$1');
    this.icon.replaceChildren(svgIcon(CALLOUT_ICON[kind] ?? 'info', 14), title || kind[0].toUpperCase() + kind.slice(1));
  }

  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.paint();
    return true;
  }

  stopEvent(e: Event) { return (e.target as HTMLElement).closest?.('.callout__icon') != null; }
  ignoreMutation(m: { target: Node }) { return !this.contentDOM.contains(m.target); }
}

// ---------------------------------------------------------------- toggle

export class ToggleView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private input: HTMLInputElement;
  private caret: HTMLButtonElement;
  private folded = false;

  constructor(private node: PMNode, private view: EditorView, private getPos: GetPos) {
    this.dom = document.createElement('div');
    this.dom.className = 'dx-toggle';
    const head = document.createElement('div');
    head.className = 'dx-toggle__head';
    head.contentEditable = 'false';
    this.caret = document.createElement('button');
    this.caret.type = 'button';
    this.caret.className = 'dx-toggle__caret';
    this.caret.title = 'Fold or unfold (only here; the file shows it folded)';
    this.caret.append(svgIcon('chevD', 14));
    this.caret.addEventListener('mousedown', (e) => e.preventDefault());
    this.caret.addEventListener('click', () => { this.folded = !this.folded; this.paint(); });
    this.input = document.createElement('input');
    this.input.className = 'dx-toggle__summary';
    this.input.placeholder = 'Toggle title';
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.commit(); this.view.focus(); }
    });
    this.input.addEventListener('blur', () => this.commit());
    head.append(this.caret, this.input);
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'dx-toggle__body';
    this.dom.append(head, this.contentDOM);
    this.paint();
  }

  private commit() {
    const pos = this.getPos();
    const v = this.input.value;
    if (pos !== undefined && v !== this.node.attrs.summary) this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, summary: v }));
  }

  private paint() {
    if (document.activeElement !== this.input) this.input.value = this.node.attrs.summary as string;
    this.dom.classList.toggle('folded', this.folded);
  }

  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.paint();
    return true;
  }

  stopEvent(e: Event) { return (e.target as HTMLElement).closest?.('.dx-toggle__head') != null; }
  ignoreMutation(m: { target: Node }) { return !this.contentDOM.contains(m.target); }
}

// ---------------------------------------------------------------- tabs

export class TabsView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private bar: HTMLElement;
  private active = 0;

  constructor(private node: PMNode, private view: EditorView, private getPos: GetPos) {
    this.dom = document.createElement('div');
    this.dom.className = 'dx-tabs';
    this.bar = document.createElement('div');
    this.bar.className = 'dx-tabs__bar';
    this.bar.contentEditable = 'false';
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'dx-tabs__body';
    this.dom.append(this.bar, this.contentDOM);
    this.paint();
  }

  /** The tab the cursor is in, if it is in this tabs block. */
  private cursorTab(): number | null {
    const pos = this.getPos();
    if (pos === undefined) return null;
    const { from } = this.view.state.selection;
    let at = pos + 1;
    for (let i = 0; i < this.node.childCount; i += 1) {
      const size = this.node.child(i).nodeSize;
      if (from > at && from < at + size) return i;
      at += size;
    }
    return null;
  }

  private childPos(i: number): number | undefined {
    const pos = this.getPos();
    if (pos === undefined) return undefined;
    let at = pos + 1;
    for (let k = 0; k < i; k += 1) at += this.node.child(k).nodeSize;
    return at;
  }

  private paint() {
    const inside = this.cursorTab();
    if (inside !== null) this.active = inside;
    this.active = Math.min(this.active, this.node.childCount - 1);
    this.bar.replaceChildren();
    this.node.forEach((tab, _o, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dx-tabs__tab' + (i === this.active ? ' on' : '');
      b.textContent = (tab.attrs.title as string) || `Tab ${i + 1}`;
      b.title = 'Click to show · double-click to rename';
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => { this.active = i; this.paint(); });
      b.addEventListener('dblclick', () => this.rename(i, b));
      if (this.node.childCount > 1) {
        const x = document.createElement('span');
        x.className = 'dx-tabs__x';
        x.textContent = '×';
        x.title = 'Remove this tab';
        x.addEventListener('click', (e) => { e.stopPropagation(); this.remove(i); });
        b.appendChild(x);
      }
      this.bar.appendChild(b);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'dx-tabs__add';
    add.title = 'Add a tab';
    add.append(svgIcon('plus', 12));
    add.addEventListener('mousedown', (e) => e.preventDefault());
    add.addEventListener('click', () => this.add());
    this.bar.appendChild(add);
    Array.from(this.contentDOM.children).forEach((el, i) => (el as HTMLElement).classList.toggle('dx-tab--hidden', i !== this.active));
  }

  private rename(i: number, b: HTMLElement) {
    const input = document.createElement('input');
    input.className = 'dx-tabs__rename';
    input.value = this.node.child(i).attrs.title as string;
    b.replaceWith(input);
    input.focus();
    input.select();
    const done = (ok: boolean) => {
      const pos = this.childPos(i);
      if (ok && pos !== undefined && input.value.trim()) this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { title: input.value.trim() }));
      else this.paint();
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
    input.addEventListener('blur', () => done(true));
  }

  private add() {
    const pos = this.getPos();
    if (pos === undefined) return;
    const end = pos + this.node.nodeSize - 1;
    this.active = this.node.childCount;
    this.view.dispatch(this.view.state.tr.insert(end, s.nodes.tab.create({ title: `Tab ${this.node.childCount + 1}` }, s.nodes.paragraph.create())));
  }

  private remove(i: number) {
    const from = this.childPos(i);
    if (from === undefined) return;
    this.active = Math.max(0, i - 1);
    this.view.dispatch(this.view.state.tr.delete(from, from + this.node.child(i).nodeSize));
  }

  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    // After ProseMirror has redrawn the children.
    requestAnimationFrame(() => this.paint());
    this.paint();
    return true;
  }

  stopEvent(e: Event) { return (e.target as HTMLElement).closest?.('.dx-tabs__bar') != null; }
  ignoreMutation(m: { type: string; target: Node }) { return !this.contentDOM.contains(m.target) || m.type === 'attributes'; }
}

// ---------------------------------------------------------------- code links

const CODE_HREF = /^(?![a-z]+:)[^#?\s]+\.(?!md$|markdown$)[A-Za-z0-9]{1,8}(#L\d+(-L\d+)?)?$/;

/** Links into the code ([↗ handler.go:10-20](…/handler.go#L10-L20)) look like chips while editing. */
export function codeLinkPlugin(): Plugin {
  const build = (doc: PMNode) => {
    const decos: Decoration[] = [];
    doc.descendants((node, pos) => {
      if (!node.isText) return;
      const link = s.marks.link.isInSet(node.marks);
      if (link && CODE_HREF.test(link.attrs.href as string)) decos.push(Decoration.inline(pos, pos + node.nodeSize, { class: 'dx-codelink', title: link.attrs.href as string }));
    });
    return DecorationSet.create(doc, decos);
  };
  return new Plugin({
    state: {
      init: (_c, st) => build(st.doc),
      apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old),
    },
    props: { decorations(st) { return this.getState(st); } },
  });
}

export const nodeViews = {
  code_block: (node: PMNode, view: EditorView, getPos: GetPos, opts: CodeViewOpts) => new CodeBlockView(node, view, getPos, opts),
  callout: (node: PMNode, view: EditorView, getPos: GetPos) => new CalloutView(node, view, getPos),
  toggle: (node: PMNode, view: EditorView, getPos: GetPos) => new ToggleView(node, view, getPos),
  tabs: (node: PMNode, view: EditorView, getPos: GetPos) => new TabsView(node, view, getPos),
};
