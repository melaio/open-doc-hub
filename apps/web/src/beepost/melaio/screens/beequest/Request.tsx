// Beequest › a request: method and URL (a curl command pasted there fills in
// everything), params, headers, body, auth, the scripts around it, settings —
// and its last response below. ⌘↵ sends.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { Icon } from "../../components/Icon";
import { Seg } from "../../components/ui";
import { Select } from "../../components/Select";
import { openFindPicker, openMenu, type FindRow } from "../../lib/menu";
import { dragX } from "../../lib/resize";
import { keyGlyph, useHotkey, withKey } from "../../lib/hotkeys";
import { api } from "../../lib/ipc";
import type { BeeItem, BeeResponse, BeepostLayout, PatchOf } from "../../lib/types";
import { METHODS, ancestors, bodyValue, effectiveAuth, fill, headerMap, literalVars, prettyJSON, reqOf, stepName, withVars, type BodyMode, type FormPart, type KV, type ReqData, type StreamCfg } from "../../lib/beequest/model";
import type { StepRun } from "../../lib/beequest/run";
import { parseCurl } from "../../lib/beequest/importers";
import { applyRaw, rawText } from "../../lib/beequest/raw";
import { CODE_LANGS, codeLabel, codePrefs, keepCodePrefs, toCode, type CodeLang, type CodePrefs, type CurlOpts } from "../../lib/beequest/codegen";
import { quickFix, scriptOf } from "../../lib/beequest/fixes";
import { folderSpace } from "../../lib/beequest/folders";
import { bounds, cssSize, dirOf, innerSize, moveLegacyLayout, px } from "../../lib/beequest/layout";
import { CompareView, type CompareWith } from "./Compare";
import { useApp } from "../../store/app";
import { envValuesNow, scopeNow, usedBy, useBee, type Repeater, type RepeaterSend, type ReqCmd, type ReqCmds } from "../../store/beequest";
import { CodeBox } from "./CodeBox";
import { Dialog } from "../ssh/parts";
import { AUTH_LABEL, AuthEditor } from "./Auth";
import { GraphQLBody } from "./GraphQL";
import { GrpcConfig } from "./Grpc";
import { grpcMethodReady } from "../../lib/beequest/grpc";
import { DataRows, DataRunDialog } from "./DataRun";
import { jsPath, leaves, preview, scriptSample, type Sample } from "../../lib/beequest/complete";
import { BulkRows, KVTable, NameField, ResponseView, ScriptRef, Tabs, Tip, VarInput, WhenRunBox, copy, isSecretVar, useRowSelection } from "./parts";
import { ConnectButton, SessionPanel } from "./Session";
import { VersionsDialog } from "./Versions";
import { useSessions } from "../../store/beesession";
type ReqTab = "params" | "headers" | "body" | "auth" | "scripts" | "settings" | "raw";
// The tab each of the last requests was on, so switching back (between open tabs too) finds it where it was (most recent last).
const TAB_MEMORY = 50;
const lastTabs = new Map<string, ReqTab>();
const rememberTab = (id: string, t: ReqTab) => {
  lastTabs.delete(id);
  lastTabs.set(id, t);
  while (lastTabs.size > TAB_MEMORY) lastTabs.delete(lastTabs.keys().next().value!);
};
const BODY_TIP: Partial<Record<BodyMode, string>> = {
  graphql: "The query, variables and selected operation are sent together as application/json. Variables support {{variables}} and JSON comments. Use POST to send a GraphQL body.",
  form: "Sent as application/x-www-form-urlencoded.",
  multipart: "Sent as multipart/form-data: each part a text or a file (its path — Pick…, or a {{variable}}). Content-Type, with its boundary, is set for you.",
  binary: "The file is the body, as it is. Content-Type comes from its extension — unless you set one in Headers.",
};

export const PRE_EXAMPLES = [
  { label: "Add a timestamp header", code: 'bee.request.headers["X-Timestamp"] = String(Date.now());' },
  { label: "Set a variable for {{…}}", code: 'bee.vars.set("orderId", "A-" + Math.floor(Math.random() * 10000));' },
  { label: "Change the JSON body", code: 'const body = JSON.parse(bee.request.body);\nbody.sentAt = new Date().toISOString();\nbee.request.body = JSON.stringify(body);' },
];
export const POST_EXAMPLES = [
  { label: "Test the status", code: 'bee.test("status is 200", () => bee.expect(bee.response.status).toBe(200));' },
  { label: "Test a field", code: 'bee.test("has an id", () => bee.expect(bee.response.json()).toHaveProperty("id"));' },
  { label: "Save a token to the environment", code: 'bee.env.set("token", bee.response.json().token);' },
  { label: "Keep a value for the next request", code: 'bee.vars.set("userId", bee.response.json().id);' },
  { label: "Transform the output", code: 'const { data } = bee.response.json();\nbee.output = data.map((u) => ({ id: u.id, email: u.email }));' },
];

export function ScriptField({ label, hint, value, onChange, examples, complete }: { label: string; hint: string; value: string; onChange(v: string): void; examples: { label: string; code: string }[]; complete?: () => Sample | undefined }) {
  return (
    <div className="bq-script">
      <div className="bq-script-head">
        <b>{label}</b><Tip text={hint} /><span className="spacer" />
        <button type="button" className="btn ghost xs" onClick={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          openMenu(b.left, b.bottom + 4, examples.map((x) => ({ label: x.label, run: () => onChange((value.trim() ? value.replace(/\s*$/, "\n\n") : "") + x.code) })));
        }}>Examples<Icon name="chevD" size={10} /></button>
      </div>
      <CodeBox lang="js" value={value} onChange={onChange} minH={130} complete={complete} placeholder="// JavaScript — bee.request, bee.response, bee.vars, bee.env, bee.test, bee.expect (type a dot for what's there)" />
    </div>
  );
}

const nameOf = (p: string[]) => stepName([...p].reverse().find((s) => !/^\d+$/.test(s)) ?? "value");

