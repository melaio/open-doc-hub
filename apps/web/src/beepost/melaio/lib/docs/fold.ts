// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
// Sections fold under their heading while reading: a caret before each
// top-level heading hides what follows it, up to the next heading of the same
// or a higher level. Only on screen: the file never changes. The folds are kept
// per document for the session, so a repaint or coming back keeps them; the
// editor (editor/fold) shares them.
import { modGlyph } from "../hotkeys";

const folds = new Map<string, Set<string>>();

export const foldTitle = () => `Fold or unfold this section (${modGlyph("alt")}-click: every heading of this level)`;

export const CHEVRON = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';

const levelOf = (el: Element) => Number(/^H([1-6])$/.exec(el.tagName)?.[1] ?? 0);

/** The slugs of the document's folded headings; changed in place. */
export const foldsOf = (path: string): Set<string> => setOf(path);

function setOf(path: string): Set<string> {
  let s = folds.get(path);
  if (!s) { s = new Set(); folds.set(path, s); }
  return s;
}

const heads = (host: HTMLElement) =>
  Array.from(host.children).filter((el): el is HTMLElement => levelOf(el) > 0 && el.classList.contains("md-heading"));

/** Something to fold: the next block is not a heading of the same or a higher level. */
function hasBody(h: HTMLElement): boolean {
  const next = h.nextElementSibling;
  if (!next) return false;
  const l = levelOf(next);
  return !l || l > levelOf(h);
}

/** Puts a caret on each heading with a section under it and draws the folds kept for the document. */
export function mountFolds(host: HTMLElement, path: string): void {
  host.dataset.foldPath = path;
  for (const h of heads(host)) {
    if (!hasBody(h)) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "md-fold";
    b.tabIndex = -1;
    b.title = foldTitle();
    b.setAttribute("aria-label", "Fold or unfold this section");
    b.innerHTML = CHEVRON;
    h.prepend(b);
  }
  paint(host, setOf(path));
}

function paint(host: HTMLElement, folded: Set<string>) {
  let cut = 7; // the level of the folded heading whose section we are in; 7: none
  for (const el of Array.from(host.children)) {
    const l = el.classList.contains("md-heading") ? levelOf(el) : 0;
    if (l && l <= cut) cut = 7;
    const away = cut < 7;
    el.classList.toggle("md-folded-away", away);
    if (!l) continue;
    const fold = !away && !!el.querySelector(":scope > .md-fold") && folded.has((el as HTMLElement).dataset.slug ?? "");
    el.classList.toggle("md-folded", fold);
    el.querySelector(":scope > .md-fold")?.setAttribute("aria-expanded", String(!fold));
    if (fold) cut = l;
  }
}

/** A click on a caret: folds or unfolds its section (all: every heading of its level). False when the click is not on one. */
export function foldClick(target: HTMLElement, all: boolean): boolean {
  const b = target.closest<HTMLElement>(".md-fold");
  if (!b) return false;
  const h = b.parentElement;
  const host = h?.parentElement;
  const path = host?.dataset.foldPath;
  if (!h || !host || path === undefined) return true;
  const folded = setOf(path);
  const fold = !folded.has(h.dataset.slug ?? "");
  const which = all ? heads(host).filter((x) => x.tagName === h.tagName && x.querySelector(":scope > .md-fold")) : [h];
  for (const x of which) {
    const slug = x.dataset.slug ?? "";
    if (fold) folded.add(slug); else folded.delete(slug);
  }
  paint(host, folded);
  return true;
}

/** Unfolds the sections that hide el, so a jump to it lands on something visible. */
export function revealFold(el: HTMLElement): void {
  const host = el.closest<HTMLElement>("[data-fold-path]");
  if (!host) return;
  let top: Element | null = el;
  while (top && top.parentElement !== host) top = top.parentElement;
  if (!top || !top.classList.contains("md-folded-away")) return;
  const folded = setOf(host.dataset.foldPath ?? "");
  let lim = top.classList.contains("md-heading") ? levelOf(top) || 7 : 7;
  for (let p = top.previousElementSibling; p && lim > 1; p = p.previousElementSibling) {
    const l = p.classList.contains("md-heading") ? levelOf(p) : 0;
    if (!l || l >= lim) continue;
    folded.delete((p as HTMLElement).dataset.slug ?? "");
    lim = l;
  }
  paint(host, folded);
}
