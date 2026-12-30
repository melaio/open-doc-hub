// The docs portal's code box, drawn after Algolia's docs: a grey frame with a header (the language, or tabs, and a copy
// button) over a white body holding the code in GitHub Light colours. Guides' fences, the endpoint's code samples and
// response examples and the schema examples all use it.
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { CheckIcon, CopyIcon } from "../../Icon";
import { languageOf, loadedParser, parserFor, tokenize } from "./highlight";

const glyph = (body: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{body}</svg>
);
export const TerminalGlyph = () => glyph(<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="m7 11 2-2-2-2" /><path d="M11 13h4" /></>);
export const CodeGlyph = () => glyph(<><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></>);
export const DiagramGlyph = () => glyph(<><rect x="3" y="3" width="7" height="5" rx="1" /><rect x="14" y="16" width="7" height="5" rx="1" /><path d="M6.5 8v4.5a2 2 0 0 0 2 2H14" /><path d="m12 12.5 2 2-2 2" /></>);

export function CopyButton({ text, what }: { text: string; what: string }) {
  const [state, setState] = useState<"ok" | "failed">();
  useEffect(() => setState(undefined), [text]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("ok");
    } catch {
      setState("failed");
    }
  }

  const label = state === "ok" ? "Copied" : state === "failed" ? "Copy failed: select the text" : `Copy ${what}`;
  return (
    <button type="button" className={`copy-btn${state === "ok" ? " done" : ""}`} aria-label={label} title={label} onClick={() => void copy()}>
      {state === "ok" ? <CheckIcon className="" /> : <CopyIcon className="" />}
    </button>
  );
}

/** The white body of a box: the code, coloured once its language's parser is loaded (plain until then). */
export function CodeBody({ code, lang }: { code: string; lang?: string }) {
  const desc = useMemo(() => languageOf(lang), [lang]);
  const [parser, setParser] = useState(() => (desc ? loadedParser(desc) : undefined));
  useEffect(() => {
    if (!desc) {
      setParser(undefined);
      return;
    }
    let live = true;
    void parserFor(desc).then((p) => { if (live) setParser(p ?? undefined); });
    return () => { live = false; };
  }, [desc]);
  const lines = useMemo(() => (parser ? tokenize(code, parser) : undefined), [code, parser]);

  return (
    <div className="cb-body">
      <pre><code data-lang={desc?.name}>
        {lines
          ? lines.map((line, i) => (
            <Fragment key={i}>
              {i > 0 && "\n"}
              {line.map((tk, j) => (tk.cls ? <span key={j} className={tk.cls}>{tk.text}</span> : <Fragment key={j}>{tk.text}</Fragment>))}
            </Fragment>
          ))
          : code}
      </code></pre>
    </div>
  );
}

/** A whole box: the language in the header (Terminal for shell), the copy button, the coloured code. */
export function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const desc = languageOf(lang);
  const title = desc ? (desc.name === "Shell" ? "Terminal" : desc.name) : lang;
  return (
    <div className="cb" role="group" aria-label={title ? `${title} code` : "Code"}>
      <div className="cb-head">
        {title && <span className="cb-title">{desc?.name === "Shell" ? <TerminalGlyph /> : <CodeGlyph />}{title}</span>}
        <div className="cb-tools"><CopyButton text={code} what="code" /></div>
      </div>
      <CodeBody code={code} lang={lang} />
    </div>
  );
}
