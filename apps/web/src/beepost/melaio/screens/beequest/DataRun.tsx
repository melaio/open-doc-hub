// Beequest › Run with data, in three steps: Data — CSV, JSON or an environment's profiles, shown as a table whose
// rows and columns are ticked (a column renamed to fill another {{variable}}); Run config — the environment and its
// profile, one after another or in parallel; Run — the dialog closes and the rows show as they go (DataRows): under
// the flow as a Data node feeding its first steps, above a request — a click on one shows its run.
import { useMemo, useState } from "react";
import { Icon } from "../../components/Icon";
import { Seg } from "../../components/ui";
import { Select } from "../../components/Select";
import type { BeeItem } from "../../lib/types";
import { envOf, flowOf, fmtMs, type KV } from "../../lib/beequest/model";
import { findProfile, fromProfiles, isProfileCol, mapData, nameColumn, parseData, pickProfiles, toCsv, type DataSet } from "../../lib/beequest/data";
import { useApp } from "../../store/app";
import { REPORTS, reportOfData, type ReportFormat } from "../../lib/beequest/report";
import { SECRETISH, envScope, useBee } from "../../store/beequest";
import { Dialog, ErrLine } from "../ssh/parts";
import { StateDot, StatusChip, Tip, copy, saveReport } from "./parts";
import { SearchSelect } from "./Profiles";

type Tab = "csv" | "json" | "env";
/** The dialog's steps: the data (picked, mapped), how it runs, Run (then it closes). */
type Page = "data" | "config" | "run";
interface Kept {
  tab: Tab; csv: string; json: string; envId: string; profile?: string; parallel: boolean; concurrency: number; stopOnFail: boolean; nameCol?: string;
  skip: string[]; rename: Record<string, string>; picked?: number[];
}
// What was loaded and picked, per request or flow (this session): reopening finds it as it was.
const kept = new Map<string, Kept>();

