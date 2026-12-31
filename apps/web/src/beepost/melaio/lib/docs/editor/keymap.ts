// Copied from Melaio by scripts/port-docs-editor.mjs: do not edit by hand.
/**
 * Keys and input rules.
 *
 * The input rules are what make this feel like Markdown rather than like a word
 * processor: typing `## ` makes a heading, `- ` starts a list, `> ` a quote.
 * The muscle memory of anyone who writes Markdown keeps working, and the
 * document is rich text the moment the space bar is pressed.
 */

import { baseKeymap, chainCommands, newlineInCode, setBlockType, toggleMark } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
// Without it the gap cursor is an in-flow block: arrowing past a table, code block or divider shifts the page.
import 'prosemirror-gapcursor/style/gapcursor.css';
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { MarkType } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { Plugin, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { addRowAfter, columnResizing, goToNextCell, isInTable, selectedRect, tableEditing } from 'prosemirror-tables';
import { aiEditPlugin, undoAIEdit, type AskEdit } from './aiedit';
import { bubblePlugin } from './bubble';
import type { DiagramMode } from './commands';
import { foldPlugin } from './fold';
import { handlePlugin } from './handle';
import { markdownPastePlugin } from './paste';
import { editorSchema as s } from './schema';
import { slashPlugin, type MentionSource } from './slash';
import { tableGripsPlugin } from './tablegrips';
import { codeCaretPlugin, codeLinkPlugin } from './views';
import { codeHighlightPlugin } from './highlight';

/** Tab in the last cell: a new row, and the cursor in its first cell. */
const addRowAtEnd: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  if (rect.bottom !== rect.map.height || rect.right !== rect.map.width) return false;
  if (!dispatch) return true;
  let added: Transaction | null = null;
  addRowAfter(state, (tr) => { added = tr; });
  if (!added) return false;
  const tr = added as Transaction;
  const r = selectedRect(state.apply(tr));
  const first = r.tableStart + r.map.map[(r.map.height - 1) * r.map.width];
  dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(first + 1))).scrollIntoView());
  return true;
};

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? 'Meta' : 'Ctrl';

/** `> ` at the start of a block. */
const blockQuoteRule = wrappingInputRule(/^\s*>\s$/, s.nodes.blockquote);

/** `1. ` — the number the author typed becomes the list's start. */
const orderedListRule = wrappingInputRule(
  /^(\d+)\.\s$/,
  s.nodes.ordered_list,
  (match) => ({ order: +match[1] }),
  (match, node) => node.childCount + (node.attrs.order as number) === +match[1],
);

/** `- `, `* ` or `+ ` — and the marker is remembered, so the file keeps it. */
const bulletListRule = wrappingInputRule(/^\s*([-+*])\s$/, s.nodes.bullet_list, (match) => ({
  bullet: match[1],
}));

