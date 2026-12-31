// The formatting toolbar over the editor of SCR-MANAGE-CONTENT (US-H7.2), after the one of Melaio's Docs space: undo, the
// block type, inline styles, lists and inserts. Every block is behind Insert, or "/" in the text.
import { useRef, useState } from "react";
import { toggleMark } from "prosemirror-commands";
import { redo, undo } from "prosemirror-history";
import type { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { Icon } from "../beepost/melaio/components/Icon";
import { insertBlock, makeTable } from "../beepost/melaio/lib/docs/editor/commands";
import { blockItem, blockKind, clearFormatting, inNode, markOn, openBlockPicker, todoOn } from "../beepost/melaio/lib/docs/editor/format";
import { editorSchema as s } from "../beepost/melaio/lib/docs/editor/schema";
import { keyGlyph } from "../beepost/melaio/lib/hotkeys";

const TEXT_STYLES = [["text", "Normal text"], ["h1", "Heading 1"], ["h2", "Heading 2"], ["h3", "Heading 3"]] as const;

function Tool({ title, icon, on, run }: { title: string; icon: string; on?: boolean; run(): void }) {
  // The press keeps the text's selection.
  return (
    <button type="button" className={on ? "on" : undefined} title={title} aria-label={title} aria-pressed={on} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      <Icon name={icon} size={15} />
    </button>
  );
}

export function EditorToolbar({ view, state, onFiles }: { view: EditorView; state: EditorState; onFiles(files: File[]): void }) {
  const file = useRef<HTMLInputElement>(null);
  /** The address being typed for the selected text; undefined when its box is closed. */
  const [href, setHref] = useState<string>();
  const run = (work: () => void) => () => {
    work();
    view.focus();
  };
  const mark = (name: "strong" | "em" | "strike" | "code") => run(() => toggleMark(s.marks[name]!)(view.state, view.dispatch));
  const block = (id: string) => run(() => blockItem(id)?.run(view));
  const kind = blockKind(state);

  function openLink() {
    const { from, to } = state.selection;
    let now = "";
    state.doc.nodesBetween(from, to, (n) => {
      const link = s.marks.link!.isInSet(n.marks);
      if (link) now = link.attrs.href as string;
    });
    setHref(now);
  }

  /** Links the selected text, or inserts the address when nothing is selected; an empty address removes the link. */
  function applyLink() {
    const url = href?.trim() ?? "";
    const { from, to, empty } = view.state.selection;
    const tr = view.state.tr;
    if (empty && url) tr.insertText(url, from).addMark(from, from + url.length, s.marks.link!.create({ href: url }));
    else if (!empty) {
      tr.removeMark(from, to, s.marks.link!);
      if (url) tr.addMark(from, to, s.marks.link!.create({ href: url }));
    }
    view.dispatch(tr);
    setHref(undefined);
    view.focus();
  }

  return (
    <div className="write-tools" role="toolbar" aria-label="Formatting">
      <Tool title={`Undo (${keyGlyph("mod+z")})`} icon="discard" run={run(() => undo(view.state, view.dispatch))} />
      <Tool title={`Redo (${keyGlyph("mod+shift+z")})`} icon="redo" run={run(() => redo(view.state, view.dispatch))} />
      <i />
      <select aria-label="Block type" value={TEXT_STYLES.some(([id]) => id === kind) ? kind : "text"} onChange={(e) => block(e.target.value)()}>
        {TEXT_STYLES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <i />
      <Tool title={`Bold (${keyGlyph("mod+b")})`} icon="bold" on={markOn(state, "strong")} run={mark("strong")} />
      <Tool title={`Italic (${keyGlyph("mod+i")})`} icon="italic" on={markOn(state, "em")} run={mark("em")} />
      <Tool title="Strikethrough" icon="strike" on={markOn(state, "strike")} run={mark("strike")} />
      <Tool title={`Inline code (${keyGlyph("mod+`")})`} icon="code" on={markOn(state, "code")} run={mark("code")} />
      <span className="write-link">
        <Tool title="Link" icon="link" on={markOn(state, "link")} run={openLink} />
        {href !== undefined && (
          <input
            autoFocus
            aria-label="Link address"
            placeholder="https://…, page.md or api:GET /path, then Enter"
            value={href}
            onChange={(e) => setHref(e.target.value)}
            onBlur={() => setHref(undefined)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyLink();
              else if (e.key === "Escape") run(() => setHref(undefined))();
            }}
          />
        )}
      </span>
      <Tool title="Clear formatting" icon="eraser" run={run(() => clearFormatting(view))} />
      <i />
      <Tool title="Bulleted list" icon="list" on={inNode(state, "bullet_list") && !todoOn(state)} run={block("bullet")} />
      <Tool title="Numbered list" icon="listNumber" on={inNode(state, "ordered_list")} run={block("number")} />
      <Tool title="To-do list" icon="listTodo" on={todoOn(state)} run={block("todo")} />
      <Tool title="Quote" icon="quote" on={inNode(state, "blockquote")} run={block("quote")} />
      <i />
      <Tool title="Code block" icon="terminal" on={inNode(state, "code_block")} run={block("code")} />
      <Tool title="Table" icon="grid" on={inNode(state, "table")} run={run(() => insertBlock(view, makeTable()))} />
      <Tool title="Image or PDF" icon="image" run={() => file.current?.click()} />
      <button type="button" className="write-insert" onMouseDown={(e) => e.preventDefault()} onClick={(e) => openBlockPicker(view, e.currentTarget, "mermaid")}>
        <Icon name="plus" size={13} />Insert
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*,application/pdf"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </div>
  );
}
