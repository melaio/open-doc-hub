// Syntax colours of the docs portal's code boxes, without a new dependency: the Lezer parsers CodeMirror already ships
// (@codemirror/language-data, each loaded on first use) and a tag highlighter whose classes portal.css colours with
// GitHub Light, the theme of Algolia's docs.
import { LanguageDescription, type LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightCode, tagHighlighter, tags as t } from "@lezer/highlight";

type Parser = LanguageSupport["language"]["parser"];

export interface Token { text: string; cls: string }

/** Fence names that language-data doesn't know by that name. */
const ALIAS: Record<string, string> = { curl: "shell", console: "shell", shellscript: "shell", terminal: "shell", golang: "go", py: "python", yml: "yaml", jsonc: "json" };

const highlighter = tagHighlighter([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.modifier, t.self, t.operator], class: "hl-k" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character, t.escape, t.docString], class: "hl-s" },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.constant(t.name), t.standard(t.name), t.propertyName, t.attributeName, t.labelName, t.url], class: "hl-c" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], class: "hl-f" },
  { tag: [t.typeName, t.className, t.namespace, t.definition(t.variableName), t.special(t.variableName)], class: "hl-v" },
  { tag: [t.comment, t.meta], class: "hl-m" },
  { tag: t.tagName, class: "hl-t" },
  { tag: [t.heading, t.strong], class: "hl-b" },
  { tag: t.emphasis, class: "hl-i" },
  { tag: t.inserted, class: "hl-ins" },
  { tag: t.deleted, class: "hl-del" },
  { tag: t.invalid, class: "hl-x" },
]);

/** The language a fence names (```bash, ```ts…), or null when none is known. */
export function languageOf(lang?: string): LanguageDescription | null {
  if (!lang) return null;
  const key = lang.toLowerCase();
  return LanguageDescription.matchLanguageName(languages, ALIAS[key] ?? key, false);
}

const loading = new Map<string, Promise<Parser | null>>();
const loaded = new Map<string, Parser>();

/** The parser of a language when it is already loaded, so a box shows its colours at once. */
export const loadedParser = (desc: LanguageDescription): Parser | undefined => loaded.get(desc.name);

/** Loads a language's parser once; null when it can't be loaded (the box then stays plain). */
export function parserFor(desc: LanguageDescription): Promise<Parser | null> {
  let p = loading.get(desc.name);
  if (!p) {
    p = desc.load().then(
      (support) => {
        loaded.set(desc.name, support.language.parser);
        return support.language.parser;
      },
      () => null,
    );
    loading.set(desc.name, p);
  }
  return p;
}

/** The code as lines of tokens, each with the classes of its colour ("" for plain text). */
export function tokenize(code: string, parser: Parser): Token[][] | undefined {
  try {
    const lines: Token[][] = [[]];
    highlightCode(code, parser.parse(code), highlighter, (text, cls) => lines[lines.length - 1]!.push({ text, cls }), () => lines.push([]));
    return lines;
  } catch {
    return undefined;
  }
}
