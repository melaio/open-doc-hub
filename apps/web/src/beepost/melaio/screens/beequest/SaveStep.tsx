// Beequest › a Save step's settings: the format, the file, when it's written — and its schema, edited as text: what one
// line (CSV, Excel) or one item (JSON) holds, {{variables}} filled in — {{profile}} the profile the run (its data row) ran
// as, {{data}} all that came in, {{item}} each item of a list (a line each), the row's columns, the environment's… What
// reached it last time is offered to add. Its file is written once, when the whole run ends.
import { useEffect, useState } from "react";
import { Icon } from "../../components/Icon";
import { Seg } from "../../components/ui";
import { api } from "../../lib/ipc";
import { fmtSize } from "../../lib/util";
import { envOf, flowOf, type FlowData, type FlowNode } from "../../lib/beequest/model";
import { toCsv } from "../../lib/beequest/data";
import type { StepRun } from "../../lib/beequest/run";
import { leaves } from "../../lib/beequest/complete";
import { SAVE_EXT, addToSchema, asTable, colsSchema, convertSchema, defaultSchema, fromSchema, ownSchema, schemaCheck, schemaCols, schemaOf, type SaveFormat, type SchemaCol } from "../../lib/beequest/save";
import { useApp } from "../../store/app";
import { SECRETISH, envValuesNow, useBee } from "../../store/beequest";
import { useFiles } from "../../store/files";
import { Tip, copy } from "./parts";

const EXT = /\.(csv|json|xlsx|xls)$/i;
/** Opens a saved file in Files (the plain editor) — not Excel's, a binary file it doesn't show. */
const openFile = (path: string) => void useFiles.getState().open(path);
const openTip = (path: string) => (/\.xlsx?$/i.test(path) ? "Excel files don't open in Files — it shows text files" : `Open ${path.split("/").pop()} in Files`);
/** The records a schema made, as the file would hold them: CSV text (Excel too), JSON — 4000 characters at most. */
function sampleText(fmt: SaveFormat, recs: unknown[]): string {
  let t: string;
  if (fmt === "json") t = JSON.stringify(recs.length === 1 ? recs[0] : recs, null, 2) ?? "";
  else { const tb = asTable(recs); t = toCsv(tb.columns, tb.rows.map((r) => tb.columns.map((c) => r[c] ?? ""))); }
  return t.length > 4000 ? t.slice(0, 4000) + "\n…" : t;
}
const SCHEMA_TIP = "What one line holds (JSON: one item of the list) — {{variables}} filled in:\n{{profile}} the profile the run (its data row) ran as · {{data}} all that came in · {{data.a.b}} a part of it\n{{item}}, {{item.id}}: a line per item of the list that came in\nThe data row's columns, the environment's variables, {{steps.<name>.body…}}, {{$iteration}} work too.\nCSV, Excel: the first line names the columns, the second fills them. JSON: outside quotes a value goes in as JSON, inside as text.";

/** What reached the step last time: what its own run got, else what the steps into it handed on. */
function lastInput(n: FlowNode, flow: FlowData, runs?: Record<string, StepRun>): unknown {
  const own = runs?.[n.id];
  if (own?.state === "ok") return own.output;
  return flow.edges.filter((e) => e.to === n.id).map((e) => runs?.[e.from]).filter((r) => r?.state === "ok").at(-1)?.output;
}

/** A value's fields as {{root.a.b}} — plain names only, what {{…}} reaches; 30 at most. */
function fieldsOf(v: unknown, root: string): { name: string; expr: string }[] {
  if (!v || typeof v !== "object") return [];
  return leaves(v, [], [], 30).filter((l) => l.path.length && l.path.every((p) => /^[A-Za-z_$][\w$]*$/.test(p))).map((l) => ({ name: lastPart(l.path), expr: `${root}.${l.path.join(".")}` }));
}
const lastPart = (p: string[]) => [...p].reverse().find((s) => !/^\d+$/.test(s)) ?? "value";

