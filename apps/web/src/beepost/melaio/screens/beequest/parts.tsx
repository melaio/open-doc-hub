// Pieces Beequest's pages share: key/value tables, the response viewer, JSON
// with colours, status chips, tabs, the editable name, the script reference.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { keyGlyph } from "../../lib/hotkeys";
import { createPortal } from "react-dom";
import { Icon } from "../../components/Icon";
import { Seg } from "../../components/ui";
import type { BeeItem, BeeResponse, BeeTimings, BeeVia } from "../../lib/types";
import { fmtSize } from "../../lib/util";
import { fmtMs, reqOf, stepName, tone, type KV, type ReqData, type WhenCfg } from "../../lib/beequest/model";
import { toCurl } from "../../lib/beequest/importers";
import { codeLabel, codePrefs, toCode, type CodeLang } from "../../lib/beequest/codegen";
import { askText, openMenu, type MenuEntry, type MenuItem } from "../../lib/menu";
import { filterHistory, jsonFilter, keepFilter, pathAt, pathError, previewKind, toJsPath, toJsonPath, type PathKey } from "../../lib/beequest/jsonview";
import type { StepRun, StepState } from "../../lib/beequest/run";
import { useApp } from "../../store/app";
import { previewFill, scopeNow, useBee, varInfo } from "../../store/beequest";
import { CodeBox } from "./CodeBox";
import { SecretField } from "../../components/SecretField";
import { ResponseText } from "./ResponseText";
import { FilePreview, HtmlPreview } from "./viewers";
import { CompareView, compareMenu, saveExample, type CompareWith } from "./Compare";
import { Dialog } from "../ssh/parts";
import { api } from "../../lib/ipc";
import { reportName, reportText, type Report, type ReportFormat } from "../../lib/beequest/report";
import { COOKIE_COLS, cookieRow, filterCookies, responseCookies } from "../../lib/beequest/cookies";

export async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); useApp.getState().notify(`Copied ${what}`); } catch (e) { useApp.getState().fail(e); }
}

/** A run's report (US-P20.4.2), saved where the user picks. */
export async function saveReport(r: Report, f: ReportFormat) {
  try {
    const path = await api.saveTextFileAs(reportName(r, f), "");
    if (!path) return;
    await api.writeLooseFile(path, reportText(r, f), "utf-8", 0, true);
    useApp.getState().notify("Saved " + path);
  } catch (e) { useApp.getState().fail(e); }
}

/** A {{variable}} that is a secret now (the environment's, its profile's, a linked Vault env set's): code reads it from the environment. */
export const isSecretVar = (name: string) => !!varInfo(name).secret;

/** The request as code (Copy as…): values written in or kept as variables, as the Code panel was last set; secrets always kept. */
export async function copyCode(r: ReqData, lang: CodeLang, id?: string) {
  try { await copy(toCode(r, lang, { fill: codePrefs().fill, curl: codePrefs().curl, scope: await scopeNow(undefined, id), secret: isSecretVar }), "as " + codeLabel(lang)); } catch (e) { useApp.getState().fail(e); }
}

/** A request's or flow's reference (beepost:flow:<id>): what Melaio's MCP tools (beepost_run, beepost_get…) take. */
export function copyForAI(it: BeeItem) {
  const ref = `beepost:${it.kind === "flow" ? "flow" : "request"}:${it.id}`;
  void copy(ref, ref);
}

/** An environment's two ways to duplicate (the sidebar's menu, the environment page). */
export const envDupEntries = (id: string): MenuItem[] => [
  { label: "Duplicate — keep values", run: () => void useBee.getState().duplicate(id, { values: true }) },
  { label: "Duplicate — variables only", run: () => void useBee.getState().duplicate(id, { values: false }) },
];

/** The item's name, edited in place (saved on Enter or leaving the field). */
export function NameField({ item }: { item: BeeItem }) {
  const [v, setV] = useState(item.name);
  useEffect(() => setV(item.name), [item.name]);
  const commit = () => { const n = v.trim(); if (n && n !== item.name) useBee.getState().patch(item.id, { name: n }); else setV(item.name); };
  return (
    <input className="bq-title" value={v} spellCheck={false} title="Rename" onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setV(item.name); e.currentTarget.blur(); } }} />
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { v: T; label: string; n?: number | string; bad?: boolean }[]; onChange(v: T): void }) {
  return (
    <div className="bq-tabs">
      {tabs.map((t) => (
        <button key={t.v} type="button" className={t.v === value ? "on" : ""} onClick={() => onChange(t.v)}>
          {t.label}{t.n !== undefined && <span className={"n" + (t.bad ? " bad" : "")}>{t.n}</span>}
        </button>
      ))}
    </div>
  );
}

/** A searchable list of saved requests and flows (`from`) to pick one: by name, URL, method or folder; ↑↓ and Enter.
 *  On the body, so it can open over another dialog. */
