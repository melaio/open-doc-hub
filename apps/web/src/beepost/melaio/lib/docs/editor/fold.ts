// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Sections fold under their heading while editing, as they do in the reader
 * (../fold), which shares the folds kept for the document. Only on screen:
 * folding never changes the document.
 *
 * The folded blocks are hidden by decorations. The caret is drawn over the page,
 * not in the heading's text, so typing there (an input method above all) never
 * meets a foreign element.
 */

import type { Node as PMNode } from 'prosemirror-model';
import { AllSelection, Plugin, PluginKey, TextSelection, type EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { CHEVRON, foldTitle, foldsOf } from '../fold';
import { editorSchema as s } from './schema';
import { Slugger } from '../slug';

/** The folded headings, by position. */
interface FoldState { folded: ReadonlySet<number>; decos: DecorationSet }

const foldKey = new PluginKey<FoldState>('docFold');

const levelOf = (node: PMNode | null | undefined): number => (node?.type === s.nodes.heading ? (node.attrs.level as number) : 0);

/** The top-level headings with a section under them. */
function foldable(doc: PMNode): { pos: number; level: number }[] {
  const out: { pos: number; level: number }[] = [];
  doc.forEach((node, pos, i) => {
    const level = levelOf(node);
    if (!level || i + 1 >= doc.childCount) return;
    const next = levelOf(doc.child(i + 1));
    if (!next || next > level) out.push({ pos, level });
  });
  return out;
}

/** The headings whose sections hold the block at `at`, outermost first. */
function above(doc: PMNode, at: number): number[] {
  const stack: { pos: number; level: number }[] = [];
  let found: number[] = [];
  doc.forEach((node, pos) => {
    const level = levelOf(node);
    while (level && stack.length && stack[stack.length - 1].level >= level) stack.pop();
    if (at >= pos && at < pos + node.nodeSize) found = stack.map((h) => h.pos);
    if (level) stack.push({ pos, level });
  });
  return found;
}

function decorate(doc: PMNode, folded: ReadonlySet<number>): DecorationSet {
  if (!folded.size) return DecorationSet.empty;
  const can = new Set(foldable(doc).map((h) => h.pos));
  const decos: Decoration[] = [];
  let cut = 7; // the level of the folded heading whose section we are in; 7: none
  doc.forEach((node, pos) => {
    const level = levelOf(node);
    if (level && level <= cut) cut = 7;
    if (cut < 7) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'md-folded-away' }));
    else if (level && folded.has(pos) && can.has(pos)) {
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'md-heading md-folded' }));
      cut = level;
    }
  });
  return DecorationSet.create(doc, decos);
}

/** Every heading's slug, as the reader numbers them, by position. */
function slugs(doc: PMNode): Map<number, string> {
  const slugger = new Slugger();
  const out = new Map<number, string>();
  doc.descendants((node, pos) => {
    if (levelOf(node)) out.set(pos, slugger.slug(node.textContent));
    return !node.isTextblock;
  });
  return out;
}

/** The state with the folds kept for the document, the reader's included. */
export function loadFolds(state: EditorState, path: string): EditorState {
  const kept = foldsOf(path);
  const folded = new Set<number>();
  if (kept.size) for (const [pos, slug] of slugs(state.doc)) if (kept.has(slug)) folded.add(pos);
  return state.apply(state.tr.setMeta(foldKey, folded));
}

/** Keeps the editor's folds for the document, where the reader finds them. */
function keepFolds(state: EditorState, path: string): void {
  const folded = foldKey.getState(state)?.folded;
  if (!folded) return;
  const kept = foldsOf(path);
  for (const [pos, slug] of slugs(state.doc)) {
    if (folded.has(pos)) kept.add(slug); else kept.delete(slug);
  }
}

/** Folds or unfolds the section of the heading at `pos` (all: every heading of its level). */
function toggleFold(view: EditorView, pos: number, all: boolean): void {
  const { state } = view;
  const folded = new Set(foldKey.getState(state)?.folded);
  const fold = !folded.has(pos);
  const level = levelOf(state.doc.nodeAt(pos));
  for (const p of all ? foldable(state.doc).filter((h) => h.level === level).map((h) => h.pos) : [pos]) {
    if (fold) folded.add(p); else folded.delete(p);
  }
  const tr = state.tr.setMeta(foldKey, folded);
  // The cursor never stays in a section that just went away: it goes to the end of its heading.
  const hides = above(state.doc, state.selection.head).find((p) => folded.has(p));
  const heading = hides === undefined ? null : state.doc.nodeAt(hides);
  if (hides !== undefined && heading) tr.setSelection(TextSelection.create(state.doc, hides + heading.nodeSize - 1));
  view.dispatch(tr);
}

