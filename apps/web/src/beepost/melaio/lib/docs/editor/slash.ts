// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Type "/" for the block menu, "@" to link a file or document — the way Notion
 * does it. One plugin watches the text before the cursor; while it ends in a
 * trigger and a short query, a list follows the cursor: ↑↓ move, ↩ or Tab
 * picks, Esc closes (and stays closed until the text changes).
 */

import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { iconPath } from '../../../components/Icon';
import { BLOCK_ITEMS, slashItems, type BlockItem, type DiagramMode } from './commands';
import { editorSchema as s } from './schema';

/**
 * A file or document "@" can link to: a Markdown link (`href`, repo files), or
 * a mention node (`node`, pages). `complete` replaces the query instead of
 * inserting anything (e.g. "@repo/" to list that repository's files).
 */
export interface MentionItem {
  label: string; hint?: string; href?: string; icon?: string;
  node?: { kind: string; ref: string; label: string };
  complete?: string;
}
export type MentionSource = (query: string) => Promise<MentionItem[]> | MentionItem[];

interface Trigger { char: '/' | '@'; from: number; to: number; query: string }

const key = new PluginKey<{ dismissed: number | null }>('slash');

function triggerAt(state: EditorState): Trigger | null {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type === s.nodes.code_block) return null;
  if ($from.marks().some((m) => m.type === s.marks.code)) return null;
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 40), $from.parentOffset, undefined, '￼');
  const to = $from.pos;
  // "@" (or its alias "[[") takes a path-like query: "@repo/src/main.go#L10".
  const at = /(?:^|\s)(@|\[\[)([^\s@[\]]{0,60})$/.exec(before);
  if (at) return { char: '@', from: to - at[2].length - at[1].length, to, query: at[2] };
  const m = /(?:^|\s)(\/)([^\s/@]{0,30})$/.exec(before);
  if (!m) return null;
  return { char: '/', from: to - m[2].length - 1, to, query: m[2] };
}

type Row = { label: string; hint?: string; icon: string; group?: string; pick(view: EditorView, t: Trigger): void };

class Menu {
  dom: HTMLElement;
  rows: Row[] = [];
  index = 0;
  trigger: Trigger | null = null;
  private seq = 0;

  constructor(private view: EditorView, private mentions?: MentionSource, private diagrams: DiagramMode = 'mermaid') {
    this.dom = document.createElement('div');
    this.dom.className = 'dx-menu';
    this.dom.style.display = 'none';
    this.dom.addEventListener('mousedown', (e) => e.preventDefault());
    document.body.appendChild(this.dom);
  }

  update(view: EditorView) {
    this.view = view;
    const dismissed = key.getState(view.state)?.dismissed;
    const t = triggerAt(view.state);
    if (!t || (t.char === '@' && !this.mentions) || dismissed === t.from) { this.hide(); return; }
    const same = this.trigger && this.trigger.from === t.from && this.trigger.query === t.query && this.trigger.char === t.char;
    this.trigger = t;
    if (same && this.dom.style.display !== 'none') return;
    if (t.char === '/') this.show(slashRows(t.query, this.diagrams));
    else {
      const seq = ++this.seq;
      void Promise.resolve(this.mentions!(t.query)).then((items) => {
        if (seq !== this.seq || !this.trigger) return;
        this.show(items.slice(0, 12).map((m) => ({
          label: m.label, hint: m.hint, icon: m.icon ?? 'file',
          pick: (v, tr) => {
            if (m.complete !== undefined) {
              // Keep the trigger, replace the query: the list follows the new text.
              v.dispatch(v.state.tr.insertText(m.complete, tr.to - tr.query.length, tr.to).scrollIntoView());
            } else if (m.node) {
              v.dispatch(v.state.tr.replaceWith(tr.from, tr.to, s.nodes.mention.create(m.node)).insertText(' ').scrollIntoView());
            } else {
              const link = s.marks.link.create({ href: m.href ?? '', title: null });
              v.dispatch(v.state.tr.replaceWith(tr.from, tr.to, s.text(m.label, [link])).insertText(' ').scrollIntoView());
            }
            v.focus();
          },
        })));
      });
    }
  }

  private show(rows: Row[]) {
    this.rows = rows;
    this.index = 0;
    if (!rows.length || !this.trigger) { this.hide(); return; }
    this.render();
    const c = this.view.coordsAtPos(this.trigger.from);
    this.dom.style.display = '';
    const r = this.dom.getBoundingClientRect();
    const below = c.bottom + 6 + r.height < window.innerHeight;
    this.dom.style.left = `${Math.max(8, Math.min(c.left, window.innerWidth - r.width - 8))}px`;
    this.dom.style.top = `${below ? c.bottom + 6 : Math.max(8, c.top - r.height - 6)}px`;
  }

  private render() {
    this.dom.replaceChildren();
    let group: string | undefined;
    this.rows.forEach((row, i) => {
      if (row.group && row.group !== group) {
        group = row.group;
        const h = document.createElement('div');
        h.className = 'dx-menu__group';
        h.textContent = row.group;
        this.dom.appendChild(h);
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dx-menu__row' + (i === this.index ? ' on' : '');
      b.append(svgIcon(row.icon));
      const t = document.createElement('span');
      t.className = 'dx-menu__t';
      t.textContent = row.label;
      const h = document.createElement('span');
      h.className = 'dx-menu__hint';
      h.textContent = row.hint ?? '';
      b.append(t, h);
      b.addEventListener('mouseenter', () => { this.index = i; this.mark(); });
      b.addEventListener('click', () => this.pick(i));
      this.dom.appendChild(b);
    });
  }

  private mark() {
    this.dom.querySelectorAll('.dx-menu__row').forEach((el, i) => el.classList.toggle('on', i === this.index));
    this.dom.querySelector('.dx-menu__row.on')?.scrollIntoView({ block: 'nearest' });
  }

  get open() { return this.dom.style.display !== 'none' && this.rows.length > 0; }

  move(d: number) { this.index = (this.index + d + this.rows.length) % this.rows.length; this.mark(); }

  pick(i = this.index) {
    const row = this.rows[i];
    const t = this.trigger;
    if (!row || !t) return;
    this.hide();
    if (t.char === '/') this.view.dispatch(this.view.state.tr.delete(t.from, t.to));
    row.pick(this.view, t);
  }

  dismiss() {
    if (this.trigger) this.view.dispatch(this.view.state.tr.setMeta(key, { dismissed: this.trigger.from }));
    this.hide();
  }

  hide() { this.dom.style.display = 'none'; this.rows = []; }

  destroy() { this.dom.remove(); }
}

function slashRows(query: string, diagrams: DiagramMode): Row[] {
  return slashItems(query, diagrams).map((it: BlockItem) => ({ label: it.label, hint: it.hint, icon: it.icon, group: query ? undefined : it.group, pick: (v) => it.run(v) }));
}

export function svgIcon(name: string, size = 15): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, String(v));
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', iconPath(name));
  svg.appendChild(p);
  return svg;
}

