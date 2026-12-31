// The editor of SCR-MANAGE-CONTENT (US-H7.2): the block editor of Melaio's Docs space (beepost/melaio/lib/docs/editor,
// copied by scripts/port-docs-editor.mjs) on the page's whole Markdown file. A block that wasn't touched is written back
// byte for byte; an edited one is written as Markdown again. A file whose lines end in CRLF keeps them.
// US-H7.4: an image next to the page shows through `assetUrl` (AC2); an image or a PDF pasted, dropped or picked goes to
// `upload`, and what it gives back is inserted (AC5).
import { useLayoutEffect, useRef, useState } from "react";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import "prosemirror-view/style/prosemirror.css";
import { adoptOrder, fromSource, keepTableSources, toSource } from "../beepost/melaio/lib/docs/editor/document";
import { FrozenView } from "../beepost/melaio/lib/docs/editor/frozen";
import { editorPlugins } from "../beepost/melaio/lib/docs/editor/keymap";
import { editorSchema as s } from "../beepost/melaio/lib/docs/editor/schema";
import { TaskItemView } from "../beepost/melaio/lib/docs/editor/taskitem";
import { nodeViews } from "../beepost/melaio/lib/docs/editor/views";
import "../beepost/melaio/styles/docs-editor.css";
import { diagramSvg } from "../portal/code/Diagram";
import { EditorToolbar } from "./EditorToolbar";
import "./editor.css";

/** What a pasted, dropped or picked file becomes in the text. */
export interface Uploaded { image: boolean; label: string; link: string }

interface EditorProps {
  value: string;
  onChange(text: string): void;
  onSave(): void;
  /** US-H7.4/AC2: the URL an image's address in the page loads from. */
  assetUrl(src: string): string;
  /** US-H7.4/AC5: uploads a file next to the page; undefined when it failed. */
  upload(file: File): Promise<Uploaded | undefined>;
}

/** CRLF when every line ends in it; else LF, and a stray CR stays a character of its line. */
const lineEndOf = (text: string): string => (text.includes("\r\n") && !/(^|[^\r])\n|\r(?!\n)/.test(text) ? "\r\n" : "\n");