export function SaveSettings({ n, flow, runs, onChange }: { n: FlowNode; flow: FlowData; runs?: Record<string, StepRun>; onChange(p: Partial<FlowNode>): void }) {
  const fmt: SaveFormat = n.fileFormat ?? "csv";
  const wrote = useBee((b) => b.saveWrites[n.id]);
  const input = lastInput(n, flow, runs);
  // Offered to add to the schema: the data row's columns (the last run with data's first row), what came in, the environment in use.
  const flowId = useBee((b) => b.items.find((i) => i.kind === "flow" && flowOf(i).nodes.some((x) => x.id === n.id))?.id);
  const row = useBee((b) => (flowId ? b.dataRuns[flowId]?.data?.rows[0] : undefined));
  useBee((b) => b.items); // the environment edited: its names again
  const env = envValuesNow();
  const schema = schemaOf(n);
  const problem = schemaCheck(fmt, schema);
  // The sample: the schema filled in as the run fills it — the profile it ran as (the last run with data's first row's,
  // else the flow's, else the one in use), all the last run's output as {{data}}, the row's columns over the environment's.
  const prof = useBee((b) => {
    const r = flowId ? b.dataRuns[flowId]?.rows[0]?.profile : undefined;
    if (r) return r;
    const e = b.items.find((i) => i.id === b.envId && i.kind === "env");
    const pid = flow.profile || (b.envId ? b.profileOf[b.envId] : undefined);
    return e && pid ? envOf(e).profiles?.find((p) => p.id === pid)?.name : undefined;
  });
  const [sample, setSample] = useState<{ text?: string; recs?: unknown[]; err?: string }>();
  const envKey = JSON.stringify(env);
  useEffect(() => {
    if (input === undefined) { setSample(undefined); return; }
    let on = true;
    const t = setTimeout(() => {
      fromSchema({ schema: n.schema, schemaJson: n.schemaJson, fileFormat: fmt }, { vars: { $iteration: 1 }, env: { ...env, ...(row ?? {}) }, steps: {} }, { profile: prof ?? "", data: input, input, _status: "ok", _error: "", _step: "" })
        .then((recs) => { if (on) setSample({ text: sampleText(fmt, recs), recs }); }, (e: unknown) => { if (on) setSample({ err: e instanceof Error ? e.message : String(e) }); });
    }, 200);
    return () => { on = false; clearTimeout(t); };
  }, [n.schema, n.schemaJson, fmt, input, row, prof, envKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Each kind of format keeps its own schema (CSV and Excel: schema; JSON: schemaJson); the default stays unset.
  const field = fmt === "json" ? "schemaJson" : "schema";
  const setSchema = (s: string) => onChange({ [field]: s.trim() && s !== defaultSchema(fmt) ? s : undefined });
  const add = (name: string, expr: string) => setSchema(addToSchema(fmt, schema, name, expr));
  // CSV, Excel: the schema as columns — a name over what fills it (and the last run's value under it); add, move, remove.
  const cols = fmt === "json" ? [] : schemaCols(schema);
  const setCols = (c: SchemaCol[]) => setSchema(colsSchema(c));
  const editCol = (i: number, p: Partial<SchemaCol>) => setCols(cols.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const moveCol = (i: number, d: number) => { const c = [...cols]; [c[i], c[i + d]] = [c[i + d], c[i]]; setCols(c); };
  const first = sample?.recs?.[0] as Record<string, unknown> | undefined;
  const used = new Set([...schema.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map((m) => m[1]));
  const list = Array.isArray(input) ? (input as unknown[]) : undefined;
  const sources: { label: string; items: { name: string; expr: string }[] }[] = [
    // What every run has: the profile it ran as, all that came in, its number.
    { label: "Common", items: [{ name: "profile", expr: "profile" }, { name: "data", expr: "data" }, { name: "iteration", expr: "$iteration" }] },
    { label: "Why it stopped", items: n.always ? ["_status", "_error", "_step"].map((k) => ({ name: k, expr: k })) : [] },
    { label: "Data row", items: Object.keys(row ?? {}).map((k) => ({ name: k, expr: k })) },
    { label: list ? "Each item — a line each" : "What came in", items: list ? [{ name: "item", expr: "item" }, ...fieldsOf(list[0], "item")] : fieldsOf(input, "data") },
    { label: "Environment", items: Object.keys(env).filter((k) => !SECRETISH.test(k) && !(row && Object.hasOwn(row, k))).map((k) => ({ name: k, expr: k })) },
  ].filter((g) => g.items.length);
  const choose = async () => {
    try {
      const base = (n.file?.split("/").pop() ?? "").replace(EXT, "") || n.name || "data";
      const p = await api.saveTextFileAs(base + SAVE_EXT[fmt], "");
      if (p) onChange({ file: p });
    } catch (e) { useApp.getState().fail(e); }
  };
  // Another format: the file's extension follows; each kind keeps its own schema — one it has none of yet starts as
  // the one there, converted (CSV's columns as JSON keys, JSON's keys as columns).
  const setFmt = (f: SaveFormat) => {
    const p: Partial<FlowNode> = { fileFormat: f, ...(n.file?.trim() ? { file: n.file.replace(EXT, "") + SAVE_EXT[f] } : {}) };
    if ((f === "json") !== (fmt === "json")) {
      const cur = ownSchema(n, fmt);
      if (fmt === "json" && cur && !n.schemaJson) p.schemaJson = cur; // an older step's JSON schema, kept in schema: kept
      const conv = cur && !ownSchema(n, f) ? convertSchema(cur, f) : undefined;
      if (conv) p[f === "json" ? "schemaJson" : "schema"] = conv;
    }
    onChange(p);
  };
  return (<>
    <div className="f"><span className="vault-lbl">Format</span>
      <Seg value={fmt} onChange={setFmt} options={[{ v: "csv", label: "CSV" }, { v: "json", label: "JSON" }, { v: "xlsx", label: "Excel (.xlsx)" }]} />
    </div>
    <label className="f"><span className="vault-lbl">File <Tip text={"Where it writes — {{variables}} work: /Users/me/out/{{email}}.csv makes a file per row of a run with data.\nCSV, Excel: a line per run, as the schema says. JSON: a list, an item per run."} /></span>
      <div className="bq-row">
        <input className="input mono bq-grow" value={n.file ?? ""} placeholder={`/Users/me/Downloads/${n.name || "data"}${SAVE_EXT[fmt]}`} spellCheck={false} onChange={(e) => onChange({ file: e.target.value || undefined })} />
        <button type="button" className="btn sm" onClick={() => void choose()}><Icon name="folderOpen" size={12} />Choose…</button>
        <button type="button" className="btn sm" disabled={!n.file?.trim() || n.file.includes("{{") || /\.xlsx?$/i.test(n.file)}
          title={!n.file?.trim() ? "Pick the file first" : n.file.includes("{{") ? "Its name has {{variables}} — open one from Last written" : openTip(n.file)} onClick={() => openFile(n.file!.trim())}><Icon name="file" size={12} />Open</button>
      </div>
    </label>
    <div className="f"><span className="vault-lbl">When it's written <Tip text={"Once, when the whole run ends — a run with data: after its last row, every row's in one file. A step failing after this one, or Stop, still writes what was kept."} /></span>
      <Seg value={n.append ? "add" : "replace"} onChange={(v) => onChange({ append: v === "add" || undefined })}
        options={[{ v: "replace", label: "A new file each run", title: "Run it twice: the file holds the second run's" }, { v: "add", label: "Add to the file", title: "Each run adds its lines to what's there — not the same line twice" }]} />
      {n.append && <>
        <label className="bq-row hint">Same line when
          <input className="input mono bq-save-key" value={n.key ?? ""} placeholder="profile" spellCheck={false} onChange={(e) => onChange({ key: e.target.value.trim() ? e.target.value : undefined })} />
          match — it's replaced, not added again
          <Tip text={"Column names (JSON: keys, a.b for one inside), comma-separated. Empty: only a line just like one there isn't added again."} />
        </label>
        {fmt === "xlsx" && <div className="hint">Excel: adds to what this app wrote to it since it opened.</div>}
      </>}
    </div>
    <label className="bq-check"><input type="checkbox" checked={!!n.always} onChange={(e) => onChange({ always: e.target.checked || undefined })} />Also write the runs that stopped before this step
      <Tip text={"A run (a row of a run with data) whose flow failed or stopped before reaching it still gets a line — {{data}} empty; {{_status}} (ok, failed, skipped), {{_error}} and {{_step}} (the step it stopped at) say why: add them to the schema."} />
    </label>
    <div className="f">
      <div className="bq-row">
        <span className="vault-lbl bq-grow">Schema <Tip text={SCHEMA_TIP} /></span>
        {ownSchema(n, fmt) !== undefined && <button type="button" className="btn ghost xs" title="Back to the default — profile and data" onClick={() => onChange({ [field]: undefined })}>Reset</button>}
      </div>
      {fmt === "json" ? <textarea className="input mono bq-save-schema" rows={7} value={schema} spellCheck={false} onChange={(e) => setSchema(e.target.value)} /> : (
        <div className="bq-table-wrap bq-save-grid">
          <table className="bq-table">
            <tbody>
              <tr>
                <th>Column</th>
                {cols.map((c, i) => <td key={i}><input className="input mono" value={c.name} placeholder={`column ${i + 1}`} spellCheck={false} onChange={(e) => editCol(i, { name: e.target.value })} /></td>)}
                <td rowSpan={first ? 4 : 3} className="bq-save-addcol"><button type="button" className="btn ghost xs" title="Add a column" onClick={() => setCols([...cols, { name: "", cell: "" }])}><Icon name="plus" size={11} />Column</button></td>
              </tr>
              <tr>
                <th>Value</th>
                {cols.map((c, i) => <td key={i}><input className="input mono" value={c.cell} placeholder="{{data.id}}" spellCheck={false} onChange={(e) => editCol(i, { cell: e.target.value })} /></td>)}
              </tr>
              {first && (
                <tr className="bq-save-samplerow">
                  <th>Sample</th>
                  {cols.map((c, i) => {
                    const v = first[c.name.trim()], t = v == null ? "" : String(v);
                    return <td key={i} className="mono" title={t}>{t ? (t.length > 60 ? t.slice(0, 59) + "…" : t) : <span className="faint">empty</span>}</td>;
                  })}
                </tr>
              )}
              <tr>
                <th />
                {cols.map((_, i) => (
                  <td key={i} className="bq-save-colbtns">
                    <button type="button" className="btn ghost xs icon" title="Move left" disabled={i === 0} onClick={() => moveCol(i, -1)}><Icon name="chevL" size={10} /></button>
                    <button type="button" className="btn ghost xs icon" title="Move right" disabled={i === cols.length - 1} onClick={() => moveCol(i, 1)}><Icon name="chevR" size={10} /></button>
                    <button type="button" className="btn ghost xs icon" title="Remove this column" disabled={cols.length === 1} onClick={() => setCols(cols.filter((_, j) => j !== i))}><Icon name="x" size={10} /></button>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {problem && <div className="bq-warnline"><Icon name="alert" size={12} />{problem}</div>}
      {fmt === "json" && sample?.text !== undefined && <pre className="bq-pre mono bq-save-json bq-save-sample">{sample.text}</pre>}
      {sample?.err && <div className="bq-warnline"><Icon name="alert" size={12} />{sample.err}</div>}
      {sources.map((g) => (
        <div key={g.label} className="bq-save-lists">
          <span className="faint">{g.label}:</span>
          {g.items.slice(0, 40).map((s) => (
            <button key={s.expr} type="button" className={"chip sm mono" + (used.has(s.expr) ? " on" : "")} disabled={used.has(s.expr)} title={used.has(s.expr) ? "In the schema already" : `Add ${s.name} ← {{${s.expr}}}`} onClick={() => add(s.name, s.expr)}>{`{{${s.expr}}}`}</button>
          ))}
        </div>
      ))}
      {input === undefined && !row && <div className="hint">Run the flow once (or run it with data) — what reaches this step is offered here to add.</div>}
    </div>
    {wrote && (
      <div className="f"><span className="vault-lbl">Last written</span>
        {wrote.files.map((f) => (
          <div key={f.path} className={"bq-row hint" + (f.error ? " bq-warn" : "")}>
            <Icon name={f.error ? "alert" : "checkCircle"} size={12} />
            {f.error ? `Couldn't write — ${f.error}` : `${f.rows} ${fmt === "json" ? "item" : "line"}${f.rows === 1 ? "" : "s"} · ${fmtSize(f.bytes)}`}
            <span className="mono ellipsis bq-grow" title={f.path}>{f.path}</span>
            {!f.error && <button type="button" className="btn ghost xs icon" title={openTip(f.path)} disabled={/\.xlsx?$/i.test(f.path)} onClick={() => openFile(f.path)}><Icon name="file" size={11} /></button>}
            <button type="button" className="btn ghost xs icon" title="Copy the path" onClick={() => void copy(f.path, "the path")}><Icon name="copy" size={11} /></button>
          </div>
        ))}
      </div>
    )}
  </>);
}
