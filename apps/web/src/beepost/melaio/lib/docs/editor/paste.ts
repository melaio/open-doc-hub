// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Pasting Markdown source gives what it means, not its characters: without this
 * the editor keeps it as plain text, and saving escapes every `*` and `#`.
 */

import { Fragment, Slice, type Node as PMNode, type ResolvedPos } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { isInTable } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { fromSource } from './document';
import { editorSchema as s } from './schema';

/** HTML with formatting of its own (a web page, this editor) is pasted as such; a code editor's is only coloured text. */
const RICH = /<(h[1-6]|[uo]l|table|blockquote|strong|b|em|i|a|img)\b|data-pm-slice/i;

/** The text as document content for a paste at $at, or null when nothing in it is Markdown. */
function markdownSlice(text: string, diagrams: boolean, $at: ResolvedPos): Slice | null {
  const nodes: PMNode[] = [];
  fromSource(text.replace(/\r\n?/g, '\n'), { diagrams }).doc.forEach((n) => { if (n.type !== s.nodes.paragraph || n.content.size) nodes.push(n); });
  let formatted = false;
  for (const n of nodes) {
    if (n.type !== s.nodes.paragraph && n.type !== s.nodes.frozen) formatted = true;
    n.descendants((c) => { if (c.marks.length) formatted = true; });
  }
  if (!formatted) return null;

  const first = nodes[0];
  if (nodes.length === 1 && first.type === s.nodes.paragraph) {
    // Part of a sentence: it joins the text around it, with the spaces Markdown drops at its ends.
    const pad = (re: RegExp) => { const m = re.exec(text); return m ? Fragment.from(s.text(m[0])) : Fragment.empty; };
    return new Slice(Fragment.from(first.copy(pad(/^[ \t]+/).append(first.content).append(pad(/[ \t]+$/)))), 1, 1);
  }
  // A list pasted in an empty item carries on that list.
  if (nodes.length === 1 && first.firstChild?.type === s.nodes.list_item && $at.depth > 1 && $at.node(-1).type === s.nodes.list_item && !$at.parent.content.size) {
    return new Slice(Fragment.from(first), 3, 1);
  }
  const open = (n: PMNode) => (n.type === s.nodes.paragraph ? 1 : 0);
  return new Slice(Fragment.from(nodes), open(first), open(nodes[nodes.length - 1]));
}

/** diagrams: a ```d2 fence becomes a diagram block (pages). With Shift held (⇧⌘V) the text is pasted as it is. */
export function markdownPastePlugin(diagrams: boolean): Plugin {
  let shift = false;
  const track = (_v: EditorView, e: KeyboardEvent) => { shift = e.shiftKey; return false; };
  return new Plugin({
    props: {
      handleDOMEvents: { keydown: track, keyup: track },
      handlePaste(view, e) {
        const data = e.clipboardData;
        const text = data?.getData('text/plain') ?? '';
        if (!data || shift || !text.trim() || data.files.length) return false;
        if (view.state.selection.$from.parent.type.spec.code || RICH.test(data.getData('text/html'))) return false;
        const slice = markdownSlice(text, diagrams, view.state.selection.$from);
        if (!slice) return false;
        // A table cell holds one line of text, not blocks.
        if (isInTable(view.state) && !(slice.content.childCount === 1 && slice.content.firstChild?.type === s.nodes.paragraph)) return false;
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
        return true;
      },
    },
  });
}