/** US-H7.4/AC5: the files that go next to the pages: images and PDFs. */
const assetFiles = (data: DataTransfer | null): File[] =>
  [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/") || f.type === "application/pdf");

/** The editor's view by its text box, for the tests. */
export const editorViews = new WeakMap<Element, EditorView>();

let drawn = 0;
/** Draws the diagram a code block's preview holds, by the portal's mermaid; one it can't draw says so. */
async function drawDiagram(root: HTMLElement): Promise<void> {
  const box = root.querySelector<HTMLElement>("[data-mermaid]");
  if (!box) return;
  const source = new TextDecoder().decode(Uint8Array.from(atob(box.dataset.mermaid ?? ""), (c) => c.charCodeAt(0)));
  try {
    box.innerHTML = await diagramSvg(`mmd-edit-${++drawn}`, source);
  } catch {
    box.textContent = "This diagram could not be drawn.";
  }
}

/** The file's shape is read once: give it another `key` to show another version of the file. */
export function MarkdownEditor({ value, onChange, onSave, assetUrl, upload }: EditorProps) {
  const box = useRef<HTMLDivElement>(null);
  const live = useRef({ onChange, onSave, assetUrl, upload });
  live.current = { onChange, onSave, assetUrl, upload };
  /** Puts a text changed outside (the frontmatter panel) in the editor. */
  const adopt = useRef<(text: string) => void>(() => undefined);
  const insert = useRef<(files: File[], at?: number) => void>(() => undefined);
  const [ui, setUi] = useState<{ view: EditorView; state: EditorState }>();

  useLayoutEffect(() => {
    const eol = lineEndOf(value);
    const toLf = (text: string) => (eol === "\n" ? text : text.replaceAll("\r\n", "\n"));
    const { doc, sources, wrapWidth } = fromSource(toLf(value));
    /** The line ends the file finishes with, kept whatever block comes last. */
    const end = value.trim() ? /\n*$/.exec(toLf(value))![0] : "\n";
    /** The text as the editor last gave or got it. */
    let text = value;

    const textOf = (of: PMNode): string => {
      const out = toSource(of, sources, wrapWidth).replace(/\n*$/, end);
      return eol === "\n" ? out : out.replace(/\r?\n/g, eol);
    };

    const view: EditorView = new EditorView(box.current!, {
      state: EditorState.create({ doc, plugins: editorPlugins(() => live.current.onSave(), () => undefined) }),
      attributes: { class: "markdown editor__doc", role: "textbox", "aria-multiline": "true", "aria-label": "Guide Markdown" },
      nodeViews: {
        frozen: (node, v, getPos) => new FrozenView(node, v, getPos),
        list_item: (node, v, getPos) => (node.attrs.checked === null ? (null as unknown as TaskItemView) : new TaskItemView(node, v, getPos)),
        code_block: (node, v, getPos) => nodeViews.code_block(node, v, getPos, { diagrams: "mermaid", renderMermaid: drawDiagram }),
        callout: nodeViews.callout,
        toggle: nodeViews.toggle,
        tabs: nodeViews.tabs,
        image: (node) => {
          const img = document.createElement("img");
          img.src = live.current.assetUrl(node.attrs.src as string);
          img.alt = (node.attrs.alt as string | null) ?? "";
          if (node.attrs.title) img.title = node.attrs.title as string;
          return { dom: img };
        },
      },
      handlePaste: (_v, e) => take(e, assetFiles(e.clipboardData)),
      handleDrop: (v, e) => take(e, assetFiles(e.dataTransfer), v.posAtCoords({ left: e.clientX, top: e.clientY })?.pos),
      dispatchTransaction(tr) {
        const before = view.state.doc;
        view.updateState(view.state.apply(tr));
        setUi({ view, state: view.state });
        if (!tr.docChanged) return;
        keepTableSources(before, view.state.doc, sources);
        if (tr.getMeta("adopt")) return;
        text = textOf(view.state.doc);
        live.current.onChange(text);
      },
    });

    function take(e: Event, files: File[], at?: number): boolean {
      if (!files.length) return false;
      e.preventDefault();
      insert.current(files, at);
      return true;
    }

    insert.current = (files, at) => {
      void (async () => {
        for (const file of files) {
          const done = await live.current.upload(file).catch(() => undefined);
          if (!done || view.isDestroyed) continue;
          const node = done.image
            ? s.nodes.image!.create({ src: done.link, alt: done.label })
            : s.text(done.label, [s.marks.link!.create({ href: done.link })]);
          // The document may have got shorter during the upload.
          const tr = at === undefined ? view.state.tr.replaceSelectionWith(node, false) : view.state.tr.insert(Math.min(at, view.state.doc.content.size), node);
          view.dispatch(tr);
          if (at !== undefined) at += node.nodeSize;
        }
      })();
    };

    // Only the blocks that differ are replaced, so the cursor and the undo history stay.
    adopt.current = (next) => {
      if (next === text) return;
      text = next;
      const parsed = fromSource(toLf(next));
      const old = view.state.doc;
      const fresh = parsed.doc;
      const most = Math.min(old.childCount, fresh.childCount);
      let head = 0;
      while (head < most && old.child(head).eq(fresh.child(head))) head++;
      let tail = 0;
      while (tail < most - head && old.child(old.childCount - 1 - tail).eq(fresh.child(fresh.childCount - 1 - tail))) tail++;
      let from = 0;
      let to = old.content.size;
      const added: PMNode[] = [];
      fresh.forEach((node, _offset, i) => {
        const fromEnd = fresh.childCount - 1 - i;
        const kept = i < head ? old.child(i) : fromEnd < tail ? old.child(old.childCount - 1 - fromEnd) : undefined;
        if (!kept) added.push(node);
        else if (i < head) from += kept.nodeSize;
        else to -= kept.nodeSize;
        sources.set(kept ?? node, parsed.sources.get(node) ?? "");
      });
      view.dispatch(view.state.tr.replaceWith(from, to, added).setMeta("adopt", true).setMeta("addToHistory", false));
      adoptOrder(view.state.doc, sources);
    };

    editorViews.set(view.dom, view);
    setUi({ view, state: view.state });
    return () => view.destroy();
    // The value is only where it starts: the effect below keeps it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => adopt.current(value), [value]);

  return (
    <div className="write-pane">
      {ui && <EditorToolbar view={ui.view} state={ui.state} onFiles={(files) => insert.current(files)} />}
      <div className="docpage"><div className="editor" ref={box} /></div>
    </div>
  );
}