export function ItemPicker({ title, from, onPick, onClose }: { title: string; from: BeeItem[]; onPick(it: BeeItem): void; onClose(): void }) {
  const items = useBee((b) => b.items);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const byId = new Map(items.map((i) => [i.id, i]));
  const where = (it: BeeItem) => {
    const p: string[] = [];
    for (let c = it.parent ? byId.get(it.parent) : undefined, k = 0; c && k < 20; c = c.parent ? byId.get(c.parent) : undefined, k++) p.unshift(c.name);
    return p.join(" / ");
  };
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = from.map((it) => {
    const d = it.kind === "request" ? reqOf(it) : undefined, path = where(it);
    return { it, d, path, hay: `${it.name} ${d ? d.method + " " + d.url : "flow"} ${path}`.toLowerCase() };
  }).filter((x) => words.every((w) => x.hay.includes(w))).slice(0, 300);
  const sel = Math.max(0, Math.min(at, list.length - 1));
  const pick = (x?: (typeof list)[number]) => { if (!x) return; onPick(x.it); onClose(); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt(Math.min(list.length - 1, sel + 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(0, sel - 1)); }
  };
  return createPortal(
    <Dialog plain wide title={title} onClose={onClose} onSubmit={() => pick(list[sel])} foot={<button type="button" className="btn" onClick={onClose}>Cancel</button>}>
      <input className="input bq-pick-q" autoFocus value={q} spellCheck={false} placeholder="Search by name, URL, method, folder…" onChange={(e) => { setQ(e.target.value); setAt(0); }} onKeyDown={key} />
      <div className="bq-pick-list">
        {list.map((x, i) => (
          <button key={x.it.id} type="button" className={"bq-pick-row" + (i === sel ? " on" : "")} onMouseEnter={() => setAt(i)} onClick={() => pick(x)}
            ref={i === sel ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}>
            {x.d ? <MethodBadge method={x.d.method} /> : <Icon name="route" size={12} />}
            <span className="bq-pick-name ellipsis">{x.it.name}</span>
            <span className="faint mono ellipsis bq-grow">{x.d ? x.d.url : "flow"}</span>
            {x.path && <span className="faint ellipsis bq-pick-path"><Icon name="folder" size={10} /> {x.path}</span>}
          </button>
        ))}
        {!list.length && <div className="hint">{from.length ? "Nothing matches." : "Nothing saved yet."}</div>}
      </div>
    </Dialog>,
    document.body,
  );
}

/** A field showing the request or flow picked, opening the searchable picker to change it. */
export function PickField({ value, from, title, placeholder = "Pick…", onChange }: { value?: string; from: BeeItem[]; title: string; placeholder?: string; onChange(id: string): void }) {
  const it = useBee((b) => (value ? b.items.find((i) => i.id === value) : undefined));
  const [open, setOpen] = useState(false);
  const d = it?.kind === "request" ? reqOf(it) : undefined;
  return <>
    <button type="button" className="input bq-pick-field bq-grow" title="Pick from a searchable list" onClick={() => setOpen(true)}>
      {it ? <>{d ? <MethodBadge method={d.method} /> : <Icon name="route" size={12} />}<span className="ellipsis">{it.name}</span></> : <span className="faint">{value ? "(deleted)" : placeholder}</span>}
      <span className="spacer" /><Icon name="search" size={11} />
    </button>
    {open && <ItemPicker title={title} from={from} onPick={(x) => onChange(x.id)} onClose={() => setOpen(false)} />}
  </>;
}

/** An ⓘ (and maybe a few words) whose tooltip explains the label next to it — the details stay out of the way. */
export function Tip({ text, children }: { text: string; children?: ReactNode }) {
  // In a <label> or <summary>: a click doesn't tick the box or fold it.
  return <span className="bq-tip-i" title={text} tabIndex={0} onClick={(e) => e.preventDefault()}><Icon name="info" size={12} />{children}</span>;
}

/** "Run a request or flow when…": a condition on the result (last.status === 401), a saved request or flow to run then — a sign-in — and whether to go again. */
export function WhenRunBox({ value, targets, onChange, hint }: { value: WhenCfg; targets: BeeItem[]; onChange(p: WhenCfg): void; hint?: ReactNode }) {
  return (
    <div className="f bq-whenrun">
      <div className="bq-row">
        <span className="vault-lbl bq-grow">Run a request or flow when… <Tip text={"E.g. sign in again on a 401. last is the result (last.status, last.headers, last.body). What it runs shares the variables, so a token it keeps ({{token}}) is used the second time. Once per send.\nA request's own works when it's sent alone or as a flow step (unless the step sets its own)."} /></span>
        {(value.onWhen || value.onRun) && <button type="button" className="btn ghost xs" title="Take the condition and what it runs away" onClick={() => onChange({ onWhen: undefined, onRun: undefined, onAgain: undefined })}><Icon name="x" size={11} />Clear</button>}
      </div>
      {hint && <div className="hint">{hint}</div>}
      <div className="bq-row">
        <span className="bq-whenrun-l">When</span>
        <input className="input mono bq-grow" value={value.onWhen ?? ""} placeholder="last.status === 401" spellCheck={false} onChange={(e) => onChange({ onWhen: e.target.value || undefined })} />
        {!value.onWhen && <button type="button" className="btn sm" onClick={() => onChange({ onWhen: "last.status === 401" })}>On 401</button>}
      </div>
      <div className="bq-row">
        <span className="bq-whenrun-l">run</span>
        <PickField value={value.onRun} from={targets} title="Run which request or flow?" placeholder="Pick a request or flow…" onChange={(onRun) => onChange({ onRun })} />
        {value.onRun && <button type="button" className="btn ghost sm" onClick={() => useApp.getState().go({ kind: "beepost", item: value.onRun })}>Open</button>}
      </div>
      <label className="bq-check"><input type="checkbox" checked={value.onAgain !== false} onChange={(e) => onChange({ onAgain: e.target.checked ? undefined : false })} />then run this again <Tip text="With the new token" /></label>
    </div>
  );
}

/** Rows of key / value with an on switch; a blank row at the end to type a new one into. */
/** A one-line field whose {{variables}} show their values on hover. A password stays a hidden input until it
 *  holds a {{variable}}; switching keeps the focus and the caret at the end. */