const VARS_TIP = "Each row runs it once: its columns are {{variables}} for that run — over the environment's and the profile's.\n{{$iteration}} is the row's number (from 1), {{$row.<column>}} the row.\nA “profile” column picks each row's profile in the environment (by its name) — it's not a variable.\nA row's bee.vars are its own; bee.env.set() saves into the environment picked.";
/** How the table marks a cell: the profile it picks, a variable it overrides. */
type Mark = { cls: string; title: string };
const hidden = (d: DataSet, c: string) => !!d.secret?.includes(c) || SECRETISH.test(c);
const keysOf = (l: KV[] = []) => l.filter((v) => !v.off && v.key.trim()).map((v) => v.key.trim());
const PAGES: { v: Page; label: string }[] = [{ v: "data", label: "Data" }, { v: "config", label: "Run config" }, { v: "run", label: "Run" }];
const chips = (l: string[]) => <span className="bq-data-chips">{l.map((c) => <span key={c} className="chip sm mono">{`{{${c}}}`}</span>)}</span>;
// The table shows this many rows (the rest run as the header's tick says).
const SHOW = 300;
const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function DataRunDialog({ item, onClose }: { item: BeeItem; onClose(): void }) {
  const k0 = kept.get(item.id);
  const items = useBee((b) => b.items);
  const profileOf = useBee((b) => b.profileOf);
  const running = useBee((b) => !!b.running[item.id]);
  const [page, setPage] = useState<Page>("data");
  const [tab, setTab] = useState<Tab>(k0?.tab ?? "csv");
  const [csv, setCsv] = useState(k0?.csv ?? "");
  const [json, setJson] = useState(k0?.json ?? "");
  const [envId, setEnvId] = useState(() => k0?.envId ?? useBee.getState().envId ?? "");
  const [profile, setProfile] = useState(k0?.profile); // unset: the flow's, else the environment's in use; "": none
  const [parallel, setParallel] = useState(k0?.parallel ?? false);
  const [concurrency, setConcurrency] = useState(k0?.concurrency ?? 4);
  const [stopOnFail, setStopOnFail] = useState(k0?.stopOnFail ?? false);
  const [nameCol, setNameCol] = useState(k0?.nameCol); // unset: picked from the columns; "": none
  const [skip, setSkip] = useState<string[]>(k0?.skip ?? []); // columns left out
  const [rename, setRename] = useState<Record<string, string>>(k0?.rename ?? {}); // column → the variable it fills
  const [picked, setPicked] = useState<number[] | undefined>(k0?.picked); // the rows to run (unset: all)
  const envs = items.filter((i) => i.kind === "env");
  const env = envs.find((i) => i.id === envId);
  const ed = env ? envOf(env) : undefined;
  const profiles = ed?.profiles ?? [];
  const flowProfile = item.kind === "flow" ? flowOf(item).profile : undefined;
  const autoId = flowProfile || (env ? profileOf[env.id] : undefined);
  const pName = (id?: string) => profiles.find((p) => p.id === id)?.name;
  const autoLabel = (flowProfile ? "The flow's profile" : "The profile in use") + (pName(autoId) ? ` (${pName(autoId)})` : " — none");
  // The profile each row starts from: none when the rows are the profiles.
  const prof = tab === "env" ? undefined : profiles.find((p) => p.id === (profile ?? autoId));
  const parsed = useMemo((): { data?: DataSet; err?: string } => {
    if (tab === "env") return !env ? { err: "Pick the environment whose profiles are the rows" } : profiles.length ? { data: fromProfiles(profiles) } : { err: `“${env.name}” has no profiles` };
    const t = tab === "csv" ? csv : json;
    if (!t.trim()) return {};
    try { return { data: parseData(t, tab) }; } catch (e) { return { err: errOf(e) }; }
  }, [tab, csv, json, env]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = parsed.data;
  // What runs: the rows picked, the columns kept, renamed to the variables they fill.
  // A "profile" column (when the environment has profiles) picks each row's profile instead of filling a variable.
  const md = data && pickProfiles(mapData(data, { rows: picked?.filter((i) => i < data.rows.length), skip, to: rename, secret: data.columns.filter((c) => hidden(data, c)) }), tab === "env" ? [] : profiles);
  const n = md?.rows.length ?? 0;
  const col = nameCol !== undefined ? (md?.columns.includes(nameCol) ? nameCol : undefined) : md && !md.names ? nameColumn(md.columns) : undefined;
  // The variables the rows fill: the environment's (or the profile's) they override, and the new ones.
  const rowProfs = md?.profiles ? profiles.filter((p) => md.profiles!.includes(p.id)) : [];
  const known = new Set([...keysOf(ed?.vars), ...keysOf(prof?.vars), ...rowProfs.flatMap((p) => keysOf(p.vars))]);
  const over = md?.columns.filter((c) => known.has(c)) ?? [], fresh = md?.columns.filter((c) => !known.has(c)) ?? [];
  // The table marks the column that picks the profile, and the cells that override a variable of the row's profile or the environment.
  const profCol = tab !== "env" && profiles.length ? data?.columns.find((c) => !skip.includes(c) && isProfileCol(rename[c]?.trim() || c)) : undefined;
  const envKeys = new Set(keysOf(ed?.vars)), profKeys = new Map(profiles.map((p) => [p.id, new Set(keysOf(p.vars))]));
  const rest = prof ? `“${prof.name}”` : "no profile";
  const mark = !data || tab === "env" ? undefined : (i: number, c: string): Mark | undefined => {
    const row = data.rows[i] ?? {};
    if (c === profCol) {
      const v = row[c]?.trim();
      if (!v) return undefined;
      const p = findProfile(profiles, v);
      return p ? { cls: "bq-cell-prof", title: `Starts from profile “${p.name}” of “${env?.name}”` } : { cls: "bq-cell-bad", title: `“${env?.name}” has no profile “${v}” — this row starts from ${rest}` };
    }
    const name = rename[c]?.trim() || c;
    const p = (profCol && findProfile(profiles, row[profCol] ?? "")) || prof;
    if (p && profKeys.get(p.id)?.has(name)) return { cls: "bq-cell-over", title: `Overrides {{${name}}} of profile “${p.name}”` };
    if (envKeys.has(name)) return { cls: "bq-cell-over", title: `Overrides {{${name}}} of “${env?.name}”` };
    return undefined;
  };
  const keep = () => kept.set(item.id, { tab, csv, json, envId, profile, parallel, concurrency, stopOnFail, nameCol, skip, rename, picked });
  const close = () => { keep(); onClose(); };
  const pickEnv = (id: string) => { setEnvId(id); setProfile(undefined); if (tab === "env") setPicked(undefined); };
  const pickTab = (t: Tab) => { setTab(t); setPicked(undefined); };
  const setText = (t: string) => { (tab === "csv" ? setCsv : setJson)(t); setPicked(undefined); };
  const fromFile = async (f?: File) => {
    if (!f) return;
    const t = await f.text();
    if (/\.json$/i.test(f.name) || /^\s*[[{]/.test(t)) { setTab("json"); setJson(t); } else { setTab("csv"); setCsv(t); }
    setPicked(undefined);
  };
  // Run: it starts and the dialog closes — the rows show under the flow (or above the request) as they go.
  const run = () => {
    if (!md || !n) return;
    keep();
    void useBee.getState().runData(item.id, md, { parallel, concurrency, stopOnFail, nameCol: col, envId, profile: tab === "env" ? "" : profile });
    onClose();
  };
  // Load: the rows are put in place but don't run — Run (or the Data node's ▶) runs them when wanted.
  const load = () => {
    if (!md || !n || running) return;
    keep();
    useBee.getState().loadData(item.id, md, { parallel, concurrency, stopOnFail, nameCol: col, envId, profile: tab === "env" ? "" : profile });
    onClose();
  };
  const submit = () => { if (page === "run") run(); else if (n) setPage(page === "data" ? "config" : "run"); };
  const toProfiles = () => {
    if (!md) return;
    try {
      const k = useBee.getState().rowsToProfiles(md, col, envId);
      useApp.getState().notify(`${k} profile${k === 1 ? "" : "s"} in “${env?.name}” — one of the same name was updated`);
    } catch (e) { useApp.getState().fail(e); }
  };
  const at = PAGES.findIndex((p) => p.v === page);
  const where = env
    ? <><b>{env.name}</b>{tab === "env" ? " · each row as one of its profiles" : md?.profiles ? <> · each row's profile from its “profile” column{prof ? <>, else <b>{prof.name}</b></> : ", else none"}</> : prof ? <> · profile <b>{prof.name}</b></> : " · no profile"}</>
    : "No environment — only the rows' columns and the session's variables";
  const rows = `${n} row${n === 1 ? "" : "s"}`;
  const foot = page === "data" ? <>
    <button type="button" className="btn" onClick={close}>Close</button>
    <button type="submit" className="btn primary" disabled={!n}>Next<Icon name="chevR" size={12} /></button>
  </> : page === "config" ? <>
    <button type="button" className="btn" onClick={() => setPage("data")}><Icon name="chevL" size={12} />Back</button>
    <button type="button" className="btn" disabled={!n || tab === "env" || !env} title={env ? `A profile per row in “${env.name}” (its variables as mapped) — one of the same name is updated` : "Pick an environment first"} onClick={toProfiles}><Icon name="users" size={12} />Save as profiles</button>
    <button type="submit" className="btn primary" disabled={!n}>Next<Icon name="chevR" size={12} /></button>
  </> : <>
    <button type="button" className="btn" onClick={() => setPage("config")}><Icon name="chevL" size={12} />Back</button>
    <button type="button" className="btn" disabled={!n || running} title={running ? "It's running — wait for it, or stop it" : item.kind === "flow" ? "Put the rows under the flow as a Data node — Run runs them when you want" : "Put the rows above the request — ▶ runs them when you want"} onClick={load}><Icon name="database" size={12} />Load, run later</button>
    <button type="submit" className="btn primary" disabled={!n}><Icon name="play" size={12} />Run {rows}</button>
  </>;
  return (
    <Dialog plain wide className="bq-data-dialog" title={`Run “${item.name}” with data`} onClose={close} onSubmit={submit} foot={foot}>
      <div className="bq-data-steps">
        {PAGES.map((p, i) => (
          <button key={p.v} type="button" className={"bq-data-step" + (i === at ? " on" : "")} disabled={p.v !== "data" && !n} onClick={() => setPage(p.v)}>
            <span className="bq-data-num">{i + 1}</span>{p.label}
          </button>
        ))}
      </div>
      {page === "data" && <>
        <div className="bq-row">
          <Seg value={tab} options={[{ v: "csv", label: "CSV" }, { v: "json", label: "JSON" }, { v: "env", label: "Environment", title: "Its profiles, a row each — each account in one go" }]} onChange={pickTab} />
          <Tip text={VARS_TIP} />
        </div>
        {tab !== "env" && <>
          <textarea className="input mono bq-import bq-data-text" rows={data ? 4 : 8} value={tab === "csv" ? csv : json} spellCheck={false} autoFocus onChange={(e) => setText(e.target.value)}
            placeholder={tab === "csv" ? "email,password\nan@example.com,secret1\nbo@example.com,secret2" : '[\n  {"email": "an@example.com", "password": "secret1"},\n  {"email": "bo@example.com", "password": "secret2"}\n]'}
            onDrop={(e) => { const f = e.dataTransfer.files[0]; if (f) { e.preventDefault(); void fromFile(f); } }} />
          <div className="bq-row"><label className="btn sm ghost"><Icon name="file" size={12} />Choose a file…<input type="file" hidden accept={tab === "csv" ? ".csv,.tsv,.txt" : ".json"} onChange={(e) => void fromFile(e.target.files?.[0])} /></label></div>
        </>}
        {tab === "env" && (
          <label className="f"><span className="vault-lbl">Environment</span>
            <Select value={envId} onChange={pickEnv} options={[{ value: "", label: "Pick one…" }, ...envs.map((x) => ({ value: x.id, label: x.name }))]} />
          </label>
        )}
        <ErrLine err={parsed.err} />
        {data && <DataTable data={data} picked={picked} onPick={setPicked} skip={skip} onSkip={setSkip} rename={rename} onRename={setRename} profCol={profCol} mark={mark} />}
      </>}
      {page === "config" && md && <>
        <section className="bq-data-sec">
          <div className="bq-data-h">Environment<Tip text={"The rows run with its variables and the profile's over them — each row's columns over both.\nbee.env.set() saves into it."} /></div>
          <div className="bq-grid2">
            <label className="f"><span className="vault-lbl">Environment</span>
              <Select value={envId} disabled={tab === "env"} title={tab === "env" ? "The rows are its profiles — change it in Data" : undefined} onChange={pickEnv}
                options={[{ value: "", label: "No environment" }, ...envs.map((x) => ({ value: x.id, label: x.name }))]} />
            </label>
            <label className="f"><span className="vault-lbl">{md.profiles ? "Profile — rows without one" : "Profile"}</span>
              <SearchSelect disabled={!env || tab === "env"} title="The profile rows start from" value={tab === "env" ? "@rows" : profile === undefined ? "@auto" : profile === "" ? "@none" : profile}
                onChange={(v) => setProfile(v === "@auto" ? undefined : v === "@none" ? "" : v)} options={[
                  ...(tab === "env" ? [{ v: "@rows", label: "Each row is one of its profiles" }] : []),
                  { v: "@auto", label: autoLabel },
                  { v: "@none", label: "None — the environment's variables only" },
                  ...profiles.map((p) => ({ v: p.id, label: p.name })),
                ]} />
            </label>
          </div>
          {(over.length > 0 || fresh.length > 0) && (
            <div className="bq-data-sum">
              {over.length > 0 && <><span className="vault-lbl">Rows override</span>{chips(over)}</>}
              {fresh.length > 0 && <><span className="vault-lbl">New variables</span>{chips(fresh)}</>}
            </div>
          )}
        </section>
        <section className="bq-data-sec">
          <div className="bq-data-h">How it runs</div>
          <div className="bq-data-opts">
            <Seg value={parallel ? "par" : "seq"} options={[{ v: "seq", label: "One after another", title: "A row starts when the one before it ended" }, { v: "par", label: "In parallel", title: "Several rows at once — each with its own variables" }]} onChange={(v) => setParallel(v === "par")} />
            {parallel && <label className="bq-check">At most<input className="input bq-data-n" type="number" min={1} max={32} value={concurrency} onChange={(e) => setConcurrency(Math.max(1, Math.min(32, Number(e.target.value) || 1)))} />at once</label>}
            <label className="bq-check"><input type="checkbox" checked={stopOnFail} onChange={(e) => setStopOnFail(e.target.checked)} />Stop at the first row that fails</label>
            <label className="bq-check">Rows named by
              <Select value={col ?? ""} onChange={setNameCol}
                options={[{ value: "", label: md.names ? "Profile name" : "Row number" }, ...md.columns.map((c) => ({ value: c, label: c }))]} />
            </label>
          </div>
        </section>
      </>}
      {page === "run" && md && <>
        <div className="bq-data-sum">
          <span className="vault-lbl">Runs</span>
          <span><b>{item.name}</b> · {rows} · {parallel ? `in parallel, at most ${concurrency} at once` : "one after another"}{stopOnFail ? " · stops at the first row that fails" : ""}</span>
          <span className="vault-lbl">Environment</span>
          <span>{where}</span>
          <span className="vault-lbl">Variables</span>
          {chips(md.columns)}
        </div>
        <div className="hint">{item.kind === "flow"
          ? "Run closes this — a Data node under the flow feeds its first steps a row at a time; click a row there to see its run on the canvas."
          : "Run closes this — the rows show above the request as they go; click one to see its response."}</div>
        {running && <div className="bq-warnline"><Icon name="alert" size={12} />It's running now — Run stops that run first.</div>}
      </>}
    </Dialog>
  );
}

/** The data as a table: tick the rows to run and the columns to use; a column's box names the {{variable}} it fills. */
export function DataTable({ data, picked, onPick, skip, onSkip, rename, onRename, profCol, mark }: {
  data: DataSet; picked?: number[]; onPick(p?: number[]): void;
  skip: string[]; onSkip(s: string[]): void; rename: Record<string, string>; onRename(r: Record<string, string>): void;
  /** the column that picks each row's profile */ profCol?: string; mark?(i: number, c: string): Mark | undefined;
}) {
  const all = data.rows.length, shown = data.rows.slice(0, SHOW);
  const isOn = (i: number) => !picked || picked.includes(i);
  const count = picked ? picked.filter((i) => i < all).length : all;
  const allOn = count === all;
  // The columns some shown row overrides a variable with.
  const overCols = new Set(data.columns.filter((c) => c !== profCol && !skip.includes(c) && shown.some((_, i) => mark?.(i, c)?.cls === "bq-cell-over")));
  const toggle = (i: number) => {
    const cur = picked ?? data.rows.map((_, k) => k);
    onPick(cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort((a, b) => a - b));
  };
  return (
    <div className="bq-data-prev">
      <div className="hint">{count} of {all} row{all === 1 ? "" : "s"} picked · tick the columns to use — a column's box renames the {"{{variable}}"} it fills</div>
      {data.columns.length > 0 && (
        <div className="bq-table-wrap bq-data-table">
          <table className="bq-table">
            <thead><tr>
              <th><input type="checkbox" checked={allOn} title={allOn ? "Pick none" : "Pick all"} ref={(el) => { if (el) el.indeterminate = count > 0 && !allOn; }} onChange={() => onPick(allOn ? [] : undefined)} /></th>
              <th>#</th>
              {data.names && <th>profile</th>}
              {data.columns.map((c) => {
                const on = !skip.includes(c);
                return (
                  <th key={c} className={on ? undefined : "off"}>
                    <label className="bq-map-h"><input type="checkbox" checked={on} onChange={() => onSkip(on ? [...skip, c] : skip.filter((x) => x !== c))} />{c}
                      {c === profCol && <span className="chip sm bq-map-tag prof" title="Picks each row's profile in the environment, by its name — not a variable (rename it to fill one)">profile</span>}
                      {overCols.has(c) && <span className="chip sm bq-map-tag over" title="Some rows override a variable of their profile or the environment — those cells are marked">overrides</span>}
                    </label>
                    {on && <input className="input mono bq-map" value={rename[c] ?? ""} placeholder={c} spellCheck={false} title={`Fills {{${rename[c]?.trim() || c}}}`} onChange={(e) => onRename({ ...rename, [c]: e.target.value })} />}
                  </th>
                );
              })}
            </tr></thead>
            <tbody>{shown.map((r, i) => (
              <tr key={i} className={isOn(i) ? undefined : "off"} onClick={() => toggle(i)}>
                <td><input type="checkbox" checked={isOn(i)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(i)} /></td>
                <td>{i + 1}</td>
                {data.names && <td>{data.names[i]}</td>}
                {data.columns.map((c) => {
                  const m = skip.includes(c) ? undefined : mark?.(i, c);
                  return <td key={c} className={skip.includes(c) ? "off" : m?.cls} title={m?.title}>{hidden(data, c) && r[c] ? "••••" : r[c]}</td>;
                })}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {all > shown.length && <div className="hint">The first {SHOW} shown — the other {all - shown.length} run as the header's tick says.</div>}
    </div>
  );
}

/** A run with data's rows, a line each, as they go: one clicked shows its run (the canvas, the response); × puts them away. */
export function DataRows({ item, sel, onPick, className }: { item: BeeItem; sel?: number; onPick(i?: number): void; className?: string }) {
  const res = useBee((b) => b.dataRuns[item.id]);
  const running = useBee((b) => !!b.running[item.id]);
  const [q, setQ] = useState("");
  if (!res) return null;
  // The rows that match the search: by name, profile, status, state or error.
  const t = q.trim().toLowerCase();
  const shown = t ? res.rows.filter((r) => [r.label, r.profile, r.error, r.state, r.status ? String(r.status) : ""].some((x) => x?.toLowerCase().includes(t))) : res.rows;
  const again = (i: number) => { if (res.data && res.opts) void useBee.getState().runData(item.id, res.data, res.opts, [i]); };
  const count = (s: string) => res.rows.filter((r) => r.state === s).length;
  const ok = count("ok"), bad = count("failed"), done = res.rows.length - count("queued") - count("running");
  const asCsv = () => void copy(toCsv(["row", "state", "status", "tests", "ms", "error"], res.rows.map((r) => [
    r.label, r.state, r.status ? String(r.status) : "", r.tests ? `${r.tests.ok}/${r.tests.all}` : "", r.ms !== undefined ? String(r.ms) : "", r.error ?? "",
  ])), "the results as CSV");
  // HTML and JUnit: the rows' texts without the run's secrets — the environment's (the profile picked and each row's)
  // and the data's secret columns (reportOfData adds those its requests carried).
  const report = async (f: ReportFormat) => {
    const S = useBee.getState(), o = res.opts, d = res.data;
    const envId = o?.envId === undefined ? S.envId : o.envId || undefined;
    const pid = o?.profile ?? ((item.kind === "flow" ? flowOf(item).profile : undefined) || (envId ? S.profileOf[envId] : undefined)) ?? "";
    const pids = new Set([pid, ...(d?.profiles ?? []).filter((p): p is string => !!p)]);
    const secrets = [
      ...(envId ? (await Promise.all([...pids].map((p) => envScope(envId, p)))).flatMap((e) => e.secrets) : []),
      ...(d?.rows ?? []).flatMap((r) => Object.entries(r).filter(([k, v]) => v && (SECRETISH.test(k) || d?.secret?.includes(k))).map(([, v]) => v)),
    ];
    await saveReport(reportOfData(item.name, item.kind === "flow" ? "flow" : "request", res.at, res.rows, secrets), f);
  };
  return (
    <div className={"bq-data-res" + (className ? " " + className : "")}>
      <div className="bq-data-head">
        <Icon name="database" size={12} /><b>Data</b>
        <span className="faint ellipsis bq-grow">{!done && !running
          ? `${res.rows.length} row${res.rows.length === 1 ? "" : "s"} · not run yet`
          : `${done}/${res.rows.length} run${ok ? ` · ${ok} ok` : ""}${bad ? ` · ${bad} failed` : ""}`}{res.mode === "parallel" ? " · in parallel" : ""}</span>
        {sel !== undefined && <button type="button" className="btn ghost xs" title="Show the latest run again" onClick={() => onPick(undefined)}>Live</button>}
        <button type="button" className="btn ghost xs icon" title="Copy the results as CSV" disabled={running} onClick={asCsv}><Icon name="copy" size={11} /></button>
        {REPORTS.filter((x) => x.f !== "csv").map((x) => (
          <button key={x.f} type="button" className="btn ghost xs" disabled={running} data-bq-report={x.f} title={`Save the results as a ${x.label} report (secrets masked)`}
            onClick={() => void report(x.f).catch((e) => useApp.getState().fail(e))}>{x.label}</button>
        ))}
        {running
          ? <button type="button" className="btn ghost xs icon" title="Stop" onClick={() => useBee.getState().stop(item.id)}><Icon name="stop" size={11} /></button>
          : <>
            {res.data && res.opts && <button type="button" className="btn ghost xs icon" title="Run all rows" onClick={() => { onPick(undefined); void useBee.getState().runData(item.id, res.data!, res.opts!); }}><Icon name="play" size={11} /></button>}
            <button type="button" className="btn ghost xs icon" title="Put the results away" onClick={() => { onPick(undefined); useBee.getState().clearDataRun(item.id); }}><Icon name="x" size={11} /></button>
          </>}
      </div>
      <div className="bq-data-bar"><span style={{ width: `${(done / Math.max(1, res.rows.length)) * 100}%` }} /></div>
      {res.rows.length > 1 && <input className="input bq-data-search" value={q} placeholder="Search rows — name, profile, status, error…" spellCheck={false} onChange={(e) => setQ(e.target.value)} />}
      {t && !shown.length && <div className="hint">No row matches “{q.trim()}”</div>}
      <div className="bq-data-rows">
        {shown.map((r) => (
          <div key={r.i} className="bq-data-line">
          <button type="button" className={"bq-data-rowrun" + (sel === r.i ? " on" : "")} disabled={!r.steps && !r.run}
            title={r.label + (r.error ? " — " + r.error : "") + (r.steps || r.run ? "\nClick to see its run" : "")}
            onClick={() => onPick(sel === r.i ? undefined : r.i)}>
            {r.state === "queued" ? <span className="bq-sdot" title="waiting" /> : <StateDot state={r.state} />}
            {r.profile && r.profile === r.label && <span className="faint" title={`Started from profile “${r.profile}”`}><Icon name="users" size={11} /></span>}
            <span className="mono ellipsis bq-grow">{r.label}</span>
            {r.profile && r.profile !== r.label && <span className="chip sm" title={`Started from profile “${r.profile}”`}><Icon name="users" size={10} />{r.profile}</span>}
            {r.status ? <StatusChip status={r.status} /> : null}
            {r.tests && <span className="faint">{r.tests.ok}/{r.tests.all}</span>}
            {r.error && <span className="bq-warn ellipsis bq-data-err">{r.error}</span>}
            <span className="faint mono">{fmtMs(r.ms)}</span>
          </button>
          <button type="button" className="btn ghost xs icon bq-data-go" title={running ? "It's running — wait for it, or stop it" : `Run “${r.label}” again — just this row`} disabled={running || !res.data || !res.opts} onClick={() => again(r.i)}><Icon name="play" size={10} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}
