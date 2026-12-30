// A small CodeMirror editor for Beequest's bodies and scripts: highlighting
// (loaded on demand), brackets, undo, Tab to indent. Changes from outside (an
// example added, Format) replace the text.
import { useEffect, useRef } from "react";
import { Compartment, EditorState, RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, drawSelection, highlightActiveLine, keymap, lineNumbers, placeholder as hint, tooltips, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { LanguageDescription, bracketMatching, defaultHighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { autocompletion, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { search, searchKeymap } from "@codemirror/search";
import { sampleSource, type Sample } from "../../lib/beequest/complete";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { refreshVars, varsExtension } from "../../lib/beequest/cmvars";
import { commentFallback } from "../../lib/comments";
import { useBee, varInfo } from "../../store/beequest";
import { findPanelFor } from "./ResponseText";

const FILE: Record<string, string> = { js: "script.js", json: "body.json", xml: "body.xml", proto: "schema.proto", sh: "script.sh", py: "main.py", go: "main.go" };

// JSON bodies take // and /* */ comments (taken out before sending, see stripJsonComments); the JSON
// grammar knows none, so they're marked here, dimmed, the same way they're found when sent.
const commentMark = Decoration.mark({ class: "bq-comment" });
function jsonComments(doc: string): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  if (!doc.includes("/")) return b.finish();
  for (let i = 0, str = false; i < doc.length; i++) {
    const c = doc[i];
    if (str) { if (c === "\\") i++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === "/" && doc[i + 1] === "/") { const e = doc.indexOf("\n", i); const end = e < 0 ? doc.length : e; b.add(i, end, commentMark); i = end; }
    else if (c === "/" && doc[i + 1] === "*") { const e = doc.indexOf("*/", i + 2); const end = e < 0 ? doc.length : e + 2; b.add(i, end, commentMark); i = end - 1; }
  }
  return b.finish();
}
const jsonCommentMarks = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(v: EditorView) { this.decorations = jsonComments(v.state.doc.toString()); }
  update(u: ViewUpdate) { if (u.docChanged) this.decorations = jsonComments(u.state.doc.toString()); }
}, { decorations: (p) => p.decorations });