export function VarInput({ value, onChange, placeholder, password }: { value: string; onChange(v: string): void; placeholder?: string; password?: boolean }) {
  const focused = useRef(false);
  const track = { onFocus: () => { focused.current = true; }, onBlur: () => { focused.current = false; } };
  if (password && !value.includes("{{")) return (
    <SecretField value={value} placeholder={placeholder} what="password" {...track}
      inputRef={(el) => { if (el && focused.current && document.activeElement !== el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }}
      onChange={onChange} />
  );
  return <div className="bq-varfield" {...track}><CodeBox singleLine vars value={value} onChange={onChange} placeholder={placeholder} autoFocus={focused.current} /></div>;
}

/** Selection belongs to this array; edits preserve it, structural changes and external replacements clear it. */
export function useRowSelection<T>(rows: T[], onChange: (rows: T[]) => void) {
  const [state, setState] = useState<{ rows: T[]; picked: number[]; selecting: boolean }>({ rows, picked: [], selecting: false });
  const picked = state.rows === rows ? state.picked : [];
  const selecting = state.rows === rows && state.selecting;
  const select = (picked: number[]) => setState({ rows, picked, selecting: true });
  const done = () => setState({ rows, picked: [], selecting: false });
  const change = (next: T[], keep = false) => {
    setState({ rows: next, picked: keep ? picked : [], selecting: keep && selecting });
    onChange(next);
  };
  const rowProps = (i: number) => i >= rows.length ? {} : {
    onMouseDownCapture: (e: React.MouseEvent) => {
      if (e.button === 0 && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); }
    },
    onClickCapture: (e: React.MouseEvent) => {
      const modified = e.metaKey || e.ctrlKey;
      if (!modified && (!selecting || (e.target as HTMLElement).closest("input, button, select, textarea, [contenteditable]"))) return;
      e.preventDefault(); e.stopPropagation();
      select(picked.includes(i) ? picked.filter((j) => j !== i) : [...picked, i]);
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault(); e.stopPropagation();
      openMenu(e.clientX, e.clientY, [
        { label: selecting ? "Done selecting" : "Select many", run: () => selecting ? done() : select([i]) },
        { label: "Select all rows", run: () => select(rows.map((_, j) => j)) },
      ]);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Escape" && selecting) { e.stopPropagation(); done(); }
    },
  };
  return { picked, selecting, select, done, change, rowProps };
}

/** Shared by key/value and multipart tables; the trailing blank row is never selected. */
export function BulkRows<T extends KV>({ rows, picked, select, change, done }: { rows: T[]; picked: number[]; select(next: number[]): void; change(next: T[]): void; done(): void }) {
  const selected = new Set(picked);
  return (
    <div className="bq-bulk" role="group" aria-label="Row selection">
      <label className="bq-check">
        <input type="checkbox" aria-label="Select all rows" checked={rows.length > 0 && selected.size === rows.length} disabled={!rows.length}
          ref={(el) => { if (el) el.indeterminate = selected.size > 0 && selected.size < rows.length; }}
          onChange={(e) => select(e.target.checked ? rows.map((_, i) => i) : [])} />Select all
      </label>
      <span className="faint">{selected.size} selected</span>
      <button type="button" className="btn ghost xs" disabled={!selected.size} title="Copy selected rows as JSON (secret values masked)"
        onClick={() => void copy(JSON.stringify(rows.filter((_, i) => selected.has(i)).map((r) => r.secret ? { ...r, value: "••••••" } : r), null, 2), "selected rows as JSON")}><Icon name="copy" size={11} />Copy</button>
      <button type="button" className="btn ghost xs" disabled={!selected.size} title="Delete selected rows"
        onClick={() => change(rows.filter((_, i) => !selected.has(i)))}><Icon name="trash" size={11} />Delete</button>
      <button type="button" className="btn ghost xs" onClick={done}>Done</button>
    </div>
  );
}

