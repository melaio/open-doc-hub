// The hub has no "Edit with AI": what the copied keymap.ts and bubble.ts import of Melaio's aiedit.ts, doing nothing.
import { Plugin, type EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

export type AskEdit = (request: string, part: string, onText: (text: string) => void, signal: AbortSignal) => Promise<string>;
export const aiEditOf = (_state: EditorState): null => null;
export const openAIEdit = (_view: EditorView): void => undefined;
export const undoAIEdit = (_view: EditorView): boolean => false;
export const aiEditPlugin = (_ask: AskEdit): Plugin => new Plugin({});
