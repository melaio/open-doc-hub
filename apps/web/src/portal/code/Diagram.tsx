// A guide's ```mermaid fence drawn as a diagram, in the same box as the code: Diagram / Code switch and copy in the
// header. mermaid is loaded only when a page has one, with securityLevel "strict" (labels are escaped, no click
// handlers or scripts), the one place a guide's output is inserted as markup; when it can't draw, the source shows.
import { useEffect, useId, useState } from "react";
import { CodeBody, CopyButton, DiagramGlyph } from "./CodeBlock";

type Mermaid = (typeof import("mermaid"))["default"];

const FONT = "Inter, -apple-system, system-ui, sans-serif";
// mermaid 12 draws these with the "neo" look by default, which adds drop shadows to nodes, actors and notes.
const CLASSIC = { look: "classic" } as const;
let ready: Promise<Mermaid> | undefined;

function mermaid(): Promise<Mermaid> {
  ready ??= import("mermaid").then(({ default: m }) => {
    m.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: "base",
      look: "classic",
      flowchart: CLASSIC,
      sequence: CLASSIC,
      class: CLASSIC,
      state: CLASSIC,
      er: CLASSIC,
      requirement: CLASSIC,
      fontFamily: FONT,
      themeVariables: {
        dropShadow: "none",
        fontFamily: FONT,
        fontSize: "14px",
        primaryColor: "#f4f6fa",
        primaryBorderColor: "#cfd1d5",
        primaryTextColor: "#181a1e",
        secondaryColor: "#eef1f5",
        tertiaryColor: "#ffffff",
        lineColor: "#a0a1a6",
        textColor: "#404146",
        noteBkgColor: "#fff8c5",
        noteBorderColor: "#e0e1e6",
      },
    });
    return m;
  });
  return ready;
}

export function Diagram({ source }: { source: string }) {
  const id = `mmd-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [svg, setSvg] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<"diagram" | "code">("diagram");

  useEffect(() => {
    let live = true;
    setSvg(undefined);
    setFailed(false);
    mermaid()
      .then((m) => m.render(id, source))
      .then((r) => { if (live) setSvg(r.svg); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [id, source]);

  const code = view === "code" || failed;
  return (
    <div className="cb diagram" role="group" aria-label="Diagram">
      <div className="cb-head">
        <span className="cb-title"><DiagramGlyph />Diagram</span>
        <div className="cb-tools">
          {!failed && (
            <div className="cb-switch" role="group" aria-label="View">
              <button type="button" className={view === "diagram" ? "on" : undefined} aria-pressed={view === "diagram"} onClick={() => setView("diagram")}>Diagram</button>
              <button type="button" className={view === "code" ? "on" : undefined} aria-pressed={view === "code"} onClick={() => setView("code")}>Code</button>
            </div>
          )}
          <CopyButton text={source} what="the diagram source" />
        </div>
      </div>
      {code ? (
        <>
          {failed && <p className="cb-note">This diagram could not be drawn; its source is below.</p>}
          <CodeBody code={source} />
        </>
      ) : svg ? (
        <div className="cb-body cb-diagram" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="cb-body cb-diagram"><p className="cb-note">Drawing…</p></div>
      )}
    </div>
  );
}