/** The last response's fields, each a click from a line in the After-the-response script: keep it (bee.vars / bee.env) or test it. */
function ResponseFields({ run, onAdd }: { run?: StepRun; onAdd(code: string): void }) {
  const [q, setQ] = useState("");
  const res = run?.res;
  if (!res || res.error || res.base64) return <div className="hint">Send it once — the response's fields show here, a click away from a line in the script.</div>;
  const body = bodyValue(res.body, res.grpc ? "application/json" : headerMap(res.headers)["content-type"]);
  const rows = [
    { label: res.grpc ? "grpc.code" : "status", expr: res.grpc ? "bee.response.grpc.code" : "bee.response.status", value: (res.grpc?.code ?? res.status) as unknown, name: "status" },
    ...(body !== null && typeof body === "object" ? leaves(body).map((l) => ({ label: "body." + l.path.join("."), expr: "bee.response.json()" + jsPath(l.path), value: l.value, name: nameOf(l.path) })) : []),
  ].slice(0, 80);
  const ql = q.trim().toLowerCase();
  const shown = ql ? rows.filter((r) => r.label.toLowerCase().includes(ql) || preview(r.value).toLowerCase().includes(ql)) : rows;
  const test = (r: (typeof rows)[number]) => {
    // A long string (a token) changes every time: test that it's there.
    if (typeof r.value === "string" && r.value.length > 40) return `bee.test(${JSON.stringify(r.label + " is set")}, () => bee.expect(typeof ${r.expr}).toBe("string"));`;
    const how = r.value !== null && typeof r.value === "object" ? "toEqual" : "toBe";
    return `bee.test(${JSON.stringify(`${r.label} is ${preview(r.value)}`)}, () => bee.expect(${r.expr}).${how}(${JSON.stringify(r.value) ?? "undefined"}));`;
  };
  return (
    <details className="bq-ref bq-lastrun" open>
      <summary>From the last response <Tip text="A click adds a line to the script above" /></summary>
      {rows.length >= 12 && <input className="input bq-field-q" value={q} placeholder="Filter…" spellCheck={false} onChange={(e) => setQ(e.target.value)} />}
      <div className="bq-fields">
        {shown.map((r) => (
          <div key={r.label} className="bq-field">
            <span className="mono ellipsis bq-grow" title={r.expr}>{r.label}</span>
            <span className="mono faint ellipsis bq-field-v" title={preview(r.value)}>{preview(r.value)}</span>
            <button type="button" className="btn ghost xs" title={`bee.vars.set("${r.name}", …) — {{${r.name}}} in the next requests`} onClick={() => onAdd(`bee.vars.set(${JSON.stringify(r.name)}, ${r.expr});`)}>vars</button>
            <button type="button" className="btn ghost xs" title={`bee.env.set("${r.name}", …) — saved into the environment`} onClick={() => onAdd(`bee.env.set(${JSON.stringify(r.name)}, ${r.expr});`)}>env</button>
            <button type="button" className="btn ghost xs" title="A test that it is this value" onClick={() => onAdd(test(r))}>test</button>
          </div>
        ))}
        {!shown.length && <div className="hint">Nothing matches.</div>}
      </div>
    </details>
  );
}

// The request page's layout, for every request, in Settings.beepost.layout (US-P114.1.3): null clears a field back to its default.
const saveLayout = (layout: PatchOf<BeepostLayout>) => void useApp.getState().saveSettings({ beepost: { layout } });
// What the old localStorage keys held goes to Settings once, the first time settings are in (US-P114.1.3/AC2).
const takeLegacyLayout = () => {
  try { void moveLegacyLayout(useApp.getState().settings?.beepost?.layout, localStorage, (layout) => useApp.getState().saveSettings({ beepost: { layout } })); } catch { /* private mode */ }
};
// Requests whose "Use variables" suggestion was waved off (this session).
const keptLiteral = new Set<string>();

/** The request as code, beside it: curl, fetch, axios, Python, Go or HTTPie (the language picked last), with the values written in
 *  (the environment, profile, session variables) or each variable read from the environment. Secrets are always read from the environment. */
// The code is shown highlighted, read-only (text can still be selected).
const READ_ONLY = [EditorState.readOnly.of(true), EditorView.editable.of(false)];
const CODE_MODE: Record<CodeLang, "sh" | "js" | "py" | "go"> = { curl: "sh", httpie: "sh", fetch: "js", axios: "js", python: "py", go: "go" };

