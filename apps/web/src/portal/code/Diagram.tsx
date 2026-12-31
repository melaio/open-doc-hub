// A guide's ```mermaid fence drawn as a diagram, straight on the page: no box, header or source around it.
// mermaid is loaded only when a page has one, with securityLevel "strict" (labels are escaped, no click
// handlers or scripts), the one place a guide's output is inserted as markup; when it can't draw, the source shows.
import { useEffect, useId, useState } from "react";
import { CodeBlock } from "./CodeBlock";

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

/** A diagram's SVG, for the editor of SCR-MANAGE-CONTENT; `id` is one no element has. */
export const diagramSvg = async (id: string, source: string): Promise<string> => (await (await mermaid()).render(id, source)).svg;

export function Diagram({ source }: { source: string }) {
  const id = `mmd-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [svg, setSvg] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setSvg(undefined);
    setFailed(false);
    mermaid()
      .then((m) => m.render(id, source))
      .then((r) => { if (live) setSvg(r.svg); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [id, source]);

  if (failed) {
    return (
      <>
        <p className="cb-note">This diagram could not be drawn; its source is below.</p>
        <CodeBlock code={source} lang="mermaid" />
      </>
    );
  }
  return svg ? (
    <div className="cb-diagram" role="group" aria-label="Diagram" dangerouslySetInnerHTML={{ __html: svg }} />
  ) : (
    <div className="cb-diagram" role="group" aria-label="Diagram"><p className="cb-note">Drawing…</p></div>
  );
}
