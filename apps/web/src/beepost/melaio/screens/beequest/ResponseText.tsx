// Read-only response text with search (a count, next / previous), line numbers, JSON folding (by level too) and a
// menu on a right-click. CodeMirror draws only what's on screen — very long lines too — so a 20 MB body stays smooth.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Compartment, EditorState, type Text } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers, type Panel, type ViewUpdate } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { HighlightStyle, LanguageDescription, bracketMatching, codeFolding, foldEffect, foldGutter, foldKeymap, indentUnit, syntaxHighlighting, unfoldAll } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, search, searchKeymap, setSearchQuery } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";
import { Icon } from "../../components/Icon";
import { keyGlyph, shortcutOf } from "../../lib/hotkeys";
import { openMenu, type MenuEntry } from "../../lib/menu";
import { foldRanges } from "../../lib/beequest/jsonview";

const colours = HighlightStyle.define([
  { tag: t.propertyName, class: "bq-j-k" },
  { tag: t.string, class: "bq-j-s" },
  { tag: t.number, class: "bq-j-n" },
  { tag: [t.bool, t.null], class: "bq-j-b" },
  { tag: t.punctuation, class: "bq-j-p" },
]);

// The toolbar (view, filter, fold, search, copy) folds away to give the body room; its button or ⌘F brings it back.
const BAR_KEY = "melaio:beepost-res-bar";
const readBar = () => { try { return localStorage.getItem(BAR_KEY) === "1"; } catch { return false; } };

// Matches counted up to this (then "10000+").
const MAX_COUNT = 10_000;
// The text of a doc (and in lower case), made once: counting runs on every key typed, and a native indexOf over it
// takes milliseconds where CodeMirror's cursor takes most of a second on 20 MB.
const docText = new WeakMap<Text, { raw: string; lower?: string }>();

/** Where the matches of a literal query start, in order (as CodeMirror's search finds them: not overlapping). */
function matchStarts(state: EditorState, q: SearchQuery): { starts: number[]; capped: boolean } {
  const starts: number[] = [];
  let d = docText.get(state.doc);
  if (!d) docText.set(state.doc, (d = { raw: state.doc.toString() }));
  let hay = d.raw, needle = q.search;
  if (!q.caseSensitive) {
    d.lower ??= d.raw.toLowerCase();
    needle = needle.toLowerCase();
    if (d.lower.length !== d.raw.length || needle.length !== q.search.length) {
      // A letter whose lower case is longer (İ): offsets would drift — CodeMirror's own cursor then.
      const c = q.getCursor(state);
      for (let r = c.next(); !r.done; r = c.next()) { if (starts.length >= MAX_COUNT) return { starts, capped: true }; starts.push(r.value.from); }
      return { starts, capped: false };
    }
    hay = d.lower;
  }
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
    if (starts.length >= MAX_COUNT) return { starts, capped: true };
    starts.push(at);
  }
  return { starts, capped: false };
}