export function CodeBox({ value, onChange, lang = "text", placeholder, minH = 120, vars, singleLine, expand, onEnter, onPasteText, autoFocus, complete, extensions, onEditor }: {
  value: string; onChange(v: string): void; lang?: "js" | "json" | "xml" | "text" | "proto" | "sh" | "py" | "go"; placeholder?: string; minH?: number;
  /** mark {{variables}} and show their values on hover */ vars?: boolean;
  /** one line, like an input (the URL): Enter runs onEnter, pasted lines are joined */ singleLine?: boolean;
  /** singleLine: focused and longer than the box, it opens downward, wrapped, until it loses the focus */ expand?: boolean;
  onEnter?(): void;
  /** pasted text: true = taken care of (a curl command) */ onPasteText?(text: string): boolean;
  autoFocus?: boolean;
  /** scripts: what bee.* holds now (the last run), for completions after a dot */ complete?: () => Sample | undefined;
  /** Reconfigured without replacing the editor, its selection or its undo history. */ extensions?: Extension;
  onEditor?(editor: EditorView | null): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cb = useRef(onChange);
  cb.current = onChange;
  const enter = useRef(onEnter);
  enter.current = onEnter;
  const pasted = useRef(onPasteText);
  pasted.current = onPasteText;
  const outside = useRef<string | null>(null);
  const sample = useRef(complete);
  sample.current = complete;
  const custom = useRef(new Compartment());
  const ready = useRef(onEditor);
  ready.current = onEditor;
  useEffect(() => {
    const language = new Compartment();
    const wrap = new Compartment();
    const dark = document.documentElement.dataset.theme === "dark";
    // expand: the same editor, wrapped and on top (the caret, undo and the marks stay as they are).
    let open = false;
    const setOpen = (o: boolean) => {
      if (o === open || view.current !== v) return;
      open = o;
      box.current?.classList.toggle("open", o);
      v.dispatch({ effects: [wrap.reconfigure(o ? EditorView.lineWrapping : []), EditorView.scrollIntoView(v.state.selection.main.head)] });
    };
    const v = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          ...(singleLine ? [] : [lineNumbers(), highlightActiveLine(), EditorView.lineWrapping,
            search({ top: true, literal: true, createPanel: findPanelFor() })]),
          history(), drawSelection(), indentOnInput(), bracketMatching(), closeBrackets(),
          syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle, { fallback: true }),
          keymap.of([
            { key: "Mod-Enter", run: () => true }, // the page sends (⌘↵); no blank line
            ...(singleLine ? [{ key: "Enter", run: () => { enter.current?.(); return true; } }] : []),
            ...(singleLine ? [] : searchKeymap), // ⌘F: find in the body or the script
            ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...(singleLine ? [] : [indentWithTab]),
          ]),
          language.of([]), wrap.of([]), custom.current.of(extensions ?? []), placeholder ? hint(placeholder) : [],
          complete ? autocompletion({ override: [sampleSource(() => sample.current?.())], icons: false }) : [],
          commentFallback(lang === "json" || lang === "js" || lang === "proto" ? "//" : "#"), // ⌘/ in a JSON body: // (taken out before sending)
          lang === "json" ? jsonCommentMarks : [],
          // The hover card goes on the body: the editor's box (overflow hidden, the app's layers) would cut it off.
          vars ? [varsExtension(varInfo), tooltips({ parent: document.body })] : [],
          EditorView.domEventHandlers({
            paste: (e, ed) => {
              const t = e.clipboardData?.getData("text") ?? "";
              if (pasted.current?.(t)) { e.preventDefault(); return true; }
              if (singleLine && /\n/.test(t)) { e.preventDefault(); ed.dispatch(ed.state.replaceSelection(t.replace(/\s*\r?\n\s*/g, " ").trim())); return true; }
              return false;
            },
          }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            const text = u.state.doc.toString();
            if (text !== outside.current) cb.current(text);
          }),
          // Not inside an update or a measure (dispatching there throws): right after it.
          singleLine && expand ? EditorView.updateListener.of((u) => {
            if (!u.focusChanged && !u.docChanged) return;
            if (!u.view.hasFocus) { queueMicrotask(() => setOpen(false)); return; }
            if (open) return;
            u.view.requestMeasure({
              read: (ed) => ed.scrollDOM.scrollWidth > ed.scrollDOM.clientWidth + 1,
              write: (long) => { if (long) queueMicrotask(() => setOpen(true)); },
            });
          }) : [],
        ],
      }),
    });
    view.current = v;
    ready.current?.(v);
    if (autoFocus) { v.focus(); v.dispatch({ selection: { anchor: v.state.doc.length } }); } // the caret at the end
    const d = FILE[lang] ? LanguageDescription.matchFilename(languages, FILE[lang]) : null;
    if (d) void d.load().then((l) => { if (view.current === v) v.dispatch({ effects: language.reconfigure(l) }); });
    // The environment, its values or the profile changed: redo the marks (after the store's update, never inside one of ours).
    let queued = false;
    const unsub = vars ? useBee.subscribe(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; if (view.current === v) v.dispatch({ effects: refreshVars.of(null) }); });
    }) : undefined;
    return () => { unsub?.(); v.destroy(); if (view.current === v) { view.current = null; ready.current?.(null); } };
  }, [lang, vars, singleLine, expand]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    view.current?.dispatch({ effects: custom.current.reconfigure(extensions ?? []) });
  }, [extensions, lang, vars, singleLine, expand]);
  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === value) return;
    outside.current = value;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    outside.current = null;
  }, [value]);
  return <div ref={box} className={"bq-code" + (singleLine ? " single" : "")} style={singleLine ? undefined : { minHeight: minH }} />;
}