function CodePanel({ id, r, onClose }: { id: string; r: ReqData; onClose(): void }) {
  const [pref, setPref] = useState(codePrefs);
  const [text, setText] = useState("");
  const [settings, setSettings] = useState(false);
  const envId = useBee((b) => b.envId), profiles = useBee((b) => b.profileOf), vars = useBee((b) => b.vars), items = useBee((b) => b.items), runs = useBee((b) => b.flowRuns);
  const key = JSON.stringify(r), curlKey = JSON.stringify(pref.curl);
  const pick = (p: Partial<CodePrefs>) => { const next = { ...pref, ...p }; setPref(next); keepCodePrefs(next); };
  useEffect(() => {
    let live = true;
    void (async () => {
      const scope = await scopeNow(undefined, id);
      if (live) setText(toCode(r, pref.lang, { fill: pref.fill, curl: pref.curl, scope, secret: isSecretVar }));
    })().catch((e: unknown) => { if (live) setText(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [key, id, pref.lang, pref.fill, curlKey, envId, profiles, vars, items, runs]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <aside className="bq-curl">
      <div className="bq-curl-head">
        <span className="bq-curl-title">Code snippet</span>
        <span className="spacer" />
        <button type="button" className="btn ghost xs icon" title="Close" onClick={onClose}><Icon name="x" size={11} /></button>
      </div>
      <div className="bq-curl-bar">
        <Select sm className="bq-code-lang" value={pref.lang} title="The language (the one picked last is kept)" onChange={(v) => pick({ lang: v as CodeLang })}
          options={CODE_LANGS.map((l) => ({ value: l.v, label: l.label }))} />
        <span className="spacer" />
        <Seg value={pref.fill ? "values" : "vars"} options={[{ v: "values", label: "Values", title: "The environment's values and the last flow run's steps written in (one with no value stays {{as written}}); secrets are still read from the environment" }, { v: "vars", label: "Variables", title: "Each {{variable}} read from an environment variable, its value now as the default (secrets have none)" }]} onChange={(v) => pick({ fill: v === "values" })} />
        {pref.lang === "curl" && <button type="button" className="btn ghost xs icon" title="Settings for curl" onClick={() => setSettings(true)}><Icon name="settings" size={12} /></button>}
        <button type="button" className="btn ghost xs icon" title="Copy it" onClick={() => void copy(text, "as " + codeLabel(pref.lang))}><Icon name="copy" size={12} /></button>
      </div>
      <div className="bq-curl-code"><CodeBox value={text} onChange={() => {}} lang={CODE_MODE[pref.lang]} minH={0} extensions={READ_ONLY} /></div>
      {settings && <CurlSettings o={pref.curl} onChange={(c) => pick({ curl: { ...pref.curl, ...c } })} onClose={() => setSettings(false)} />}
    </aside>
  );
}

const SetRow = ({ t, hint, children }: { t: string; hint: string; children: ReactNode }) => (
  <div className="bq-set-row"><div><div className="bq-set-t">{t}</div><div className="hint">{hint}</div></div>{children}</div>
);

/** curl's settings, as Postman has them: applied as they change, kept for every request. */
function CurlSettings({ o, onChange, onClose }: { o: CurlOpts; onChange(c: Partial<CurlOpts>): void; onClose(): void }) {
  const sw = (k: "multiline" | "long" | "follow" | "followMethod" | "trim" | "silent") =>
    <input type="checkbox" className="bq-switch" checked={o[k]} onChange={(e) => onChange({ [k]: e.target.checked } as Partial<CurlOpts>)} />;
  return (
    <Dialog plain className="bq-curl-dlg" title="Settings for curl" onClose={onClose} onSubmit={onClose} foot={<button type="submit" className="btn primary">Done</button>}>
      <SetRow t="Multiline snippet" hint="Split the command across lines">{sw("multiline")}</SetRow>
      {o.multiline && <SetRow t="Line continuation" hint="\ for macOS and Linux, ^ for Windows cmd, ` for PowerShell">
        <Select sm style={{ width: 120 }} value={o.cont} onChange={(v) => onChange({ cont: v as CurlOpts["cont"] })} options={[{ value: "\\", label: "\\" }, { value: "^", label: "^" }, { value: "`", label: "`" }]} />
      </SetRow>}
      <SetRow t="Long form options" hint="--header instead of -H, --request instead of -X…">{sw("long")}</SetRow>
      <SetRow t="Quote type" hint="Double quotes for Windows cmd, single quotes for the rest">
        <Select sm style={{ width: 120 }} value={o.quote} onChange={(v) => onChange({ quote: v as CurlOpts["quote"] })} options={[{ value: "single", label: "single" }, { value: "double", label: "double" }]} />
      </SetRow>
      <SetRow t="Request timeout (seconds)" hint="How long curl waits for a response — 0: the request's own (none if it has none)">
        <input type="number" className="input" min={0} style={{ width: 120 }} value={o.timeout} onChange={(e) => onChange({ timeout: Math.max(0, Number(e.target.value) || 0) })} />
      </SetRow>
      <SetRow t="Follow redirects" hint="Unless the request itself is set not to">{sw("follow")}</SetRow>
      {o.follow && <SetRow t="Follow with the original method" hint="A redirected POST stays a POST instead of curl's GET">{sw("followMethod")}</SetRow>}
      <SetRow t="Trim the body" hint="White space at the start and end of the body and of form fields taken out">{sw("trim")}</SetRow>
      <SetRow t="Silent mode" hint="No progress meter or error messages">{sw("silent")}</SetRow>
    </Dialog>
  );
}

/** Pick a file: its path. */
async function pickPath(): Promise<string | undefined> {
  try { return (await api.pickTextFiles())[0]; } catch (e) { useApp.getState().fail(e); return undefined; }
}

/** A multipart body's parts: a name and a text, or a file (its path — picked, or typed with {{variables}}). */
function PartsTable({ rows, onChange }: { rows: FormPart[]; onChange(rows: FormPart[]): void }) {
  const { picked, selecting, select, done, change, rowProps } = useRowSelection(rows, onChange);
  const list: FormPart[] = [...rows, { key: "", value: "" }];
  const put = (i: number, p: Partial<FormPart>) => {
    const next = list.map((r, j) => (j === i ? { ...r, ...p } : r));
    const last = next[next.length - 1];
    change(last.key || last.value || last.file ? next : next.slice(0, -1), true);
  };
  const pick = async (i: number) => { const p = await pickPath(); if (p) put(i, { value: p, file: true, ...(list[i].key ? {} : { key: "file" }) }); };
  return (
    <div className={"bq-kv" + (selecting ? " selecting" : "")}>
      {selecting && <BulkRows rows={rows} picked={picked} select={select} done={done} change={change} />}
      {list.map((r, i) => {
        const blank = i === list.length - 1;
        return (
          <div key={i} {...rowProps(i)} className={"bq-kv-row bq-part" + (r.off ? " off" : "") + (picked.includes(i) ? " bq-kv-picked" : "")}>
            {selecting && (blank ? <span /> : <input type="checkbox" aria-label={`Select part ${i + 1}`} checked={picked.includes(i)} onChange={() => select(picked.includes(i) ? picked.filter((j) => j !== i) : [...picked, i])} />)}
            <input type="checkbox" checked={!r.off} disabled={blank} title={r.off ? "Off — not sent" : "On"} onChange={(e) => put(i, { off: e.target.checked ? undefined : true })} />
            <input className="input mono" value={r.key} placeholder="name" spellCheck={false} onChange={(e) => put(i, { key: e.target.value })} />
            <Select value={r.file ? "file" : "text"} onChange={(v) => put(i, { file: v === "file" || undefined })}
              options={[{ value: "text", label: "Text" }, { value: "file", label: "File" }]} />
            {r.file
              ? <div className="bq-row bq-part-file"><VarInput value={r.value} placeholder="/path/to/file — or {{filePath}}" onChange={(value) => put(i, { value })} /><button type="button" className="btn ghost xs" onClick={() => void pick(i)}>Pick…</button></div>
              : <VarInput value={r.value} placeholder="value or {{variable}}" onChange={(value) => put(i, { value })} />}
            {blank ? <span /> : <button type="button" className="btn ghost xs icon" title="Remove" onClick={() => change(rows.filter((_, j) => j !== i))}><Icon name="x" size={11} /></button>}
          </div>
        );
      })}
    </div>
  );
}

/** A file sent as the body: its path — picked, or typed with {{variables}}. */
function FileField({ value, onChange }: { value: string; onChange(v: string): void }) {
  return (
    <div className="bq-row bq-part-file">
      <VarInput value={value} placeholder="/path/to/file — or {{filePath}}" onChange={onChange} />
      <button type="button" className="btn sm" onClick={() => void pickPath().then((p) => { if (p) onChange(p); })}><Icon name="file" size={12} />Pick a file…</button>
    </div>
  );
}

/** A WebSocket's messages (sent once it's open), and how long a stream — WebSocket, SSE — is listened to. */
function StreamBox({ r, onChange }: { r: ReqData; onChange(s: StreamCfg): void }) {
  const s = r.stream ?? {};
  const put = (p: Partial<StreamCfg>) => onChange({ ...s, ...p });
  const send = s.send ?? [];
  return (
    <div className="bq-body">
      {r.proto === "ws" && <>
        <span className="vault-lbl">Messages to send <Tip text="Sent one after another once it's open — {{variables}} work. Send listens for a while: what comes back is the response's body, a list, each message as JSON when it is JSON. Connect sends these first, then keeps it open to send any message from the session below." /></span>
        {send.map((m, i) => (
          <div key={i} className="bq-row bq-ws-msg">
            <span className="faint mono">{i + 1}</span>
            <div className="bq-grow"><CodeBox vars lang="json" value={m} minH={50} onChange={(v) => put({ send: send.map((x, j) => (j === i ? v : x)) })} placeholder='{ "type": "subscribe", "channel": "{{channel}}" }' /></div>
            <button type="button" className="btn ghost xs icon" title="Remove" onClick={() => put({ send: send.filter((_, j) => j !== i) })}><Icon name="x" size={11} /></button>
          </div>
        ))}
        <div className="bq-row"><button type="button" className="btn sm" onClick={() => put({ send: [...send, ""] })}><Icon name="plus" size={12} />Add message</button></div>
      </>}
      <div className="bq-grid2">
        <label className="f"><span className="vault-lbl">Listen for (s)</span><input type="number" className="input" min={1} max={600} value={s.waitMs ? s.waitMs / 1000 : ""} placeholder="5" onChange={(e) => put({ waitMs: Number(e.target.value) > 0 ? Math.round(Number(e.target.value) * 1000) : undefined })} /></label>
        <label className="f"><span className="vault-lbl">Stop after (messages)</span><input type="number" className="input" min={1} value={s.max ?? ""} placeholder="no limit" onChange={(e) => put({ max: Number(e.target.value) > 0 ? Math.round(Number(e.target.value)) : undefined })} /></label>
      </div>
      <label className="f"><span className="vault-lbl">Stop when one holds</span><VarInput value={s.until ?? ""} placeholder='"status":"done"' onChange={(until) => put({ until: until || undefined })} /></label>
    </div>
  );
}

/** A draft tab's sends (US-P35.1.3): the newest ones kept on the tab — pick two and compare them (AC2), or the
 *  newest with the answer the Browser pane captured (AC4). */
function SendsBar({ rep, run, onCompare }: { rep: Repeater; run?: StepRun; onCompare(was: CompareWith, now: BeeResponse): void }) {
  const [pick, setPick] = useState<string[]>([]);
  const clock = (at: number) => new Date(at).toLocaleTimeString();
  const two = pick.map((id) => rep.sends.find((s) => s.id === id)).filter((s): s is RepeaterSend => !!s);
  // The older of the two on the left, the newer on the right.
  const compareTwo = () => {
    if (two.length !== 2 || !two[0].run.res || !two[1].run.res) return;
    const [was, now] = [...two].sort((a, b) => a.at - b.at);
    onCompare({ label: `The send at ${clock(was.at)}`, res: was.run.res! }, now.run.res!);
  };
  return (
    <div className="bq-row bq-sends">
      <span className="faint" title="Every send from this tab is kept here, the newest 50">Sends · {rep.sends.length}</span>
      {rep.sends.map((s) => (
        <button key={s.id} type="button" className={"btn xs" + (pick.includes(s.id) ? " primary" : " ghost")}
          title={`${new Date(s.at).toLocaleString()} — pick two sends to compare`}
          onClick={() => setPick((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id].slice(-2)))}>
          {clock(s.at)} · {s.run.res ? s.run.res.status || "no answer" : s.run.state}
        </button>
      ))}
      <span className="spacer" />
      {rep.captured && run?.res && <button type="button" className="btn sm ghost" title="This send against the answer the Browser pane captured for this request" onClick={() => onCompare(rep.captured!, run.res!)}>Compare with captured</button>}
      <button type="button" className="btn sm" disabled={two.length !== 2} title="The older send on the left, the newer on the right" onClick={compareTwo}>Compare 2 sends</button>
    </div>
  );
}

export function RequestPage({ item }: { item: BeeItem }) {
  const r = reqOf(item);
  // A draft tab (US-P35.1.3): its request and its sends live on the tab, not in a collection yet.
  const rep = useBee((b) => b.repeaters[item.id]);
  const [cmp, setCmp] = useState<{ was: CompareWith; now: BeeResponse }>();
  // A security finding's draft (US-P73.2.2/AC6) opens on Compare: the original's answer against the replay's.
  useEffect(() => {
    const now = rep?.sends[0]?.run.res;
    if (!rep?.compare || !rep.captured || !now) return;
    setCmp({ was: rep.captured, now });
    useBee.setState((b) => (b.repeaters[rep.id] ? { repeaters: { ...b.repeaters, [rep.id]: { ...b.repeaters[rep.id], compare: undefined } } } : {}));
  }, [rep]);
  const live = useBee((b) => b.results[item.id]);
  // A run with data: a row picked in its strip shows that row's response.
  const dataRun = useBee((b) => b.dataRuns[item.id]);
  const [dataRow, setDataRow] = useState<number>();
  const run = (dataRow !== undefined ? dataRun?.rows[dataRow]?.run : undefined) ?? live;
  const running = useBee((b) => !!b.running[item.id]);
  // A WebSocket / SSE request's interactive session (US-P20.3.3): its log shows below, until Send shows the last response.
  const streaming = r.proto === "ws" || r.proto === "sse";
  const session = useSessions((x) => x.byItem[item.id]);
  const [pane, setPane] = useState<"session" | "response">("session");
  const showSession = streaming && !!session && pane === "session";
  const all = useBee((b) => b.items);
  const uses = usedBy(all, [item.id]); // "Used by": the flows whose steps send it (by id)
  const [withData, setWithData] = useState(false);
  const [versions, setVersions] = useState(false);
  // The layout comes from Settings.beepost.layout (US-P114.1.3): the direction, both sizes and Code snippet, for every request.
  const lay = useApp((s) => s.settings?.beepost?.layout);
  const settingsIn = useApp((s) => !!s.settings);
  useEffect(() => { if (settingsIn) takeLegacyLayout(); }, [settingsIn]);
  const showCurl = !!lay?.curl && r.proto !== "grpc";
  const toggleCurl = () => saveLayout({ curl: !showCurl || null });
  // The one-click layout: the request above the response, or the two side by side (kept for every request).
  const splitDir = dirOf(lay?.dir);
  // One way to pick it, for the titlebar button and the palette's layout commands alike (US-P114.3.2/AC3).
  const setDir = (v: "rows" | "cols") => saveLayout({ dir: v });
  const toggleSplitDir = () => setDir(splitDir === "rows" ? "cols" : "rows");
  // The response maximized (US-P114.1.2): only the view changes — the request, the sizes and the notebook file stay as they are (AC4).
  const [resMax, setResMax] = useState(false);
  useEffect(() => {
    if (!resMax) return;
    // Esc gives the editor back (AC2). Taken on the way down, before the app's own Esc (Back / close) leaves the page;
    // left alone while typing in a field, or when a dialog, menu or popover is open — Esc is theirs then.
    const shown = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].some((el) => el.offsetParent);
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || useApp.getState().dialog) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      if (shown(".menu, .popover, .launcher, .dialog")) return;
      e.preventDefault();
      e.stopPropagation();
      setResMax(false);
    };
    window.addEventListener("keydown", onEsc, true);
    return () => window.removeEventListener("keydown", onEsc, true);
  }, [resMax]);
  // Drag edges: between the editor and the response (its height above, its width beside), between the request and curl (curl's width).
  const mainRef = useRef<HTMLDivElement>(null), splitRef = useRef<HTMLDivElement>(null), editRef = useRef<HTMLDivElement>(null);
  // A size being dragged shows as it moves; Settings get it when the drag ends, and the saved value takes over.
  const [drag, setDrag] = useState<Pick<BeepostLayout, "editH" | "editW" | "curlW">>({});
  useEffect(() => setDrag({}), [lay]);
  const editH = drag.editH ?? lay?.editH, editW = drag.editW ?? lay?.editW, curlW = drag.curlW ?? lay?.curlW;
  // Dragging the edge moves the editor in the direction in use and stops at 220px for it, 280px for the response (AC4).
  const resizeEdit = (e: React.PointerEvent) => {
    const dir = splitDir;
    const { min, max } = bounds(innerSize(splitRef.current, dir));
    const start = dir === "cols" ? editRef.current?.offsetWidth ?? 0 : editRef.current?.offsetHeight ?? 0;
    let size = start;
    dragX(e, (d) => {
      size = Math.max(min, Math.min(max, start + d));
      setDrag(dir === "cols" ? { editW: size } : { editH: size });
    }, () => saveLayout(dir === "cols" ? { editW: px(size) ?? null } : { editH: px(size) ?? null }), dir === "cols" ? "x" : "y");
  };
  // Double-click: the direction's own default — 42% above the response, 50% beside it (AC3): its size leaves Settings.
  const resetEdit = () => saveLayout(splitDir === "cols" ? { editW: null } : { editH: null });
  const resizeCurl = (e: React.PointerEvent) => {
    const total = mainRef.current?.clientWidth ?? 0;
    const w0 = curlW ?? total - (splitRef.current?.offsetWidth ?? total) - 10, max = Math.max(200, total - 330);
    let w = w0;
    dragX(e, (dx) => { w = Math.max(200, Math.min(max, w0 - dx)); setDrag({ curlW: w }); }, () => saveLayout({ curlW: px(w) ?? null }));
  };
  // Redo the suggestion when the environment or its profile changes.
  const envItem = useBee((b) => b.items.find((i) => i.id === b.envId && i.kind === "env"));
  useBee((b) => b.profileOf);
  const vars = useBee((b) => b.vars);
  const [, bump] = useState(0);
  const [tab, pickTab] = useState<ReqTab>(() => {
    const t = lastTabs.get(item.id) ?? (r.proto === "grpc" ? "params" : r.body.mode !== "none" ? "body" : r.params.length ? "params" : "headers");
    rememberTab(item.id, t);
    return t;
  });
  // The Raw tab's text while it is being edited: kept as typed (the caret never jumps) and applied to the request
  // on every change; leaving the tab drops it, so coming back reads the request as it is now.
  const [rawDraft, setRawDraft] = useState<string>();
  // What the Raw tab showed when its draft began: a field still as shown keeps its {{variables}} when the text is written back.
  const [rawBase, setRawBase] = useState<string>();
  const setTab = (t: ReqTab) => { rememberTab(item.id, t); pickTab(t); if (t !== "raw") { setRawDraft(undefined); setRawBase(undefined); } };
  // The Raw tab as it opens: the request with its {{variables}} filled in from the environment and this session — the values
  // it has now. Auth and Content-Type are still added when it is sent.
  const rawShown = tab === "raw" ? rawText(r, (s) => fill(s, { vars, env: envValuesNow(), steps: {} })) : "";
  const set = (p: Partial<ReqData>) => useBee.getState().patch(item.id, { data: { ...r, ...p } });
  const setAuth = (p: Partial<ReqData["auth"]>) => set({ auth: { ...r.auth, ...p } });
  const setBody = (p: Partial<ReqData["body"]>) => set({ body: { ...r.body, ...p } });
  const addPost = (code: string) => { set({ post: (r.post.trim() ? r.post.replace(/\s*$/, "\n") : "") + code }); useApp.getState().notify("Added to the script"); };
  const methodReady = r.proto !== "grpc" || grpcMethodReady(r.grpc?.method);
  const send = () => {
    if (!methodReady) { setTab("params"); useApp.getState().notify("Choose a gRPC method before sending."); return; }
    setDataRow(undefined);
    setPane("response");
    setCmp(undefined); // the panel goes back to this send's response
    void useBee.getState().send(item.id);
  };
  const n = (l: KV[]) => l.filter((x) => !x.off && x.key.trim()).length || undefined;
  // Edits are held until saved: ⌘S (or Save) keeps them, Revert drops them; Send uses them as they stand.
  const held = useBee((b) => !!b.held[item.id]);
  const save = () => void useBee.getState().save(item.id);
  const askSave = () => void useBee.getState().askSaveDraft(item.id);
  // A New request never saved has nothing to write yet: its first Save asks a name and writes it (US-ONE.12.1).
  useHotkey((k, e) => {
    if (k !== "save" || useApp.getState().dialog) return;
    if (rep?.fresh) { e.preventDefault(); askSave(); return; }
    if (!held || rep) return;
    e.preventDefault(); save();
  });
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); send(); }
    else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
      if (rep?.fresh) { e.preventDefault(); askSave(); }
      else if (held && !rep) { e.preventDefault(); save(); }
    }
  };
  // A curl command pasted into the URL fills in the whole request.
  const pasteText = (t: string) => {
    if (!/^\s*curl\s/.test(t)) return false;
    try {
      const c = parseCurl(t);
      useBee.getState().patch(item.id, { data: c.data });
      useApp.getState().notify("Filled in from the curl command");
      setTab(c.data.body.mode !== "none" ? "body" : c.data.params.length ? "params" : "headers");
    } catch (x) { useApp.getState().fail(x); }
    return true;
  };
  const format = () => {
    const p = prettyJSON(r.body.text);
    if (p) setBody({ text: p }); else useApp.getState().notify("Not valid JSON yet — a {{variable}} outside quotes counts too.");
  };
  const hasAuthHeader = r.headers.some((h) => !h.off && h.key.trim().toLowerCase() === "authorization");
  // In a folder or collection: "Inherit" shows the auth it gives and where it's set (US-P20.3.1/AC2).
  const inherited = r.auth.type === "inherit" || ancestors(all, item).length ? effectiveAuth(all, item, { type: "inherit" }) : undefined;
  // A script that read a field of undefined: one click makes that chain optional (and sends again).
  const fix = (() => {
    const e = run?.error ? scriptOf(run.error) : undefined;
    if (!e || e.target === "step") return undefined;
    const target = e.target;
    const q = quickFix(e.message, r[target]);
    if (!q) return undefined;
    const apply = () => { set({ [target]: q.code } as Partial<ReqData>); useApp.getState().notify(`Fixed the script: ${q.to}`); };
    return { from: q.from, to: q.to, apply, again: () => { apply(); send(); } };
  })();
  // The environment's values typed in as is (an imported curl command): one click turns them into {{variables}}.
  const literal = envItem && !keptLiteral.has(item.id) ? literalVars(r, envValuesNow()) : [];
  const useVars = () => {
    useBee.getState().patch(item.id, { data: withVars(r, literal) });
    useApp.getState().notify(`Now using ${literal.map((f) => `{{${f.key}}}`).join(", ")}`);
  };
  const keepLiteral = () => { keptLiteral.add(item.id); bump((n) => n + 1); };
  // A draft is saved where it belongs (AC3): a collection or one of the requests' folders, picked by name. The folder of
  // the request opened last is offered as the default.
  const saveDraft = (e: React.MouseEvent<HTMLButtonElement>) => { const b = e.currentTarget.getBoundingClientRect(); saveDraftAt(b); };
  const saveDraftAt = (b: { left: number; bottom: number }) => {
    if (!rep) return;
    const boxes = all.filter((i) => i.kind === "collection" || (i.kind === "folder" && folderSpace(i) === "requests"));
    const path = (i: BeeItem) => ancestors(all, i).map((x) => x.name);
    const last = [...useBee.getState().tabs].reverse().find((t) => t !== item.id && all.some((i) => i.id === t && i.kind === "request" && i.parent));
    const preferred = last ? all.find((i) => i.id === last)?.parent : undefined;
    const rows: FindRow[] = [
      { label: "Top level", title: "Not in a collection", run: () => void useBee.getState().saveRepeater(item.id) },
      ...boxes.sort((x, y) => [...path(x), x.name].join("/").localeCompare([...path(y), y.name].join("/"))).map((i) => ({
        label: i.name, dir: path(i).join(" / ") || undefined, note: i.id === preferred ? "last used" : undefined,
        run: () => void useBee.getState().saveRepeater(item.id, i.id),
      })),
    ];
    openFindPicker(b.left, b.bottom + 4, "Save the draft in", rows, "Type a collection or folder name…");
  };
  // What the scripts' completions read: the last response and what was sent.
  const sample = () => scriptSample(run?.res, run?.req);
  // ⌘⇧P's Beepost commands (US-P114.3.2): what the titlebar does, on this request, read as it stands when the palette lists them.
  const saveNow = () => {
    if (rep?.fresh) askSave();
    else if (rep) { const b = document.querySelector(".bq-save-draft")?.getBoundingClientRect(); saveDraftAt(b ?? { left: 200, bottom: 80 }); }
    else if (held) save();
    else useApp.getState().notify("Nothing to save: the request is as saved");
  };
  const cmdRef = useRef<ReqCmd | undefined>(undefined);
  cmdRef.current = { name: item.name, dir: splitDir, code: r.proto !== "grpc" ? showCurl : undefined, send, save: saveNow, layout: setDir, toggleCode: toggleCurl };
  useEffect(() => {
    const cmds: ReqCmds = { id: item.id, now: () => cmdRef.current! };
    useBee.setState({ reqCmds: cmds });
    return () => { if (useBee.getState().reqCmds === cmds) useBee.setState({ reqCmds: undefined }); };
  }, [item.id]);
  return (
    <div className="bq-page" onKeyDown={onKey}>
      <div className="bq-titlebar">
        <NameField item={item} />
        {rep?.fresh && <>
          <span className="chip sm warn" title="Not saved yet: Send uses it as it stands; Save asks a name and writes it">Unsaved</span>
          <button type="button" className="btn sm" title={withKey("Save the request", "save")} onClick={askSave}><Icon name="check" size={12} />Save</button>
        </>}
        {rep && !rep.fresh && <span className="chip sm" title="A draft: not saved in a collection yet — save it, or close it and lose it">Draft</span>}
        {rep && !rep.fresh && <button type="button" className="btn ghost sm bq-save-draft" title="Save this draft as a request in a collection or folder" onClick={saveDraft}>Save…</button>}
        {!rep && held && <>
          <span className="chip sm warn" title="Edited and not saved: Send uses it as it stands; flows and the AI see the saved one">Unsaved</span>
          <button type="button" className="btn sm" title={withKey("Save the changes", "save")} onClick={save}><Icon name="check" size={12} />Save</button>
          <button type="button" className="btn ghost sm" title="Drop the changes: back to what was saved" onClick={() => useBee.getState().revert(item.id)}>Revert</button>
        </>}
        <span className="spacer" />
        {uses.length > 0 && (
          <button className="btn ghost sm bq-usedby" title="The flows whose steps send this request — pick one to open it at that step"
            onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); openMenu(b.left, b.bottom + 4, uses.flatMap((u) => u.steps.map((n) => ({ label: `${u.flow.name} › ${n.name}`, icon: "route", run: () => useBee.getState().showStep(u.flow.id, n.id) })))); }}>
            <Icon name="route" size={12} />Used by {uses.length} flow{uses.length === 1 ? "" : "s"}<Icon name="chevD" size={10} />
          </button>
        )}
        {!rep && <button className="btn ghost sm icon" title="Versions — what was saved, by whom (you, an AI), and Restore" onClick={() => setVersions(true)}><Icon name="history" size={13} /></button>}
        {!rep && <button className="btn ghost sm icon" title="Run with data — once per row of a CSV or JSON (one after another or in parallel)" onClick={() => setWithData(true)}><Icon name="database" size={13} /></button>}
        <button className="btn ghost sm icon bq-split-toggle" title={splitDir === "rows" ? "Show the request and the response side by side" : "Show the response below the request"} onClick={toggleSplitDir}><Icon name={splitDir === "rows" ? "columns" : "rows"} size={13} /></button>
        {r.proto !== "grpc" && <button className={"btn ghost sm icon" + (showCurl ? " on" : "")} title={showCurl ? "Hide the code" : "Show the request as code beside it: curl, fetch, axios, Python, Go or HTTPie"} onClick={toggleCurl}><Icon name="terminal" size={13} /></button>}
      </div>
      <div className="bq-urlbar">
        <Select className={"bq-method m-" + (r.proto === "grpc" ? "grpc" : r.proto === "ws" ? "ws" : r.method.toLowerCase())} value={r.proto === "grpc" ? "GRPC" : r.proto === "ws" ? "WS" : r.method} title={r.proto === "grpc" ? "A gRPC call using protobuf JSON" : r.proto === "ws" ? "A WebSocket: it sends its messages, then listens" : undefined}
          onChange={(v) => {
            if (v === "GRPC") { set({ proto: "grpc" }); setTab("params"); }
            else if (v === "WS") { set({ proto: "ws" }); if (tab === "raw") setTab("headers"); }
            else set({ method: v, proto: r.proto === "sse" ? "sse" : undefined });
          }}
          options={[...(METHODS.includes(r.method) ? METHODS : [r.method, ...METHODS]).map((m) => ({ value: m, label: m })), { value: "WS", label: "WS" }, { value: "GRPC", label: "gRPC" }]} />
        <div className="bq-url">
          <CodeBox singleLine expand vars value={r.url} autoFocus={!r.url} onChange={(url) => set({ url })} onEnter={send} onPasteText={pasteText}
            placeholder={r.proto === "grpc" ? "grpc://localhost:50051 — or grpcs://host:443" : r.proto === "ws" ? "wss://example.com/socket — {{variables}} work" : "https://api.example.com/users/{{userId}} — or paste a curl command"} />
        </div>
        {streaming && session && <button className={"btn ghost sm icon" + (showSession ? " on" : "")} title={showSession ? "Show the last response (of Send)" : "Show the session's log"} onClick={() => setPane(showSession ? "response" : "session")}><Icon name="rows" size={13} /></button>}
        {streaming && <ConnectButton item={item} kind={r.proto === "sse" ? "sse" : "ws"} onConnect={() => setPane("session")} />}
        {running
          ? <button className="btn" title="Cancel" onClick={() => useBee.getState().stop(item.id)}><Icon name="stop" size={12} /><span className="bq-btn-label">Cancel</span></button>
          : <button className="btn primary" disabled={!methodReady} onClick={send} title={methodReady ? "Send (" + keyGlyph("mod+enter") + ")" : "Choose a gRPC method first"}><Icon name="send" size={12} /><span className="bq-btn-label">Send</span></button>}
      </div>
      {rep && (!rep.fresh || rep.sends.length > 0) && <SendsBar rep={rep} run={run} onCompare={(was, now) => setCmp({ was, now })} />}
      <DataRows item={item} sel={dataRow} onPick={setDataRow} className="bq-data-strip" />
      {literal.length > 0 && (
        <div className="bq-suggest">
          <Icon name="bolt" size={12} />
          <span className="bq-grow">Values from <b>{envItem?.name}</b> are typed in as is: {literal.map((f) => <span key={f.key} className="chip sm mono">{`{{${f.key}}}`}</span>)}</span>
          <button type="button" className="btn xs primary" onClick={useVars}>Use variables</button>
          <button type="button" className="btn xs ghost" onClick={keepLiteral}>Keep as is</button>
        </div>
      )}
      {!resMax && <Tabs value={tab} onChange={setTab} tabs={[
        { v: "params", label: r.proto === "grpc" ? "gRPC" : "Params", n: r.proto === "grpc" ? undefined : n(r.params) },
        { v: "headers", label: r.proto === "grpc" ? "Metadata" : "Headers", n: n(r.headers) },
        r.proto === "ws" ? { v: "body", label: "Messages", n: r.stream?.send?.filter((x) => x.trim()).length || undefined } : { v: "body", label: "Body", n: r.proto === "grpc" ? "JSON" : r.body.mode !== "none" ? r.body.mode.toUpperCase() : undefined },
        { v: "auth", label: "Auth", n: r.auth.type !== "none" ? AUTH_LABEL[r.auth.type] : undefined },
        { v: "scripts", label: "Scripts", n: [r.pre, r.post].filter((s) => s.trim()).length || undefined },
        { v: "settings", label: "Settings", n: r.onWhen ? "⚡" : r.proto === "sse" ? "SSE" : undefined },
        ...(r.proto === "ws" || r.proto === "grpc" ? [] : [{ v: "raw" as const, label: "Raw" }]),
      ]} />}
      <div ref={mainRef} className={"bq-req-main" + (showCurl ? " with-curl" : "") + (resMax ? " res-max" : "")}
        style={showCurl && curlW ? { ["--bq-curl-w" as string]: `min(${curlW}px, calc(100% - 330px))` } : undefined}>
      <div ref={splitRef} className={"bq-split" + (splitDir === "cols" ? " cols" : "") + (r.proto === "grpc" && tab === "params" ? " bq-split-grpc" : "") + (resMax ? " res-max" : "")}
        style={splitDir === "cols" ? (editW ? { ["--bq-edit-w" as string]: cssSize("cols", editW) } : undefined) : editH ? { ["--bq-edit-h" as string]: cssSize("rows", editH) } : undefined}>
        <div ref={editRef} className="bq-edit">
          {tab === "params" && r.proto === "grpc" && <GrpcConfig key={item.id} request={r} value={r.grpc ?? { method: "" }} onChange={(grpc) => set({ grpc })} />}
          {tab === "params" && r.proto !== "grpc" && <>
            <KVTable vars rows={r.params} onChange={(params) => set({ params })} keyPh="name" valPh="value or {{variable}}" />
          </>}
          {tab === "headers" && <>
            <KVTable vars rows={r.headers} onChange={(headers) => set({ headers })} keyPh={r.proto === "grpc" ? "Metadata key" : "Header"} valPh="value or {{variable}}" />
            {r.proto === "grpc" && <div className="hint bq-hint"><Tip text="Auth adds authorization metadata. Binary metadata keys end in -bin and take base64 values. Leave out content-type, te and grpc-* keys; the transport supplies them.">Metadata and auth</Tip></div>}
          </>}
          {tab === "body" && r.proto === "ws" && <StreamBox r={r} onChange={(stream) => set({ stream })} />}
          {tab === "body" && r.proto === "grpc" && (
            <div className="bq-body">
              <div className="bq-row"><b>Protobuf JSON</b><button type="button" className="btn ghost xs" title="Format a single JSON message" onClick={format}>Format</button></div>
              <div className="hint">Unary and server-streaming methods take one JSON message. For client or bidirectional streaming, place JSON messages one after another. An empty body sends {}. Comments are removed; {"{{variables}}"} work.</div>
              <CodeBox vars lang="json" value={r.body.text} minH={160} onChange={(text) => setBody({ text })} placeholder={'{\n  "name": "{{name}}"\n}'} />
            </div>
          )}
          {tab === "body" && r.proto !== "ws" && r.proto !== "grpc" && (
            <div className="bq-body">
              <div className="bq-row">
                <Seg value={r.body.mode} options={[{ v: "none", label: "None" }, { v: "json", label: "JSON" }, { v: "graphql", label: "GraphQL" }, { v: "form", label: "Form" }, { v: "multipart", label: "Multipart" }, { v: "text", label: "Text" }, { v: "xml", label: "XML" }, { v: "binary", label: "File" }]} onChange={(mode) => set({ body: { ...r.body, mode }, ...(mode === "graphql" ? { method: "POST" } : {}) })} />
                {r.body.mode === "json" && <button type="button" className="btn ghost xs" onClick={format}>Format</button>}
                {r.body.mode !== "none" && <Tip text={BODY_TIP[r.body.mode] ?? '{{variables}} work here — a whole object too: "user": {{steps.me.body}}' + (r.body.mode === "json" ? "\n// comments are taken out before sending." : "")} />}
              </div>
              {r.body.mode === "graphql" ? <GraphQLBody body={r.body} request={r} itemId={item.id} onChange={setBody} />
                : r.body.mode === "form" ? <KVTable vars rows={r.body.form} onChange={(form) => setBody({ form })} />
                : r.body.mode === "multipart" ? <PartsTable rows={r.body.parts ?? []} onChange={(parts) => setBody({ parts })} />
                : r.body.mode === "binary" ? <FileField value={r.body.file ?? ""} onChange={(file) => setBody({ file: file || undefined })} />
                : r.body.mode !== "none" ? <CodeBox vars value={r.body.text} lang={r.body.mode} minH={160} onChange={(text) => setBody({ text })} placeholder={r.body.mode === "json" ? '{\n  "name": "{{name}}"\n}' : ""} />
                : null}
            </div>
          )}
          {tab === "auth" && <AuthEditor auth={r.auth} onChange={setAuth} inherited={inherited} hasAuthHeader={hasAuthHeader} />}
          {tab === "scripts" && (
            <div className="bq-scripts">
              <ScriptField label="Before sending" hint="change bee.request, set bee.vars" value={r.pre} onChange={(pre) => set({ pre })} examples={PRE_EXAMPLES} complete={sample} />
              <ScriptField label="After the response" hint="tests, transforms, values for the next requests" value={r.post} onChange={(post) => set({ post })} examples={r.proto === "grpc" ? POST_EXAMPLES.map((x, i) => i === 0 ? { label: "Test the gRPC status", code: 'bee.test("gRPC is OK", () => bee.expect(bee.response.grpc.code).toBe(0));' } : x) : POST_EXAMPLES} complete={sample} />
              <ResponseFields run={run} onAdd={addPost} />
              <ScriptRef />
            </div>
          )}
          {tab === "settings" && (
            <div className="bq-settings">
              <label className="f"><span className="vault-lbl">Timeout (seconds)</span><input className="input" type="number" min={1} max={600} value={r.timeoutMs ? r.timeoutMs / 1000 : ""} placeholder="30" onChange={(e) => set({ timeoutMs: e.target.value ? Math.round(Number(e.target.value) * 1000) : undefined })} /></label>
              {r.proto !== "grpc" && <label className="bq-check"><input type="checkbox" checked={!r.noRedirects} onChange={(e) => set({ noRedirects: !e.target.checked || undefined })} />Follow redirects</label>}
              <label className="bq-check"><input type="checkbox" checked={!!r.insecure} onChange={(e) => set({ insecure: e.target.checked || undefined })} />Accept any TLS certificate <Tip text="A dev server's self-signed one" /></label>
              {r.proto !== "grpc" && <label className="bq-check"><input type="checkbox" checked={!!r.noCookies} onChange={(e) => set({ noCookies: e.target.checked || undefined })} />Don't send cookies <Tip text={"The cookie jar of the environment and profile in use stays out of it: none of its cookies go, and what the response sets isn't kept. A Cookie header of its own still goes."} /></label>}
              {r.proto !== "ws" && r.proto !== "grpc" && <label className="bq-check"><input type="checkbox" checked={r.proto === "sse"} onChange={(e) => set({ proto: e.target.checked ? "sse" : undefined })} />Read the response as a stream of events (SSE) <Tip text="Server-Sent Events: it listens for a while, then the body is the events — a list of { event, id, data } (data as JSON when it is JSON)." /></label>}
              {r.proto === "sse" && <StreamBox r={r} onChange={(stream) => set({ stream })} />}
              <WhenRunBox value={r} targets={all.filter((i) => (i.kind === "request" && i.id !== item.id) || i.kind === "flow")} onChange={(p) => set(p)} />
            </div>
          )}
          {tab === "raw" && (
            <div className="bq-body">
              <CodeBox vars value={rawDraft ?? rawShown} minH={220} lang="text"
                placeholder={'GET https://api.example.com/users HTTP/1.1\nAccept: application/json\n\n'}
                onChange={(text) => { const base = rawBase ?? rawShown; setRawBase(base); setRawDraft(text); set(applyRaw(r, text, base)); }} />
              <div className="hint bq-hint"><Tip text="The request line, the headers and the body as one text, with {{variables}} filled in to the values they have now; Params, Headers and Body follow. Only what you edit is written back — a field left as shown keeps its variables. Auth and Content-Type are added when it is sent.">The whole request</Tip></div>
            </div>
          )}
        </div>
        <div className="bq-panel-rz" title="Drag to resize · double-click to reset" onPointerDown={resizeEdit} onDoubleClick={resetEdit} />
        {showSession ? <SessionPanel item={item} r={r} />
          : cmp ? <div className="bq-res"><div className="bq-res-body"><CompareView was={cmp.was} now={cmp.now} item={item} onClose={() => setCmp(undefined)} /></div></div>
          : <ResponseView run={run} running={running} fix={fix} onExtract={addPost} item={item} max={{ on: resMax, toggle: () => setResMax((v) => !v) }} />}
      </div>
      {showCurl && <div className="bq-col-rz" title="Drag to resize · double-click to reset" onPointerDown={resizeCurl} onDoubleClick={() => saveLayout({ curlW: null })} />}
      {showCurl && <CodePanel id={item.id} r={r} onClose={toggleCurl} />}
      </div>
      {withData && <DataRunDialog item={item} onClose={() => setWithData(false)} />}
      {versions && <VersionsDialog item={item} onClose={() => setVersions(false)} />}
    </div>
  );
}