/** The find bar: the text, how many matches and which one is selected, previous / next, match case. */
function findPanel(view: EditorView, where?: string): Panel {
  const dom = document.createElement("div");
  dom.className = "bq-find";
  const input = document.createElement("input");
  input.className = "input sm mono bq-find-q";
  const title = where ? `Find in ${where}` : "Find";
  input.placeholder = title;
  input.spellcheck = false;
  input.setAttribute("aria-label", title);
  input.setAttribute("main-field", "true"); // what openSearchPanel focuses when the bar is already open
  const count = document.createElement("span");
  count.className = "bq-find-n mono";
  count.setAttribute("aria-live", "polite");
  const button = (text: string, title: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn ghost xs";
    b.textContent = text;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.onclick = run;
    return b;
  };
  const matchCase = document.createElement("input");
  matchCase.type = "checkbox";
  const caseLabel = document.createElement("label");
  caseLabel.className = "bq-check bq-find-case";
  caseLabel.title = "Match case";
  caseLabel.append(matchCase, "Aa");
  dom.append(input, count,
    button("↑", `Previous match (${keyGlyph("shift+enter")})`, () => findPrevious(view)),
    button("↓", `Next match (${keyGlyph("enter")})`, () => findNext(view)),
    caseLabel,
    button("✕", "Close (esc)", () => { closeSearchPanel(view); view.focus(); }));

  let starts: number[] = [];
  let capped = false;
  const origin = view.state.selection.main.from; // typing finds the first match from here on
  const recount = (state: EditorState) => {
    const q = getSearchQuery(state);
    ({ starts, capped } = q.valid ? matchStarts(state, q) : { starts: [], capped: false });
  };
  const label = (state: EditorState) => {
    const none = !!getSearchQuery(state).search && !starts.length;
    dom.classList.toggle("none", none);
    if (!getSearchQuery(state).search) { count.textContent = ""; return; }
    if (none) { count.textContent = "No results"; return; }
    const sel = state.selection.main;
    let lo = 0, hi = starts.length - 1, at = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (starts[m] === sel.from) { at = m; break; }
      if (starts[m] < sel.from) lo = m + 1; else hi = m - 1;
    }
    const n = `${starts.length}${capped ? "+" : ""}`;
    count.textContent = at >= 0 && !sel.empty ? `${at + 1} of ${n}` : `${n} result${starts.length === 1 ? "" : "s"}`;
  };
  const commit = () => {
    const q = new SearchQuery({ search: input.value, caseSensitive: matchCase.checked, literal: true });
    if (!q.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(q) });
  };
  const jumpFirst = () => {
    const from = starts.find((s) => s >= origin) ?? starts[0];
    if (from === undefined) return;
    const r = getSearchQuery(view.state).getCursor(view.state, from).next();
    if (!r.done) view.dispatch({ selection: { anchor: r.value.from, head: r.value.to }, effects: EditorView.scrollIntoView(r.value.from, { y: "center" }) });
  };
  input.oninput = () => { commit(); jumpFirst(); };
  matchCase.onchange = () => { commit(); jumpFirst(); };
  input.onkeydown = (e) => {
    const again = e.key === "Enter" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "g");
    if (again) { e.preventDefault(); if (e.shiftKey) findPrevious(view); else findNext(view); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSearchPanel(view); view.focus(); }
  };
  const q0 = getSearchQuery(view.state);
  input.value = q0.search;
  matchCase.checked = q0.caseSensitive;
  recount(view.state);
  label(view.state);
  return {
    dom,
    top: true,
    mount() { input.focus(); input.select(); },
    update(u: ViewUpdate) {
      const q = getSearchQuery(u.state);
      const changed = q !== getSearchQuery(u.startState) || u.docChanged;
      if (changed) {
        recount(u.state);
        if (input.value !== q.search) input.value = q.search;
        matchCase.checked = q.caseSensitive;
      }
      if (changed || u.selectionSet) label(u.state);
    },
  };
}

/** The find bar as CodeMirror's createPanel; `where` names what it searches ("response", "body"), none: "Find". */
export const findPanelFor = (where?: string) => (view: EditorView) => findPanel(view, where);

/** onContext: the menu for a right-click at a place of the text (pos, and where on screen); none: the browser's own.
 *  keepBar: the toolbar stays shown (a filter is on, say), whatever was picked. */