/** Unfolds the sections that hide `at`, so a jump to it lands on something visible. */
export function unfoldAt(view: EditorView, at: number): void {
  const now = foldKey.getState(view.state)?.folded;
  if (!now?.size) return;
  const hides = above(view.state.doc, at).filter((p) => now.has(p));
  if (!hides.length) return;
  const folded = new Set(now);
  for (const p of hides) folded.delete(p);
  view.dispatch(view.state.tr.setMeta(foldKey, folded));
}

/** The caret after the text of the heading on the pointer's line. */
class Caret {
  private el: HTMLButtonElement;
  private host: HTMLElement;
  private area: HTMLElement;
  private y: number | null = null;
  private pos = -1;

  constructor(private view: EditorView, private path: string) {
    this.host = view.dom.parentElement as HTMLElement;
    this.area = this.host.closest<HTMLElement>('.docpage') ?? this.host;
    this.el = document.createElement('button');
    this.el.type = 'button';
    this.el.className = 'dx-fold';
    this.el.tabIndex = -1;
    this.el.title = foldTitle();
    this.el.setAttribute('aria-label', 'Fold or unfold this section');
    this.el.innerHTML = CHEVRON;
    this.el.style.display = 'none';
    this.host.append(this.el);
    // The editor keeps the keyboard.
    this.el.addEventListener('mousedown', (e) => e.preventDefault());
    this.el.addEventListener('click', (e) => { if (this.pos >= 0) toggleFold(this.view, this.pos, e.altKey); });
    this.area.addEventListener('mousemove', this.onMove);
    this.area.addEventListener('mouseleave', this.onLeave);
  }

  private onMove = (e: MouseEvent) => {
    const away = (e.target as HTMLElement).closest('.dochead') || document.body.classList.contains('dx-dragging');
    this.y = away ? null : e.clientY;
    this.place();
  };

  private onLeave = () => { this.y = null; this.place(); };

  private place() {
    const y = this.y;
    this.pos = -1;
    if (y !== null) {
      for (const { pos } of foldable(this.view.state.doc)) {
        const dom = this.view.nodeDOM(pos);
        if (!(dom instanceof HTMLElement) || !dom.getClientRects().length) continue; // inside a folded section
        const box = dom.getBoundingClientRect();
        if (y < box.top - 4 || y > box.bottom + 4) continue;
        this.pos = pos;
        this.show(dom, box, !!foldKey.getState(this.view.state)?.folded.has(pos));
        break;
      }
    }
    if (this.pos < 0) this.el.style.display = 'none';
  }

  private show(dom: HTMLElement, box: DOMRect, folded: boolean) {
    const range = document.createRange();
    range.selectNodeContents(dom);
    const rects = range.getClientRects();
    const last = rects[rects.length - 1] ?? new DOMRect(box.left, box.top, 0, box.height);
    const host = this.host.getBoundingClientRect();
    // A folded heading ends with "…" (docs.css): the caret goes after it.
    const gap = folded ? parseFloat(getComputedStyle(dom).fontSize) * 1.6 : 6;
    this.el.style.display = '';
    this.el.style.left = `${Math.min(last.right - host.left + gap, host.width - 22)}px`;
    this.el.style.top = `${last.top - host.top + (last.height - 22) / 2}px`;
    this.el.setAttribute('aria-expanded', String(!folded));
  }

  update(view: EditorView) {
    this.view = view;
    if (this.y !== null) this.place();
  }

  destroy() {
    keepFolds(this.view.state, this.path);
    this.area.removeEventListener('mousemove', this.onMove);
    this.area.removeEventListener('mouseleave', this.onLeave);
    this.el.remove();
  }
}

/** Folding for the document at `path`; loadFolds brings the folds kept for it. */
export function foldPlugin(path: string): Plugin<FoldState> {
  return new Plugin<FoldState>({
    key: foldKey,
    state: {
      init: () => ({ folded: new Set<number>(), decos: DecorationSet.empty }),
      apply(tr, prev) {
        const meta = tr.getMeta(foldKey) as ReadonlySet<number> | undefined;
        let folded = meta ?? prev.folded;
        if (!folded.size) return folded === prev.folded ? prev : { folded, decos: DecorationSet.empty };
        if (!meta && tr.docChanged) {
          folded = new Set([...folded].map((p) => tr.mapping.map(p, 1)).filter((p) => p < tr.doc.content.size && levelOf(tr.doc.nodeAt(p)) > 0));
        }
        // The cursor went into a folded section, or text was written there: show it.
        if ((tr.selectionSet || tr.docChanged) && !(tr.selection instanceof AllSelection)) {
          const hides = above(tr.doc, tr.selection.head).filter((p) => folded.has(p));
          if (hides.length) folded = new Set([...folded].filter((p) => !hides.includes(p)));
        }
        return folded === prev.folded ? prev : { folded, decos: decorate(tr.doc, folded) };
      },
    },
    props: { decorations: (state) => foldKey.getState(state)?.decos },
    view: (view) => new Caret(view, path),
  });
}
