// The Markdown editor of SCR-MANAGE-CONTENT (US-H7.2): CodeMirror 6 on the page's whole file. It gives the text back as it
// was typed: a file whose lines end in CRLF keeps them, pasted lines included.
// US-H7.4/AC5: an image or a PDF pasted or dropped in it goes to `upload`, and the Markdown it gives back is inserted.
import { useEffect, useLayoutEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, Text } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { languageOf } from "../portal/code/highlight";

/** CRLF when every line ends in it; else LF, and a stray CR stays a character of its line. */
const lineEndOf = (text: string): string => (text.includes("\r\n") && !/(^|[^\r])\n|\r(?!\n)/.test(text) ? "\r\n" : "\n");

/** US-H7.4/AC5: the files of a paste or a drop that go next to the pages: images and PDFs. */
const assetFiles = (data: DataTransfer | null | undefined): File[] =>
  [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/") || f.type === "application/pdf");

interface EditorProps {
  value: string;
  readOnly: boolean;
  onChange(text: string): void;
  /** US-H7.4/AC5: uploads a pasted or dropped file and gives the Markdown to insert for it; undefined when it failed. */
  upload?(file: File): Promise<string | undefined>;
}

/** The line end is read once: give it another `key` to show another version of the file. */
export function MarkdownEditor({ value, readOnly, onChange, upload }: EditorProps) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  const uploads = useRef(upload);
  uploads.current = upload;

  useLayoutEffect(() => {
    const eol = lineEndOf(value);
    const language = new Compartment();
    /** US-H7.4/AC5: each file uploaded in turn, its link inserted at the cursor (a drop first puts the cursor where it fell). */
    const insertFiles = (v: EditorView, e: Event, files: File[], at: number | null): boolean => {
      const send = uploads.current;
      if (readOnly || !send || !files.length) return false;
      e.preventDefault();
      if (at !== null) v.dispatch({ selection: { anchor: at } });
      void (async () => {
        let n = 0;
        for (const file of files) {
          const link = await send(file).catch(() => undefined);
          if (!link || view.current !== v) continue;
          const text = `${n++ ? " " : ""}${link}`;
          const { from, to } = v.state.selection.main;
          v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true });
        }
      })();
      return true;
    };
    const dropAt = (v: EditorView, e: DragEvent): number | null => {
      try {
        return v.posAtCoords({ x: e.clientX, y: e.clientY });
      } catch {
        return null; // no layout to place it by: at the cursor
      }
    };
    const editor = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          EditorState.lineSeparator.of(eol),
          EditorView.clipboardInputFilter.of((text) => text.replace(/\r\n?|\n/g, eol)),
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({ "aria-label": "Guide Markdown", ...(readOnly ? { "aria-readonly": "true", tabindex: "0" } : {}) }),
          EditorView.lineWrapping,
          lineNumbers(),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          syntaxHighlighting(defaultHighlightStyle),
          language.of([]),
          EditorView.updateListener.of((u) => { if (u.docChanged) changed.current(u.state.sliceDoc()); }),
          EditorView.domEventHandlers({
            paste: (e, v) => insertFiles(v, e, assetFiles(e.clipboardData), null),
            drop: (e, v) => insertFiles(v, e, assetFiles(e.dataTransfer), dropAt(v, e)),
          }),
        ],
      }),
    });
    view.current = editor;
    let live = true;
    languageOf("markdown")?.load().then(
      (support) => { if (live) editor.dispatch({ effects: language.reconfigure(support) }); },
      () => undefined, // without its colours the editor still works
    );
    return () => {
      live = false;
      view.current = null;
      editor.destroy();
    };
    // The value is only where it starts: the effect below keeps it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  // A change from outside (the frontmatter panel) replaces only what differs, so the cursor and the undo history stay.
  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.sliceDoc() === value) return;
    const old = editor.state.doc.toString();
    const next = value.split(editor.state.lineBreak).join("\n");
    const most = Math.min(old.length, next.length);
    let from = 0;
    while (from < most && old[from] === next[from]) from++;
    let end = 0;
    while (end < most - from && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
    editor.dispatch({ changes: { from, to: old.length - end, insert: Text.of(next.slice(from, next.length - end).split("\n")) } });
  }, [value]);

  useEffect(() => () => { view.current = null; }, []);

  return <div className="md-editor" ref={box} />;
}
