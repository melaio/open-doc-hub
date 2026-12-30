// ⌘/ everywhere: CodeMirror toggles line comments with the language's own
// marker (defaultKeymap binds Mod-/); languages that have none — JSON, plain
// text, .env… — get one here, after the language's own so it never wins over it.
import { EditorState, Prec, type Extension } from "@codemirror/state";

/** Comment markers for ⌘/ where the language gives none. The file's language pack says them (// for JSON, ; for .ini); callers pass # without one. block is [open, close]. */
export function commentFallback(line: string, block?: string[]): Extension {
  const commentTokens = block?.length === 2 ? { line, block: { open: block[0], close: block[1] } } : { line };
  return Prec.lowest(EditorState.languageData.of(() => [{ commentTokens }]));
}
