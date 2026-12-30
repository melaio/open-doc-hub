// Ways to look at what a flow's Visualize step got. A registry: a new viewer
// (a chart, HTML, an image…) is one entry here — the step's settings and the
// dialog list them all. The response viewer's previews (HTML, PDF, images) live here too.
import { useEffect, useState, type ReactNode } from "react";
import { bodyBytes, previewDoc } from "../../lib/beequest/jsonview";
import { JsonView } from "./parts";

export interface Viewer { id: string; label: string; hint: string; render(v: unknown): ReactNode }

/** CSV text as rows of cells (the separator — , ; or tab — read off the first line; quotes and "" in them understood). */
export function parseCsv(text: string): string[][] {
  const first = text.split("\n", 1)[0];
  const sep = [",", ";", "\t"].reduce((a, s) => (first.split(s).length > first.split(a).length ? s : a), ",");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ""));
}

const looksCsv = (v: unknown): v is string => typeof v === "string" && /^[^\n]*[,;\t][^\n]*\r?\n/.test(v.trim());
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const objRows = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(isObj);

function tableOf(v: unknown): { cols: string[]; rows: unknown[][] } | undefined {
  if (looksCsv(v)) { const [head, ...rest] = parseCsv(v); return head ? { cols: head, rows: rest } : undefined; }
  if (!Array.isArray(v) || !v.length) return undefined;
  const cols: string[] = [];
  for (const r of v.slice(0, 500)) if (isObj(r)) for (const k of Object.keys(r)) if (!cols.includes(k) && cols.length < 40) cols.push(k);
  if (!cols.length) return { cols: ["value"], rows: v.map((x) => [x]) };
  return { cols, rows: v.map((r) => cols.map((c) => (isObj(r) ? r[c] : undefined))) };
}
const cellText = (x: unknown) => (x == null ? "" : typeof x === "object" ? JSON.stringify(x) : String(x));
const MAX_ROWS = 500;

function Table({ v }: { v: unknown }) {
  const t = tableOf(v);
  if (!t) return <div className="hint">Not a list or CSV text — try JSON or Text.</div>;
  return (
    <div className="bq-table-wrap">
      <table className="bq-table">
        <thead><tr><th>#</th>{t.cols.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>{t.rows.slice(0, MAX_ROWS).map((r, i) => <tr key={i}><td className="faint">{i + 1}</td>{r.map((x, j) => <td key={j} title={cellText(x)}>{cellText(x)}</td>)}</tr>)}</tbody>
      </table>
      {t.rows.length > MAX_ROWS && <div className="hint">The first {MAX_ROWS} of {t.rows.length} rows.</div>}
    </div>
  );
}

/** HTML in a sandboxed iframe: its scripts never run (no allow-scripts, and a policy with no script-src), and nothing
 *  loads from the web unless `external` (then relative URLs resolve against `base`, the response's URL). */
export function HtmlPreview({ html, base, external }: { html: string; base?: string; external?: boolean }) {
  return <iframe className="bq-preview-frame" sandbox="" referrerPolicy="no-referrer" title="HTML preview" srcDoc={previewDoc(html, { external, base })} />;
}

/** A PDF or an image, from a body that came base64 or as text (an SVG, a PDF read as text). */
export function FilePreview({ body, base64, type, kind }: { body: string; base64?: boolean; type: string; kind: "pdf" | "image" }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([bodyBytes(body, base64)], { type }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [body, base64, type]);
  if (!url) return null;
  return kind === "pdf"
    ? <iframe className="bq-preview-frame" src={url} title="PDF preview" />
    : <div className="bq-preview-img"><img className="bq-img" src={url} alt="" /></div>;
}

export const VIEWERS: Viewer[] = [
  { id: "json", label: "JSON", hint: "a tree with colours", render: (v) => <JsonView text={JSON.stringify(v, null, 2) ?? ""} /> },
  { id: "table", label: "Table", hint: "a list of objects, or CSV text", render: (v) => <Table v={v} /> },
  { id: "text", label: "Text", hint: "as it is", render: (v) => <pre className="bq-pre mono">{typeof v === "string" ? v : JSON.stringify(v, null, 2)}</pre> },
  { id: "html", label: "HTML", hint: "a page, previewed (no scripts)", render: (v) => (typeof v === "string" ? <div className="bq-preview bq-preview-step"><HtmlPreview html={v} /></div> : <div className="hint">Not HTML text — try JSON or Text.</div>) },
];

/** The viewer picked, else the one that suits what came in: a table for rows or CSV, JSON for objects, text for the rest. */
export function viewerFor(id: string | undefined, v: unknown): Viewer {
  const auto = objRows(v) || looksCsv(v) ? "table" : v !== null && typeof v === "object" ? "json" : "text";
  return VIEWERS.find((x) => x.id === id) ?? VIEWERS.find((x) => x.id === auto)!;
}