const menus = new WeakMap<EditorView, Menu>();

export function slashPlugin(mentions?: MentionSource, opts: { diagrams?: DiagramMode } = {}): Plugin {
  return new Plugin({
    key,
    state: {
      init: () => ({ dismissed: null as number | null }),
      apply(tr, prev) {
        const meta = tr.getMeta(key) as { dismissed: number | null } | undefined;
        if (meta) return meta;
        // Typing elsewhere forgets the dismissal.
        return prev.dismissed !== null && tr.docChanged ? { dismissed: tr.mapping.map(prev.dismissed) } : prev;
      },
    },
    view(view) {
      const m = new Menu(view, mentions, opts.diagrams);
      menus.set(view, m);
      return { update: (v) => m.update(v), destroy: () => m.destroy() };
    },
    props: {
      handleKeyDown(view, e) {
        const m = menus.get(view);
        if (!m?.open) return false;
        if (e.key === 'Enter' || e.key === 'Tab') {
          // Typed characters reach the state when ProseMirror reads the DOM,
          // which can be after a fast Enter: read it now, so "/warn↩" picks
          // what "warn" matches rather than the first block.
          (view as unknown as { domObserver?: { forceFlush?(): void } }).domObserver?.forceFlush?.();
          m.update(view);
          if (!m.open) return false;
        }
        if (e.key === 'ArrowDown') { m.move(1); return true; }
        if (e.key === 'ArrowUp') { m.move(-1); return true; }
        if (e.key === 'Enter' || e.key === 'Tab') { m.pick(); return true; }
        if (e.key === 'Escape') { m.dismiss(); return true; }
        return false;
      },
    },
  });
}

export { BLOCK_ITEMS };