/** ` ``` ` opens a code block — which becomes a frozen source block on save. */
const codeBlockRule = textblockTypeInputRule(/^```$/, s.nodes.code_block);

/** `# ` through `###### `. */
const headingRule = textblockTypeInputRule(
  new RegExp('^(#{1,6})\\s$'),
  s.nodes.heading,
  (match) => ({ level: match[1].length }),
);

/**
 * Inline marks as Markdown writes them: `**bold**`, `*em*`, `` `code` ``…
 * `re` ends on the closing delimiter (the character just typed); its group 1 is
 * the delimited text, both delimiters included, `size` characters each. The rule
 * drops the delimiters, marks the text between and leaves the cursor outside the
 * mark, so the next word is plain again. Never in a code block or inside code.
 */
function markRule(re: RegExp, mark: MarkType, size: number): InputRule {
  return new InputRule(
    re,
    (state, match, start, end) => {
      // The typed character is not in the document yet: the closing delimiter
      // there is `size - 1` characters long.
      const open = start + match[0].length - match[1].length;
      const close = end - (size - 1);
      if (close <= open + size) return null;
      if (!state.doc.resolve(open).parent.type.allowsMarkType(mark)) return null;
      // Only plain text between the delimiters: no hard break, image or mention.
      let plain = true;
      state.doc.nodesBetween(open, end, (node) => {
        if (node.isInline && !node.isText) plain = false;
      });
      if (!plain) return null;
      const tr = state.tr;
      if (close < end) tr.delete(close, end);
      tr.addMark(open + size, close, mark.create()).delete(open, open + size);
      return tr.removeStoredMark(mark);
    },
    { inCodeMark: false },
  );
}

/** `` `text` ``: inline code; not for a double backtick. */
const inlineCodeRule = markRule(/(?:^|[^`])(`([^`\s][^`]*)`)$/, s.marks.code, 1);

/** `**text**`: bold. */
const boldRule = markRule(/(?:^|[^*])(\*\*([^*\s](?:[^*]*[^*\s])?)\*\*)$/, s.marks.strong, 2);

/** `*text*`: italic. */
const emStarRule = markRule(/(?:^|[^*])(\*([^*\s](?:[^*]*[^*\s])?)\*)$/, s.marks.em, 1);

/** `_text_`: italic, but not inside a word such as `snake_case_`. */
const emUnderscoreRule = markRule(/(?:^|[^\w_])(_([^_\s](?:[^_]*[^_\s])?)_)$/, s.marks.em, 1);

/** `~~text~~`: strikethrough. */
const strikeRule = markRule(/(?:^|[^~])(~~([^~\s](?:[^~]*[^~\s])?)~~)$/, s.marks.strike, 2);

/** `[text](url)`: a link; `![alt](src)` (an image) is left alone. */
const linkRule = new InputRule(
  /(?:^|[^!])(\[([^\]\n]+)\]\(((?:api:[A-Za-z]+ +)?[^()\s]+)\))$/,
  (state, match, start, end) => {
    const link = s.marks.link;
    const open = start + match[0].length - match[1].length;
    const $open = state.doc.resolve(open);
    if (!$open.parent.type.allowsMarkType(link)) return null;
    const marks = link.create({ href: match[3] }).addToSet($open.marks());
    return state.tr.replaceWith(open, end, s.text(match[2], marks)).removeStoredMark(link);
  },
  { inCodeMark: false },
);

/** `[ ] ` or `[x] ` at the start of a bullet item (so `- [ ] `): a checklist item. */
const taskRule = new InputRule(/^\[([ xX]?)\]\s$/, (state, match, start, end) => {
  const $start = state.doc.resolve(start);
  if ($start.depth < 2) return null;
  const item = $start.node(-1);
  if (item.type !== s.nodes.list_item || $start.index(-1) !== 0 || item.attrs.checked !== null) return null;
  if ($start.node(-2).type !== s.nodes.bullet_list) return null;
  return state.tr
    .delete(start, end)
    .setNodeMarkup($start.before(-1), undefined, { ...item.attrs, checked: match[1].toLowerCase() === 'x' });
});

/** `---` on its own line: a divider. */
const dividerRule = new InputRule(/^(?:---|\*\*\*|___)$/, (state, _match, start) => {
  const $start = state.doc.resolve(start);
  if (!$start.parent.isTextblock || $start.parent.type === s.nodes.code_block) return null;
  return state.tr.replaceRangeWith($start.before(), $start.after(), s.nodes.horizontal_rule.create());
});

/**
 * Enter and Shift+Enter add a line inside a code block (⌘Enter leaves it).
 * Taken on the DOM keydown, before ProseMirror's own handler: right after an
 * input method ends a composition (Vietnamese Telex, …), WebKit's ProseMirror
 * ignores that Enter and leaves it to the browser, whose new line in the
 * block's <pre> falls outside what the editor reads — so no line was added.
 */
function codeNewlinePlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        keydown(view, e) {
          if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return false;
          // Only the editor's own keystrokes, not an input inside it.
          if (e.target !== view.dom) return false;
          // Put the text the input method just committed into the state first.
          (view as unknown as { domObserver?: { forceFlush?(): void } }).domObserver?.forceFlush?.();
          if (!newlineInCode(view.state, view.dispatch)) return false;
          e.preventDefault();
          return true;
        },
      },
    },
  });
}

export interface EditorExtras {
  /** What "@" can link: files of the project and its documents. */
  mentions?: MentionSource;
  /** Which diagrams "/" offers: 'd2' in pages (P2), 'mermaid' (the default) in repo files and notes. */
  diagrams?: DiagramMode;
  /** "Edit with AI" on selected text, and who answers it: repo files in Docs only. */
  aiEdit?: AskEdit;
  /** The document whose sections fold under their headings, sharing the reader's folds: repo files in Docs only. */
  folds?: string;
}

export function editorPlugins(onSave: () => void, onDone: () => void, extras: EditorExtras = {}): Plugin[] {
  const toggleHeading = (level: number): Command =>
    setBlockType(s.nodes.heading, { level });

  const keys: Record<string, Command> = {
    ...baseKeymap,
    // While an AI result is offered, undo is its Undo button.
    'Mod-z': (state, dispatch, view) =>
      (!!view && undoAIEdit(view)) || undoInputRule(state, dispatch) || undo(state, dispatch),
    'Shift-Mod-z': redo,
    'Mod-y': redo,
    'Mod-b': toggleMark(s.marks.strong),
    'Mod-i': toggleMark(s.marks.em),
    // Inline code sits on the backtick, so ⌘E can keep its application-wide
    // meaning of leaving the editor.
    'Mod-`': toggleMark(s.marks.code),
    'Mod-e': () => {
      onDone();
      return true;
    },
    // Saving is the application's business, not the editor's, but the editor
    // owns the keyboard while it has focus.
    'Mod-s': () => {
      onSave();
      return true;
    },
    Enter: chainCommands(splitListItem(s.nodes.list_item), baseKeymap.Enter),
    // In a table Tab moves between cells (and adds a row at the end), as in Notion.
    Tab: chainCommands(goToNextCell(1), addRowAtEnd, sinkListItem(s.nodes.list_item)),
    'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(s.nodes.list_item)),
    'Mod-Shift-8': wrapInList(s.nodes.bullet_list),
    'Mod-Shift-9': wrapInList(s.nodes.ordered_list),
    'Shift-Mod-0': setBlockType(s.nodes.paragraph),
    // In a code block a new line too, as Enter; ⌘Enter (baseKeymap's exitCode) leaves it.
    'Shift-Enter': chainCommands(newlineInCode, (state, dispatch) => {
      if (dispatch) {
        dispatch(state.tr.replaceSelectionWith(s.nodes.hard_break.create()).scrollIntoView());
      }
      return true;
    }),
  };
  for (let level = 1; level <= 6; level += 1) {
    keys[`Shift-${mod}-${level}`] = toggleHeading(level);
  }

  return [
    // Before the keymap: the "/" and "@" menus take ↑↓ ↩ Esc while open.
    slashPlugin(extras.mentions, { diagrams: extras.diagrams }),
    ...(extras.aiEdit ? [aiEditPlugin(extras.aiEdit)] : []),
    codeNewlinePlugin(),
    history(),
    keymap(keys),
    // Before tableEditing: a press on a column's border resizes it instead of selecting cells.
    // Its table view comes from tableGripsPlugin.
    columnResizing({ handleWidth: 6, cellMinWidth: 48, defaultCellMinWidth: 48, View: null }),
    tableEditing(),
    tableGripsPlugin(),
    gapCursor(),
    dropCursor({ color: 'var(--brand)', width: 2 }),
    handlePlugin(extras.diagrams),
    ...(extras.folds !== undefined ? [foldPlugin(extras.folds)] : []),
    bubblePlugin(!!extras.aiEdit),
    codeLinkPlugin(),
    codeCaretPlugin(),
    codeHighlightPlugin(),
    markdownPastePlugin(extras.diagrams === 'd2'),
    // Deliberately no smart-quote rules. Curly quotes belong to the rendered
    // page, not to the file: a knowledge base full of them is one whose code
    // samples no longer paste. The reader already renders them prettily.
    inputRules({
      rules: [
        blockQuoteRule, orderedListRule, bulletListRule, codeBlockRule, headingRule, dividerRule,
        taskRule, inlineCodeRule, boldRule, emStarRule, emUnderscoreRule, strikeRule, linkRule,
      ],
    }),
  ];
}