export function KVTable({ rows, onChange, keyPh = "name", valPh = "value", secrets, vars }: { rows: KV[]; onChange(rows: KV[]): void; keyPh?: string; valPh?: string; /** rows can be marked secret (environments) */ secrets?: boolean; /** values show their {{variables}} on hover */ vars?: boolean }) {
  const { picked, selecting, select, done, change, rowProps } = useRowSelection(rows, onChange);
  // Dragging a row by its grip: the row dragged, and the row it would land before.
  const [drag, setDrag] = useState<number>();
  const [over, setOver] = useState<number>();
  const list: KV[] = [...rows, { key: "", value: "" }];
  const put = (i: number, p: Partial<KV>) => {
    const next = list.map((r, j) => (j === i ? { ...r, ...p } : r));
    const last = next[next.length - 1];
    change(last.key || last.value ? next : next.slice(0, -1), true);
  };
  /** Moves row `from` to before row `to` (rows.length: the end). */
  const move = (from: number, to: number) => {
    if (to === from || to === from + 1) return;
    const next = [...rows];
    const [r] = next.splice(from, 1);
    next.splice(to > from ? to - 1 : to, 0, r);
    change(next);
  };
  const endDrag = () => { setDrag(undefined); setOver(undefined); };
  return (
    <div className={"bq-kv dnd" + (selecting ? " selecting" : "")}>
      {selecting && <BulkRows rows={rows} picked={picked} select={select} done={done} change={(next) => change(next)} />}
      {list.map((r, i) => {
        const blank = i === list.length - 1;
        return (
          <div key={i} {...rowProps(i)} className={"bq-kv-row" + (secrets ? " sec" : "") + (r.off ? " off" : "") + (picked.includes(i) ? " bq-kv-picked" : "") + (drag === i ? " bq-dragging" : over === i && drag !== undefined && i !== drag + 1 ? " bq-drop-before" : "")}
            onDragOver={(e) => {
              if (drag === undefined) return;
              e.preventDefault();
              const b = e.currentTarget.getBoundingClientRect();
              const at = !blank && e.clientY - b.top > b.height / 2 ? i + 1 : i;
              if (at !== over) setOver(at);
            }}
            onDrop={(e) => { if (drag === undefined) return; e.preventDefault(); if (over !== undefined) move(drag, over); endDrag(); }}>
            {blank ? <span /> : (
              <span className="bq-kv-grip" draggable title="Drag to reorder"
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/x-bq-kv", String(i));
                  e.dataTransfer.effectAllowed = "move";
                  const row = e.currentTarget.parentElement;
                  if (row) e.dataTransfer.setDragImage(row, 8, row.offsetHeight / 2);
                  setDrag(i);
                }}
                onDragEnd={endDrag}>⋮⋮</span>
            )}
            {selecting && (blank ? <span /> : <input type="checkbox" aria-label={`Select row ${i + 1}`} checked={picked.includes(i)} onChange={() => select(picked.includes(i) ? picked.filter((j) => j !== i) : [...picked, i])} />)}
            <input type="checkbox" checked={!r.off} disabled={blank} title={r.off ? "Off — not sent" : "On"} onChange={(e) => put(i, { off: e.target.checked ? undefined : true })} />
            <input className="input mono" value={r.key} placeholder={keyPh} spellCheck={false} onChange={(e) => put(i, { key: e.target.value })} />
            {r.secret
              ? <SecretField size="sm" style={{ minWidth: 0 }} value={r.value ?? ""} placeholder={valPh} what={r.key || "value"} onChange={(value) => put(i, { value })} />
              : vars
              ? <VarInput value={r.value ?? ""} placeholder={valPh} onChange={(value) => put(i, { value })} />
              : <input className="input mono" autoComplete="off" title={r.value?.includes("{{") ? previewFill(r.value) : undefined} value={r.value ?? ""} placeholder={valPh} spellCheck={false} onChange={(e) => put(i, { value: e.target.value })} />}
            {secrets && (blank ? <span /> : <button type="button" className={"btn ghost xs icon bq-lock" + (r.secret ? " on" : "")} title={r.secret ? "Secret — hidden here, masked in the history. Click to make it plain" : "Mark as secret (password, token)"} onClick={() => put(i, { secret: r.secret ? undefined : true })}><Icon name="lock" size={11} /></button>)}
            {blank ? <span /> : <button type="button" className="btn ghost xs icon" title="Remove" onClick={() => change(rows.filter((_, j) => j !== i))}><Icon name="x" size={11} /></button>}
          </div>
        );
      })}
    </div>
  );
}

export function MethodBadge({ method }: { method: string }) {
  const m = (method || "GET").toUpperCase();
  return <span className={"bq-m m-" + m.toLowerCase()}>{m === "DELETE" ? "DEL" : m === "OPTIONS" ? "OPT" : m}</span>;
}

export function StatusChip({ status, text, grpc }: { status: number; text?: string; grpc?: BeeResponse["grpc"] }) {
  return <span className={"bq-status " + tone(status, grpc?.code)} title={grpc?.message}>{grpc ? `${grpc.code} ${grpc.name}` : `${status}${text ? " " + text : ""}`}</span>;
}

const STATE_LABEL: Record<StepState, string> = { running: "running", ok: "passed", failed: "failed", skipped: "skipped" };
export function StateDot({ state, title }: { state: StepState; title?: string }) {
  return state === "running" ? <span className="spinner xs" /> : <span className={"bq-sdot " + state} title={title ?? STATE_LABEL[state]} />;
}

const TOK = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
const HL_MAX = 200_000;

/** Pretty JSON with keys, strings, numbers and literals coloured (plain past 200 KB). */
export function JsonView({ text }: { text: string }) {
  if (text.length > HL_MAX) return <pre className="bq-pre bq-json mono">{text.length > 2_000_000 ? text.slice(0, 2_000_000) + "\n…" : text}</pre>;
  const out: ReactNode[] = [];
  let last = 0, i = 0;
  for (const m of text.matchAll(TOK)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const cls = m[1] ? (m[2] ? "k" : "s") : m[3] ? "b" : "n";
    out.push(<span key={i++} className={"bq-j-" + cls}>{m[1] ?? m[0]}</span>);
    if (m[2]) out.push(m[2]);
    last = at + m[0].length;
  }
  out.push(text.slice(last));
  return <pre className="bq-pre bq-json mono">{out}</pre>;
}

export function TestList({ tests }: { tests: StepRun["tests"] }) {
  if (!tests.length) return <div className="bq-none">No tests. Add one in a script: <span className="mono">{'bee.test("status is 200", () => bee.expect(bee.response.status).toBe(200));'}</span></div>;
  return (
    <div className="bq-tests">
      {tests.map((t, i) => (
        <div key={i} className={"bq-test " + (t.ok ? "ok" : "bad")}>
          <Icon name={t.ok ? "check" : "x"} size={12} /><span>{t.name}</span>{t.error && <span className="faint">— {t.error}</span>}
        </div>
      ))}
    </div>
  );
}

/** A one-click fix for a step's script error (the chain that read a field of undefined, made optional). */
export interface QuickFixUI { from: string; to: string; apply(): void; again?(): void; againLabel?: string }

function FixBar({ fix }: { fix: QuickFixUI }) {
  return (
    <div className="bq-fixbar">
      <Icon name="sparkle" size={12} />
      <span className="bq-grow">Something in that chain isn't in the response — read it with <span className="mono">?.</span> so the script goes on:
        <span className="mono bq-fix-code"> {fix.from} → <b>{fix.to}</b></span></span>
      <button type="button" className="btn xs primary" onClick={fix.apply}>Fix</button>
      {fix.again && <button type="button" className="btn xs" onClick={fix.again}>{fix.againLabel ?? "Fix & send again"}</button>}
    </div>
  );
}

type ResTab = "body" | "headers" | "cookies" | "tests" | "console" | "sent" | "compare";

