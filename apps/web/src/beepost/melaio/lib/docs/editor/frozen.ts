// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * How a block the editor refuses to take apart appears while editing.
 *
 * Front matter, fenced code, tables, HTML and link definitions are shown the
 * way the reader shows them, but they are atoms: the cursor cannot get inside,
 * and no keystroke can reach them. To change one you open its source, which is
 * the only representation of it that is guaranteed faithful.
 *
 * This is the honest version of a WYSIWYG editor. Pretending to edit a Mermaid
 * diagram as rich text would mean serialising it back from a rendered picture,
 * which is exactly how editors eat people's diagrams.
 */

import type { Node as PMNode } from 'prosemirror-model';
import type { EditorView, NodeView } from 'prosemirror-view';
import { render } from '../renderer';
import { frontMatterProps, frontMatterView } from '../skin';

const LABELS: Record<string, string> = {
  frontmatter: 'Front matter',
  fence: 'Code',
  'indented-code': 'Code',
  table: 'Table',
  html: 'HTML',
  definition: 'Link definitions',
};

const FM_CHEVRON = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
const SELECT_EVENTS = new Set(['mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'copy', 'contextmenu', 'selectstart']);

export class FrozenView implements NodeView {
  dom: HTMLElement;
  private body: HTMLElement;
  private editing = false;
  private collapsed = false;
  private fmBar?: HTMLElement;
  private fmToggle?: HTMLButtonElement;
  private fmLabel?: HTMLSpanElement;

  constructor(
    private node: PMNode,
    private view: EditorView,
    private getPos: () => number | undefined,
    /** Draw front matter as properties; false (Look › Plain) shows its source. */
    private rich = true,
  ) {
    const kind = node.attrs.kind as string;
    this.dom = document.createElement('div');
    this.dom.className = 'frozen';
    this.dom.setAttribute('data-kind', kind);
    // Without this ProseMirror will happily put a text cursor inside the
    // rendered HTML and let a keystroke corrupt it.
    this.dom.contentEditable = 'false';

    this.body = document.createElement('div');
    this.body.className = 'frozen__body';

    if (kind === 'frontmatter') {
      this.collapsed = true;
      this.dom.classList.add('frozen--fm', 'frozen--collapsed');
      const bar = document.createElement('div');
      bar.className = 'frozen__fmbar';

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'frozen__fmtoggle';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.innerHTML = FM_CHEVRON;
      const lbl = document.createElement('span');
      toggle.appendChild(lbl);
      toggle.addEventListener('click', (e) => {
        e.preventDefault();
        if (!this.editing) this.setCollapsed(!this.collapsed);
      });

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'frozen__edit';
      button.textContent = 'Edit source';
      button.addEventListener('click', (e) => {
        e.preventDefault();
        this.openSource();
      });

      bar.append(toggle, button);
      this.fmBar = bar;
      this.fmToggle = toggle;
      this.fmLabel = lbl;
      this.dom.append(bar, this.body);
    } else {
      const bar = document.createElement('div');
      bar.className = 'frozen__bar';

      const label = document.createElement('span');
      label.className = 'frozen__label';
      label.textContent = LABELS[kind] ?? 'Source';
      bar.appendChild(label);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'frozen__edit';
      button.textContent = 'Edit source';
      button.addEventListener('click', (e) => {
        e.preventDefault();
        this.openSource();
      });
      bar.appendChild(button);
      this.dom.append(bar, this.body);
    }
    this.paint();
  }

  private setCollapsed(v: boolean) {
    this.collapsed = v;
    this.dom.classList.toggle('frozen--collapsed', v);
    this.fmToggle?.setAttribute('aria-expanded', String(!v));
  }

  private paint() {
    const kind = this.node.attrs.kind as string;
    const source = this.node.attrs.source as string;
    this.body.replaceChildren();

    if (kind === 'frontmatter' && this.fmLabel) {
      const n = frontMatterProps(source, true).length;
      this.fmLabel.textContent = n > 0 ? `Properties · ${n}` : 'Front matter';
    }

    const props = kind === 'frontmatter' && this.rich ? frontMatterView(source) : null;
    if (props) {
      this.body.appendChild(props);
      return;
    }

    // Front matter the property list can't show whole, and the kinds the
    // reader draws nothing for: here they are content, so show the source.
    if (kind === 'frontmatter' || kind === 'definition' || kind === 'html') {
      const pre = document.createElement('pre');
      pre.className = 'frozen__source';
      pre.textContent = source.trimEnd();
      this.body.appendChild(pre);
      return;
    }

    const { html } = render(source);
    this.body.innerHTML = html;
  }

  private openSource() {
    if (this.editing) return;
    if (this.collapsed) this.setCollapsed(false);
    this.editing = true;
    this.dom.classList.add('frozen--editing');

    const source = this.node.attrs.source as string;
    const area = document.createElement('textarea');
    area.className = 'frozen__editor';
    area.value = source.replace(/\n+$/, '');
    area.rows = Math.min(24, Math.max(3, area.value.split('\n').length + 1));
    area.spellcheck = false;

    const commit = () => {
      if (!this.editing) return;
      this.editing = false;
      this.dom.classList.remove('frozen--editing');
      const pos = this.getPos();
      // Put back the blank lines that separated this block from the next, so
      // the document's spacing survives an edit to its content.
      const trailing = /\n*$/.exec(source)?.[0] ?? '\n\n';
      const next = area.value.replace(/\n+$/, '') + trailing;
      if (pos !== undefined && next !== source) {
        const tr = this.view.state.tr.setNodeMarkup(pos, undefined, {
          ...this.node.attrs,
          source: next,
        });
        this.view.dispatch(tr);
      } else {
        this.paint();
      }
      this.view.focus();
    };

    area.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.editing = false;
        this.dom.classList.remove('frozen--editing');
        this.paint();
        this.view.focus();
      }
      // Enter inserts a newline here — this is source, not prose. Only the
      // explicit commit keys leave.
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        commit();
      }
      e.stopPropagation();
    });
    area.addEventListener('blur', commit);

    this.body.replaceChildren(area);
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }

  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    const changed = node.attrs.source !== this.node.attrs.source;
    this.node = node;
    if (changed && !this.editing) this.paint();
    return true;
  }

  /** An atom has no editable content, so ProseMirror must not manage its DOM. */
  ignoreMutation() {
    return true;
  }

  /** Leaves mouse and copy events inside the body and front matter toggle to the browser. */
  stopEvent(e: Event) {
    if (this.editing) return true;
    if (!SELECT_EVENTS.has(e.type) || !(e.target instanceof Node)) return false;
    return this.body.contains(e.target) || !!this.fmBar?.contains(e.target);
  }
}