export function ResponseText({ text, json = false, children, onContext, keepBar = false }: { text: string; json?: boolean; children?: ReactNode; onContext?(pos: number, x: number, y: number): MenuEntry[] | undefined; keepBar?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [barOpen, setBarOpen] = useState(readBar);
  const showBar = barOpen || keepBar;
  const toggleBar = (v: boolean) => { setBarOpen(v); try { localStorage.setItem(BAR_KEY, v ? "1" : "0"); } catch { /* private mode */ } };
  const view = useRef<EditorView | null>(null);
  const language = useRef(new Compartment());
  // Large bodies stay searchable in full without the cost of syntax parsing.
  const highlight = json && text.length <= 200_000;
  useEffect(() => {
    const v = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: "",
        extensions: [
          EditorState.readOnly.of(true), EditorView.editable.of(false),
          EditorState.allowMultipleSelections.of(true),
          EditorView.contentAttributes.of({ tabindex: "0", "aria-label": "Response body", "aria-readonly": "true" }),
          lineNumbers(), drawSelection(), highlightActiveLine(), codeFolding(),
          bracketMatching(), syntaxHighlighting(colours), language.current.of([]),
          search({ top: true, literal: true, createPanel: findPanelFor("response") }),
          keymap.of([...searchKeymap, ...defaultKeymap, ...foldKeymap]),
        ],
      }),
    });
    view.current = v;
    return () => { view.current = null; v.destroy(); };
  }, []);
  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === text) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: 0 } });
    v.scrollDOM.scrollTop = 0;
  }, [text]);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    let cancelled = false;
    v.dispatch({ effects: language.current.reconfigure([]) });
    const d = highlight ? LanguageDescription.matchFilename(languages, "response.json") : null;
    if (d) void d.load().then((l) => {
      if (!cancelled) v.dispatch({ effects: language.current.reconfigure([
        l, indentUnit.of("  "), foldGutter(),
        indentationMarkers({
          markerType: "fullScope", highlightActiveBlock: true,
          thickness: 1, activeThickness: 1.5,
          colors: {
            light: "var(--guide)", dark: "var(--guide)",
            activeLight: "var(--guide-active)", activeDark: "var(--guide-active)",
          },
        }),
      ]) });
    });
    return () => { cancelled = true; };
  }, [highlight]);
  /** Folds what's `level` deep (1: the top object's fields show, folded), after unfolding all; 0: unfolds all. */
  const foldTo = (level: number) => {
    const v = view.current;
    if (!v) return;
    unfoldAll(v);
    const ranges = level ? foldRanges(text, level) : [];
    if (ranges.length) v.dispatch({ effects: ranges.map((r) => foldEffect.of(r)) });
  };
  const menu = (e: React.MouseEvent) => {
    const v = view.current;
    if (!v || !onContext) return;
    const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
    if (pos === null) return;
    const items = onContext(pos, e.clientX, e.clientY);
    if (!items?.length) return;
    e.preventDefault();
    const sel = v.state.selection.main, picked = v.state.sliceDoc(sel.from, sel.to);
    openMenu(e.clientX, e.clientY, picked ? [{ label: "Copy", run: () => void navigator.clipboard.writeText(picked) }, "-", ...items] : items);
  };
  return (
    <div className={"bq-response-text" + (showBar ? "" : " bar-off")} onKeyDownCapture={(e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f" && view.current) {
        e.preventDefault(); e.stopPropagation(); setBarOpen(true); openSearchPanel(view.current);
      }
    }}>
      {!showBar && (
        <button type="button" className="btn ghost xs icon bq-bar-toggle" aria-label="Show the toolbar"
          title={"Show the toolbar: view, filter, fold, search, copy (" + shortcutOf("find") + " opens it with the search)"} onClick={() => toggleBar(true)}><Icon name="sliders" size={12} /></button>
      )}
      {showBar && <div className="bq-body-bar bq-response-toolbar">
        {children ?? <><span className="bq-response-kind">{json ? "JSON" : "Text"}</span><span className="spacer" /></>}
        {json && (
          <span className="bq-fold" role="group" aria-label="Fold JSON by level">
            <span className="bq-bar-l">Fold</span>
            {[1, 2, 3].map((n) => <button key={n} type="button" className="btn ghost xs" title={`Show ${n} level${n > 1 ? "s" : ""}, fold what's deeper`} onClick={() => foldTo(n)}>{n}</button>)}
            <button type="button" className="btn ghost xs" title="Unfold all" onClick={() => foldTo(0)}>All</button>
          </span>
        )}
        <button type="button" className="btn ghost xs icon" aria-label="Search" title={"Find in response (" + shortcutOf("find") + ")"} onClick={() => { if (view.current) openSearchPanel(view.current); }}><Icon name="search" size={12} /></button>
        {!keepBar && <button type="button" className="btn ghost xs icon" aria-label="Hide the toolbar" title="Hide the toolbar" onClick={() => toggleBar(false)}><Icon name="chevU" size={11} /></button>}
      </div>}
      <div ref={box} className="bq-response-editor" onContextMenu={menu} />
    </div>
  );
}