const TIMING_ROWS: { k: Exclude<keyof BeeTimings, "total" | "reused">; label: string }[] = [
  { k: "prepare", label: "Prepare" }, { k: "socket", label: "Socket Initialization" }, { k: "dns", label: "DNS Lookup" },
  { k: "tcp", label: "TCP Handshake" }, { k: "tls", label: "SSL Handshake" }, { k: "wait", label: "Waiting (TTFB)" },
  { k: "download", label: "Download" }, { k: "process", label: "Process" },
];
const fmtMs2 = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v.toFixed(2)} ms`);

/** The response time; hovered, where it went — phase by phase on a timeline, like Postman's — and the client certificate,
 *  CA and proxy it went through. */
function ResponseTime({ res }: { res: BeeResponse }) {
  const [at, setAt] = useState<DOMRect>();
  const t = res.timings, via = res.via;
  const pop = !!(t || via);
  return (
    <>
      <span className={pop ? "bq-timing" : undefined} onMouseEnter={(e) => { if (pop) setAt(e.currentTarget.getBoundingClientRect()); }} onMouseLeave={() => setAt(undefined)}>{fmtMs(res.timeMs)}</span>
      {pop && at && createPortal(<TimingPop t={t} via={via} at={at} />, document.body)}
    </>
  );
}

function TimingPop({ t, via, at }: { t?: BeeTimings; via?: BeeVia; at: DOMRect }) {
  const sum = t ? TIMING_ROWS.reduce((a, r) => a + (t[r.k] || 0), 0) || 1 : 1;
  let from = 0;
  const left = Math.max(8, Math.min(at.right - 360, window.innerWidth - 368));
  return (
    <div className="bq-timing-pop" style={{ left, top: at.bottom + 6 }}>
      {t && <div className="bq-timing-h"><b>Response Time</b><span className="mono">{fmtMs2(t.total)}</span></div>}
      {t && TIMING_ROWS.map((r) => {
        const v = t[r.k] || 0, x = from;
        from += v;
        return (
          <div key={r.k} className={"bq-timing-r" + (v ? "" : " zero")}>
            <span className="bq-timing-l">{r.label}</span>
            <span className="bq-timing-bar">{v > 0 && <i className={"p-" + r.k} style={{ left: `${(x / sum) * 100}%`, width: `max(2px, ${(v / sum) * 100}%)` }} />}</span>
            <span className="mono bq-timing-v">{fmtMs2(v)}</span>
          </div>
        );
      })}
      {t?.reused && <div className="hint bq-timing-note">Connection reused — no DNS lookup, TCP or SSL handshake.</div>}
      {via && (
        <div className="bq-timing-via">
          {via.cert && <><span className="hint">Client certificate</span><span className="mono">{via.cert}</span></>}
          {via.ca && <><span className="hint">Trusted by CA</span><span className="mono">{via.ca}</span></>}
          {via.proxy && <><span className="hint">Proxy</span><span className="mono">{via.proxy}</span></>}
        </div>
      )}
    </div>
  );
}

/** A request's last run: status, time, size; body, headers, tests, console, what was sent.
 *  onExtract: a line for the request's After-the-response script (a field's right-click, Set as variable…).
 *  item: the saved request it's from — Save as example, Compare with… (US-P20.4.4).
 *  noChain: leaves out its when-run chain (a flow's panel lists its goes in Steps). */
export function ResponseView({ run, running, fix, tab: tab0, onExtract, item, noChain, max }: { run?: StepRun; running?: boolean; fix?: QuickFixUI; /** the tab it opens on */ tab?: ResTab; onExtract?(code: string): void; item?: BeeItem; noChain?: boolean; /** the request page's maximize: the response alone below the URL bar (US-P114.1.2) */ max?: { on: boolean; toggle(): void } }) {
  const [tab, setTab] = useState<ResTab>(tab0 ?? "body");
  const [cmp, setCmp] = useState<CompareWith>(); // what the Compare tab compares it with
  const [as, setAs] = useState<ShowAs>(); // unset: what suits the body
  const [filter, setFilter] = useState(""); // JSONPath on the Pretty view, kept from one response to the next
  const [pick, setPick] = useState<number>(); // a go of its when-run chain
  if (!run) {
    return (
      <div className="bq-res">
        <div className="bq-res-empty">{running ? <><span className="spinner" /> Sending…</> : <span>Send it (<kbd>{keyGlyph("mod+enter")}</kbd>) — the response shows here.</span>}</div>
      </div>
    );
  }
  const chain = noChain ? undefined : run.chain;
  run = (pick !== undefined && chain?.[pick]) || run; // the go picked in the chain, else the end result
  const res = run.res;
  const bad = run.tests.filter((t) => !t.ok).length;
  const answered = !!res && !running && (!!res.grpc || !res.error || !!res.status);
  const shown = (tab === "compare" && !(cmp && res)) || (tab === "cookies" && res?.grpc) ? "body" : tab;
  const cookies = res && !res.grpc ? responseCookies(res.headers).length : 0; // Set-Cookie only, read from the headers it has
  const at = (e: React.MouseEvent) => { const b = e.currentTarget.getBoundingClientRect(); return [b.left, b.bottom + 4] as const; };
  return (
    <div className="bq-res">
      <div className="bq-res-head">
        {running ? <span className="spinner xs" /> : res && (res.grpc || !res.error) ? <StatusChip status={res.status} text={res.statusText} grpc={res.grpc} /> : <StateDot state={run.state} />}
        {run.error && <span className="bq-err ellipsis" title={run.error}>{run.error}</span>}
        <span className="spacer" />
        {res && <span className="faint mono bq-res-meta"><ResponseTime res={res} /> · {fmtSize(res.size)}{res.truncated ? " · cut" : ""}</span>}
        {item && answered && <>
          <button type="button" className="btn ghost xs" title="Keep this response (status, headers, body) in the request — to compare with, and for an Assert step's “matches example”"
            onClick={(e) => void saveExample(item, res, ...at(e))}><Icon name="pin" size={11} />Save as example</button>
          <button type="button" className="btn ghost xs" title="Side by side with an example, a History entry or the send before"
            onClick={(e) => void compareMenu(item, ...at(e), (w) => { setCmp(w); setTab("compare"); })}><Icon name="columns" size={11} />Compare with…<Icon name="chevD" size={10} /></button>
        </>}
        {max && <button type="button" className={"btn ghost xs icon bq-res-maxbtn" + (max.on ? " on" : "")}
          title={max.on ? "Show the editor again (Esc)" : "Maximize the response: hide the editor to read it"} onClick={max.toggle}>
          <Icon name={max.on ? "minimize" : "maximize"} size={11} />
        </button>}
      </div>
      {fix && !running && <FixBar fix={fix} />}
      {chain && chain.length > 0 && (
        <div className="bq-chain">
          {chain.map((c, i) => (
            <button key={i} type="button" className={"bq-chain-go" + (pick === i ? " on" : "")} title="Show this go (click again for the end result)" onClick={() => setPick(pick === i ? undefined : i)}>
              {i > 0 && <span className="faint">→</span>}<StateDot state={c.state} /><span className="mono">{c.name}</span>{c.res && !c.res.error ? <span className="faint">· {c.res.status}</span> : null}
            </button>
          ))}
        </div>
      )}
      <Tabs<ResTab> value={shown} onChange={setTab} tabs={[
        { v: "sent", label: "Sent" },
        { v: "body", label: "Body" },
        { v: "headers", label: res?.grpc ? "Metadata" : "Headers", n: ((res?.headers.length ?? 0) + (res?.grpc ? (res.trailers?.length ?? 0) : 0)) || undefined },
        ...(res?.grpc ? [] : [{ v: "cookies" as const, label: "Cookies", n: cookies || undefined }]),
        { v: "tests", label: "Tests", n: run.tests.length ? `${run.tests.length - bad}/${run.tests.length}` : undefined, bad: bad > 0 },
        { v: "console", label: "Console", n: run.logs.length || undefined },
        ...(cmp && res ? [{ v: "compare" as const, label: "Compare" }] : []),
      ]} />
      <div className={"bq-res-body" + (shown === "body" ? " bq-res-body-content" : "")}>
        {shown === "body" && <BodyView run={run} as={as} onAs={setAs} filter={filter} onFilter={setFilter} onExtract={onExtract} />}
        {shown === "compare" && cmp && res && <CompareView was={cmp} now={res} item={item} onClose={() => { setCmp(undefined); setTab("body"); }} />}
        {shown === "headers" && <>
          {res?.grpc && <div className="bq-body-bar"><b>Initial metadata</b></div>}
          {res?.headers.length ? <Headers list={res.headers} /> : <div className="bq-none">{res?.grpc ? "No initial metadata." : "No headers."}</div>}
          {res?.grpc && <>
            <div className="bq-body-bar"><b>Trailers</b></div>
            {res.trailers?.length ? <Headers list={res.trailers} /> : <div className="bq-none">No trailers.</div>}
          </>}
        </>}
        {shown === "cookies" && <CookiesView headers={res?.headers ?? []} />}
        {shown === "tests" && <TestList tests={run.tests} />}
        {shown === "console" && (run.logs.length ? <pre className="bq-pre mono">{run.logs.join("\n")}</pre> : <div className="bq-none">Nothing logged — <span className="mono">console.log()</span> in a script shows here.</div>)}
        {shown === "sent" && <SentView run={run} />}
      </div>
    </div>
  );
}

function Headers({ list }: { list: { name: string; value: string }[] }) {
  return <table className="bq-htable"><tbody>{list.map((h, i) => <tr key={i}><td className="mono">{h.name}</td><td className="mono">{h.value}</td></tr>)}</tbody></table>;
}

/** The cookies the response sets (US-P114.2.1): its Set-Cookie headers read when the tab opens — no request, the
 *  jar untouched; filtered by name or value, each value a click to copy. */
function CookiesView({ headers }: { headers: { name: string; value: string }[] }) {
  const [q, setQ] = useState("");
  const all = useMemo(() => responseCookies(headers), [headers]);
  if (!all.length) return <div className="bq-none">No cookies.</div>;
  const list = filterCookies(all, q);
  return (
    <>
      <div className="bq-body-bar">
        <input className="input bq-cookie-q" value={q} spellCheck={false} placeholder="Filter by name or value" aria-label="Filter cookies" onChange={(e) => setQ(e.target.value)} />
        <span className="faint">{q.trim() ? `${list.length} of ${all.length}` : `${all.length} cookie${all.length === 1 ? "" : "s"}`}</span>
      </div>
      {list.length ? (
        <div className="bq-ctable-wrap">
          <table className="bq-htable bq-ctable">
            <thead><tr>{COOKIE_COLS.map((c) => <th key={c}>{c}</th>)}<th /></tr></thead>
            <tbody>{list.map((c, i) => (
              <tr key={i}>
                {cookieRow(c).map((v, j) => <td key={j} className={j < 5 ? "mono" : undefined}>{v}</td>)}
                <td><button type="button" className="btn ghost xs bq-cookie-copy" title={`Copy the value of ${c.name}`} onClick={() => void copy(c.value, `the value of ${c.name}`)}><Icon name="copy" size={11} />Copy</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <div className="bq-none">No cookie matches “{q.trim()}”.</div>}
    </>
  );
}

type ShowAs = "pretty" | "raw" | "preview";
interface ShowProps { as?: ShowAs; onAs(v: ShowAs): void; filter: string; onFilter(v: string): void; onExtract?(code: string): void }

function BodyView({ run, ...show }: { run: StepRun } & ShowProps) {
  const res = run.res;
  if (!res || (res.error && !res.status && !res.grpc)) {
    const url = run.req?.url;
    return (
      <div className="bq-none">
        {res?.error ? "No answer: " + res.error : "Nothing came back."}
        {res?.error && url && <div><button type="button" className="btn" style={{ marginTop: 10 }} title="Check DNS, the route, TCP, TLS and HTTP for this URL" onClick={() => useApp.getState().go({ kind: "net", target: url, goal: "full" })}><Icon name="route" size={12} />Diagnose the network</button></div>}
      </div>
    );
  }
  if (!res.body) return <div className="bq-none">Empty body.</div>;
  return <BodyShown res={res} {...show} />;
}

// Past this a body opens raw: its Pretty view (parsing all of it) is a click away.
const BIG_BODY = 1_000_000;
const varName = (p: PathKey[]) => stepName(String([...p].reverse().find((k) => typeof k === "string") ?? "value"));

/** A body as Pretty JSON (filtered by a JSONPath), Raw text, or a Preview (HTML in a sandbox, a PDF, an image). */
function BodyShown({ res, as: picked, onAs, filter, onFilter, onExtract }: { res: BeeResponse } & ShowProps) {
  const ct = res.grpc ? "application/json" : res.headers.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";
  const kind = previewKind(ct, res.body, res.base64);
  const jsonish = !res.base64 && !kind && (ct.includes("json") || /^\s*[[{]/.test(res.body.slice(0, 256)));
  const big = res.body.length > BIG_BODY;
  const as: ShowAs = picked === "preview" && kind ? "preview" : picked === "pretty" && jsonish ? "pretty" : picked === "raw" && !res.base64 ? "raw"
    : kind && (res.base64 || kind !== "html") ? "preview" : jsonish && !big ? "pretty" : "raw";
  const [external, setExternal] = useState(false);
  const [hist, setHist] = useState(filterHistory);
  const listId = useId();
  // Parsed once per body, and only for the Pretty view.
  const parsed = useMemo(() => {
    if (as !== "pretty") return undefined;
    try { return { v: JSON.parse(res.body) as unknown }; } catch { return null; }
  }, [res.body, as]);
  const full = useMemo(() => (parsed ? JSON.stringify(parsed.v, null, 2) : ""), [parsed]);
  const [applied, setApplied] = useState(filter);
  useEffect(() => {
    const t = setTimeout(() => setApplied(filter), filter.trim() ? 200 : 0);
    return () => clearTimeout(t);
  }, [filter]);
  const result = useMemo(() => {
    if (!parsed || !applied.trim()) return undefined;
    try { const r = jsonFilter(parsed.v, applied); return { ...r, text: r.count ? JSON.stringify(r.value, null, 2) ?? "" : "" }; }
    catch (e) { return { error: (e as Error).message }; }
  }, [parsed, applied]);

  if (res.base64 && !kind) return <div className="bq-none">Binary content — {fmtSize(res.size)}{ct ? ", " + ct : ""}.</div>;
  const pretty = as === "pretty" && !!parsed;
  const filtered = pretty && result && !("error" in result) ? result : undefined;
  const text = filtered ? filtered.text : pretty ? full : res.body;
  const keep = () => { if (filter.trim() && !pathError(filter)) setHist(keepFilter(filter)); };
  const options: { v: ShowAs; label: string; title?: string }[] = [
    ...(jsonish ? [{ v: "pretty" as const, label: "Pretty", title: big ? `${fmtSize(res.body.length)} — formatting it takes a moment` : undefined }] : []),
    ...(!res.base64 ? [{ v: "raw" as const, label: "Raw" }] : []),
    ...(kind ? [{ v: "preview" as const, label: "Preview" }] : []),
  ];
  const bar = <>
    {options.length > 1 && <Seg value={as} options={options} onChange={onAs} />}
    {pretty && <>
      <input className="input sm mono bq-jp" list={listId} value={filter} spellCheck={false} placeholder="$.data[*].id" aria-label="Filter with JSONPath"
        title={"Filter with JSONPath: $.items[*].name · $..id · $.items[?(@.price < 10)] · $['x-id']\n" + keyGlyph("enter") + " keeps it in the history · esc clears"}
        onChange={(e) => onFilter(e.target.value)} onBlur={keep}
        onKeyDown={(e) => { if (e.key === "Enter") keep(); if (e.key === "Escape" && filter) { e.stopPropagation(); onFilter(""); } }} />
      <datalist id={listId}>{hist.map((h) => <option key={h} value={h} />)}</datalist>
      {hist.length > 0 && <button type="button" className="btn ghost xs icon" title="Filters used before" aria-label="Filters used before"
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(r.left, r.bottom + 4, hist.map((h) => ({ label: h, run: () => onFilter(h) }))); }}><Icon name="history" size={11} /></button>}
      {result && <span className={"bq-jp-n" + ("error" in result || !result.count ? " bad" : "")} title={"error" in result ? result.error : undefined}>
        {"error" in result ? "Invalid path" : result.count ? `${result.count} match${result.count === 1 ? "" : "es"}` : "No match"}</span>}
    </>}
    {as === "raw" && jsonish && big && <span className="faint bq-jp-n" title="A large body opens raw; Pretty formats it">{fmtSize(res.body.length)}</span>}
    {as === "pretty" && parsed === null && <span className="faint bq-jp-n">Not valid JSON — shown raw</span>}
    {as === "preview" && kind === "html" && <label className="bq-check bq-jp-n" title="Images, styles and fonts from the web. Scripts never run in the preview.">
      <input type="checkbox" checked={external} onChange={(e) => setExternal(e.target.checked)} />Load from the web</label>}
    <span className="spacer" />
    {!res.base64 && <button type="button" className="btn ghost xs" aria-label="Copy" title="Copy the body" onClick={() => void copy(res.body, "the body")}><Icon name="copy" size={11} /><span className="bq-bar-l">Copy</span></button>}
  </>;
  if (as === "preview" && kind) {
    const mime = kind === "pdf" ? "application/pdf" : ct.split(";")[0].trim();
    return (
      <div className="bq-response-text bq-preview">
        <div className="bq-body-bar bq-response-toolbar">{bar}</div>
        {kind === "html"
          ? <HtmlPreview html={res.base64 ? new TextDecoder().decode(Uint8Array.from(atob(res.body), (c) => c.charCodeAt(0))) : res.body} base={res.url} external={external} />
          : <FilePreview body={res.body} base64={res.base64} type={mime} kind={kind} />}
      </div>
    );
  }
  // A field's right-click: its path (under the filter's place, when the filter names one), and a line to keep it.
  const context = jsonish ? (pos: number, x: number, y: number): MenuEntry[] | undefined => {
    const rel = pathAt(text, pos);
    if (!rel) return undefined;
    const base = !pretty || !applied.trim() ? [] : filtered?.at;
    if (!base) return [{ label: "Copy path", disabled: true, title: "Clear the filter (or filter to one place) to get a field's path", run() {} }];
    const p = [...base, ...rel], jp = toJsonPath(p), expr = "bee.response.json()" + toJsPath(p);
    const add = (fn: "vars" | "env", label: string) => () => void askText(x, y, label, "", varName(p)).then((n) => {
      if (n) onExtract?.(`bee.${fn}.set(${JSON.stringify(n)}, ${expr});`);
    });
    return [
      { label: "Copy path", title: jp, run: () => void copy(jp, jp) },
      ...(onExtract ? ["-" as const,
        { label: "Set as variable…", title: `bee.vars.set(name, ${expr}) in the After-the-response script — {{name}} in the next requests`, run: add("vars", "Variable name") },
        { label: "Save to environment…", title: `bee.env.set(name, ${expr}) in the After-the-response script — saved into the environment in use`, run: add("env", "Environment variable") },
      ] : []),
    ];
  } : undefined;
  return <ResponseText text={text} json={pretty} onContext={context} keepBar={pretty && !!filter.trim()}>{bar}</ResponseText>;
}

function SentView({ run }: { run: StepRun }) {
  const q = run.req;
  if (!q) return <div className="bq-none">It wasn't sent{run.error ? ": " + run.error : "."}</div>;
  return (
    <div className="bq-sent">
      <div className="bq-body-bar">
        <span className="mono ellipsis" title={q.grpc?.method}><b>{q.grpc ? "gRPC" : q.method}</b> {q.url}{q.grpc ? " · " + q.grpc.method : ""}</span>
        <span className="spacer" />
        {!q.grpc && <button type="button" className="btn ghost xs" onClick={() => void copy(toCurl(q), "as curl")}><Icon name="terminal" size={11} />Copy as curl</button>}
      </div>
      {run.missing?.length ? <div className="bq-warnline"><Icon name="alert" size={12} />Not defined, sent as typed: {run.missing.map((m) => `{{${m}}}`).join(", ")}</div> : null}
      <Headers list={q.headers ?? []} />
      {q.body && <pre className="bq-pre mono bq-sent-body">{q.body}</pre>}
    </div>
  );
}

/** A script step's last run: its output, tests and console. */
export function OutputView({ run, fix }: { run: StepRun; fix?: QuickFixUI }) {
  const text = run.output === undefined ? "" : typeof run.output === "string" ? run.output : JSON.stringify(run.output, null, 2);
  return (
    <div className="bq-res">
      <div className="bq-res-head">
        <StateDot state={run.state} />
        {run.error && <span className="bq-err ellipsis" title={run.error}>{run.error}</span>}
        <span className="spacer" />
        <span className="faint mono">{fmtMs(run.ms)}</span>
      </div>
      {fix && run.state !== "running" && <FixBar fix={fix} />}
      <div className="bq-res-body">
        <div className="bq-sub">Output</div>
        {text ? (typeof run.output === "string" ? <pre className="bq-pre mono">{text}</pre> : <JsonView text={text} />) : <div className="bq-none">No output.</div>}
        {run.tests.length > 0 && <><div className="bq-sub">Tests</div><TestList tests={run.tests} /></>}
        {run.logs.length > 0 && <><div className="bq-sub">Console</div><pre className="bq-pre mono">{run.logs.join("\n")}</pre></>}
      </div>
    </div>
  );
}

const REF = `bee.request            method, url, headers {…}, body — change it before sending
bee.response           status, statusText, headers {…}, body, timeMs, json(), text()
bee.request.grpc       method (gRPC only)
bee.response.grpc      code, name, message (gRPC only; OK = 0)
bee.response.trailers  trailing metadata {…}
bee.input              in a flow: what the step before gave (its JSON body or output)
bee.steps.<name>       earlier steps: status, headers, body, output
bee.vars.get/set(k, v) variables for this run — {{k}} in later requests
bee.env.get/set(k, v)  the environment in use — set() saves into it
bee.test(name, fn)     a test; bee.expect(x).toBe / toEqual / toContain / toHaveProperty …
bee.output = v         what this step hands on (or: return v)
console.log(…)         shows under Console
pm.*                   enough of Postman's API for imported scripts

No network, no DOM; a script stops after 5 seconds.`;

export function ScriptRef() {
  return (
    <details className="bq-ref">
      <summary>What scripts can use</summary>
      <pre className="mono">{REF}</pre>
    </details>
  );
}
