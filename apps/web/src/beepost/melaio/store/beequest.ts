// Hub stand-in for Melaio's Beepost store (melaio-one/frontend/src/store/beequest.ts): the same useBee the copied
// Request and Flow screens read, backed by the hub. Items are the collection's notebooks (id repo:<file>, as Melaio
// names repo notebooks), saved through API-NOTEBOOK-SAVE; a send or a flow runs on the hub (API-RUN-START), where the
// environment's secret values are put in and masked again, so none ever reaches the browser. A request's edits wait
// for Save (as in Melaio); a flow's and an environment's are saved half a second after the last one, when the role
// allows it (editor; HUB_ENV_SETUP_ROLE for an environment), else they stay on this page. Desktop-only features (runs
// with data, pause, versions, draft repeaters, the Vault) say so.
import { create } from "zustand";
import { editBeepostData, editName, fileOfItem, itemIdOf, notebookItem, notebookOf } from "@beepost-hub/format";
import * as hubApi from "../../../api";
import type { BeeHistoryEntry, BeeItem, BeeResponse } from "../lib/types";
import { envOf, flowOf, stepOf, type FlowNode, type ReqData, type Scope } from "../lib/beequest/model";
import type { StepRun, StepState } from "../lib/beequest/run";
import type { VarInfo } from "../lib/beequest/cmvars";
import { localValue, rowOf, stepVar } from "../lib/beequest/varhome";
import type { SaveWrite } from "../lib/beequest/save";
import { SECRETISH, putVars, type DataOpts, type DataRun, type DataSet } from "../lib/beequest/data";
import type { SplitDir } from "../lib/beequest/layout";
import { errMsg, isCancelled } from "../lib/ipc";
import { useApp } from "./app";

export { SECRETISH };

/** What the command palette can do to the request on screen (kept for the copied screens; the hub has no palette). */
export interface ReqCmd { name: string; dir: SplitDir; code?: boolean; send(): void; save(): void; layout(dir: SplitDir): void; toggleCode(): void }
export interface ReqCmds { id: string; now(): ReqCmd }
export interface RepeaterSend { id: string; at: number; run: StepRun }
export interface Repeater { id: string; name: string; req: ReqData; sends: RepeaterSend[]; captured?: { label: string; res: BeeResponse }; compare?: boolean; fresh?: boolean }
/** A finished run of a flow, as the Last run panel lists it. */
export interface PastRun { id: string; at: number; title: string; state: StepState; steps: Record<string, StepRun> }
export interface RunAs { profile?: string; vars?: Record<string, string> }
/** A Visualize step opened big (host/Alerts.tsx shows the first); a pausing one holds its run until resolve. */
export interface FlowAlert { flow: string; step: string; message: string; data: unknown; pause: boolean; viewer?: string; text?: string; markdown?: boolean; resolve(goOn: boolean): void }
/** A flow and its steps that send a request (or run it, or a flow). */
export interface UseOf { flow: BeeItem; steps: FlowNode[] }

/** The collection the store works on, and what the user may write there. */
export interface HubAt { ws: string; col: string; canSave: boolean; canSetupEnv: boolean; envRole: string }

interface BeeState {
  items: BeeItem[];
  loaded: boolean;
  /** The request on screen (the hover card reads its flows' last run). */
  current?: string;
  reqCmds?: ReqCmds;
  tabs: string[];
  dirty: Record<string, boolean>;
  held: Record<string, boolean>;
  focusStep?: { flow: string; step: string; at: number };
  envId?: string;
  profileOf: Record<string, string>;
  vars: Record<string, unknown>;
  results: Record<string, StepRun>;
  prev: Record<string, StepRun>;
  flowRuns: Record<string, Record<string, StepRun>>;
  flowHist: Record<string, PastRun[]>;
  running: Record<string, boolean>;
  paused: Record<string, boolean>;
  dataRuns: Record<string, DataRun>;
  saveWrites: Record<string, SaveWrite>;
  repeaters: Record<string, Repeater>;
  history: BeeHistoryEntry[];
  alerts: FlowAlert[];
  /** Closes the alert on screen (all: every one) — goOn: Resume, else Stop. */
  closeAlert(goOn: boolean, all?: boolean): void;
  load(): Promise<void>;
  setCurrent(id?: string): void;
  itemOf(id: string): BeeItem | undefined;
  patch(id: string, p: Partial<Pick<BeeItem, "name" | "parent" | "pos" | "data">>): void;
  save(id: string): Promise<void>;
  revert(id: string): void;
  flush(): Promise<void>;
  setEnv(id?: string): void;
  setProfile(envId: string, profileId?: string): void;
  clearVars(): void;
  send(id: string, as?: RunAs, data?: unknown): Promise<void>;
  runFlow(id: string, as?: RunAs): Promise<void>;
  stop(id: string): void;
  pause(id: string): void;
  resume(id: string): void;
  clearHist(flowId: string): void;
  showStep(flow: string, step: string): void;
  duplicate(id: string, opts?: { values?: boolean; name?: string }): Promise<void>;
  restoreVersion(id: string, versionId: string): Promise<boolean>;
  askSaveDraft(id: string, close?: boolean): Promise<void>;
  saveRepeater(id: string, parent?: string): Promise<BeeItem | undefined>;
  runData(id: string, data: DataSet, opts: DataOpts, only?: number[]): Promise<void>;
  loadData(id: string, data: DataSet, opts: DataOpts): void;
  rowsToProfiles(data: DataSet, nameCol?: string, envId?: string): number;
  clearDataRun(id: string): void;
}

let hub: HubAt | undefined;
/** Each item as last loaded or saved: what Revert goes back to. */
const saved = new Map<string, BeeItem>();
/** Each notebook's version (If-Match of its next save). */
const versions = new Map<string, string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const controllers = new Map<string, AbortController>();

const envKey = (at: HubAt) => `beepost-hub:env:${at.ws}/${at.col}`;
const PROFILE_KEY = "beepost-hub:profiles";
const readJson = <T,>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) || "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
};
const keep = (key: string, value: unknown) => {
  try {
    if (value === undefined || value === "") localStorage.removeItem(key);
    else localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
  } catch {
    // private mode: kept for this page only
  }
};

const notHere = (what: string) => useApp.getState().notify(`${what} needs Melaio: the hub doesn't do it yet`);
const fail = (e: unknown) => useApp.getState().fail(e);

function fileOf(id: string): string {
  const f = fileOfItem(id);
  if (!f) throw new Error(`${id} isn't a notebook of this collection`);
  return f;
}

const canWrite = (it: BeeItem): boolean => !!hub && (it.kind === "env" ? hub.canSetupEnv : hub.canSave);
const whyNot = (it: BeeItem): string =>
  it.kind === "env" ? `Setting up an environment needs the ${hub?.envRole ?? "editor"} role` : "Saving needs the editor role";

/** The item written to its notebook: a request or a flow as a whole notebook (doc, tests and name included); an
 *  environment's data and name only, so the hub moves its secret values to its store and keeps the rest as it is. */
async function write(id: string): Promise<void> {
  const at = hub;
  const it = useBee.getState().items.find((i) => i.id === id);
  if (!at || !it) return;
  if (!canWrite(it)) throw new Error(whyNot(it));
  const file = fileOf(id);
  let next: string;
  if (it.kind === "env") {
    const { text } = await hubApi.getNotebookText(at.ws, at.col, file);
    next = editName(editBeepostData(text, () => ({ ...((it.data ?? {}) as Record<string, unknown>) })), it.name);
  } else {
    next = JSON.stringify(notebookOf(it), null, 2) + "\n";
  }
  try {
    const out = await hubApi.saveNotebook(at.ws, at.col, file, next, versions.get(id) ?? "");
    versions.set(id, out.version);
  } catch (e) {
    if (e instanceof hubApi.ApiError && e.status === 409) throw new Error(`Someone saved “${it.name}” since you opened it: reload to get their change`);
    throw e;
  }
  let now: BeeItem = it;
  if (it.kind === "env") {
    // The hub took the secret values out of the file: read it back as it keeps it.
    const nb = await hubApi.getNotebook(at.ws, at.col, file);
    versions.set(id, nb.version);
    now = notebookItem(nb.notebook, id) as BeeItem;
  }
  saved.set(id, now);
  useBee.setState((s) => ({
    items: s.items.map((i) => (i.id === id ? now : i)),
    held: { ...s.held, [id]: false },
    dirty: { ...s.dirty, [id]: false },
  }));
}

/** A run on the hub: the item's notebook with the environment and profile in use (or `profile`). */
function runOnHub(id: string, profile: string | undefined, request: Partial<hubApi.Workspace> | Record<string, unknown> | undefined, signal: AbortSignal) {
  const at = hub;
  if (!at) throw new Error("Beepost isn't connected to a collection");
  const S = useBee.getState();
  const env = S.envId && S.items.some((i) => i.id === S.envId && i.kind === "env") ? fileOfItem(S.envId) : undefined;
  const pid = profile ?? (S.envId ? S.profileOf[S.envId] : undefined);
  return hubApi.runNotebook(at.ws, at.col, {
    notebook: fileOf(id),
    ...(env ? { env } : {}),
    ...(env && pid ? { profile: pid } : {}),
    // Melaio's ReqData and the hub's differ in type only; the hub takes the request fields it knows (API-RUN-START).
    ...(request ? { request: request as unknown as NonNullable<Parameters<typeof hubApi.runNotebook>[2]["request"]> } : {}),
  }, signal);
}

const failedStep = (id: string, name: string, error: string): StepRun => ({ id, name, state: "failed", tests: [], logs: [], error });

function profileName(envId?: string, profileId?: string): string | undefined {
  const env = useBee.getState().items.find((i) => i.id === envId && i.kind === "env");
  return profileId && env ? envOf(env).profiles?.find((p) => p.id === profileId)?.name : undefined;
}

function keepPast(flowId: string, title: string, seen: Record<string, StepRun>, stopped: boolean) {
  const steps = Object.fromEntries(Object.entries(seen).filter(([, s]) => s.state !== "running"));
  const all = Object.values(steps);
  if (!all.length) return;
  const state: StepState = all.some((s) => s.state === "failed") ? "failed" : stopped ? "skipped" : "ok";
  const run: PastRun = { id: Math.random().toString(36).slice(2, 10), at: Date.now(), title, state, steps };
  useBee.setState((s) => ({ flowHist: { ...s.flowHist, [flowId]: [run, ...(s.flowHist[flowId] ?? [])] } }));
}

export const useBee = create<BeeState>((set, get) => ({
  items: [], loaded: false, tabs: [], dirty: {}, held: {}, profileOf: readJson<Record<string, string>>(PROFILE_KEY, {}), vars: {},
  results: {}, prev: {}, flowRuns: {}, flowHist: {}, running: {}, paused: {}, dataRuns: {}, saveWrites: {}, repeaters: {}, history: [], alerts: [],

  closeAlert(goOn, all) {
    const now = get().alerts;
    const gone = all ? now : now.slice(0, 1);
    for (const a of gone) a.resolve(goOn);
    set({ alerts: all ? [] : now.slice(1) });
  },

  async load() {
    const at = hub;
    if (!at) return;
    const list = await hubApi.listNotebooks(at.ws, at.col);
    const loaded = await Promise.all(list.map(async (n) => {
      const id = itemIdOf(n.file);
      try {
        const nb = await hubApi.getNotebook(at.ws, at.col, n.file);
        versions.set(id, nb.version);
        const it = notebookItem(nb.notebook, id) as BeeItem;
        saved.set(id, it);
        return it;
      } catch {
        return undefined; // not readable now: left out
      }
    }));
    if (hub !== at) return;
    // An item with edits not saved yet keeps them.
    set((s) => ({ loaded: true, items: loaded.filter((x): x is BeeItem => !!x).map((it) => (s.held[it.id] || s.dirty[it.id] ? s.items.find((x) => x.id === it.id) ?? it : it)) }));
  },

  setCurrent: (id) => set({ current: id }),
  itemOf: (id) => get().items.find((i) => i.id === id),

  patch(id, p) {
    set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...p } : i)) }));
    const it = get().items.find((i) => i.id === id);
    if (!it) return;
    if (it.kind === "request" || !canWrite(it)) {
      set((s) => ({ held: { ...s.held, [id]: true } }));
      return;
    }
    set((s) => ({ dirty: { ...s.dirty, [id]: true } }));
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      void write(id).catch(fail);
    }, 500));
  },

  async save(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const it = get().items.find((i) => i.id === id);
    if (!it) return;
    if (!canWrite(it)) {
      useApp.getState().notify(`${whyNot(it)}: your changes stay on this page`);
      return;
    }
    try {
      await write(id);
    } catch (e) {
      fail(e);
    }
  },

  revert(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const was = saved.get(id);
    if (!was) return;
    set((s) => ({ items: s.items.map((i) => (i.id === id ? was : i)), held: { ...s.held, [id]: false }, dirty: { ...s.dirty, [id]: false } }));
  },

  async flush() {
    const ids = [...timers.keys()];
    for (const id of ids) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    }
    for (const id of ids) await write(id).catch(fail);
  },

  setEnv(id) {
    set({ envId: id });
    if (hub) keep(envKey(hub), id ? fileOfItem(id) : undefined);
  },

  setProfile(envId, profileId) {
    const profileOf = { ...get().profileOf };
    if (profileId) profileOf[envId] = profileId;
    else delete profileOf[envId];
    set({ profileOf });
    keep(PROFILE_KEY, profileOf);
  },

  clearVars: () => set({ vars: {} }),

  async send(id, as, data) {
    const it = get().itemOf(id);
    if (!it) return;
    controllers.get(id)?.abort();
    const ctl = new AbortController();
    controllers.set(id, ctl);
    set((s) => ({ running: { ...s.running, [id]: true } }));
    let step: StepRun;
    try {
      // The request as it stands on screen: its unsaved edits run too (the hub takes only its request fields).
      const draft = (data ?? (get().held[id] ? it.data : undefined)) as Record<string, unknown> | undefined;
      const r = await runOnHub(id, as?.profile, draft, ctl.signal);
      step = (r.steps[0] as unknown as StepRun | undefined) ?? failedStep(id, it.name, r.error ?? "Nothing ran");
    } catch (e) {
      step = failedStep(id, it.name, isCancelled(e) || ctl.signal.aborted ? "Stopped" : errMsg(e));
    } finally {
      if (controllers.get(id) === ctl) controllers.delete(id);
    }
    set((s) => ({
      prev: s.results[id] ? { ...s.prev, [id]: s.results[id] } : s.prev,
      results: { ...s.results, [id]: step },
      running: { ...s.running, [id]: false },
    }));
  },

  async runFlow(id, as) {
    const it = get().itemOf(id);
    if (!it) return;
    await get().flush();
    if (get().held[id]) useApp.getState().notify(`Runs “${it.name}” as saved: your changes to it aren't saved`);
    controllers.get(id)?.abort();
    const ctl = new AbortController();
    controllers.set(id, ctl);
    set((s) => ({ running: { ...s.running, [id]: true }, flowRuns: { ...s.flowRuns, [id]: {} } }));
    let steps: Record<string, StepRun> = {};
    try {
      const r = await runOnHub(id, as?.profile, undefined, ctl.signal);
      steps = Object.fromEntries((r.steps as unknown as StepRun[]).map((s) => [s.id, s]));
      if (r.error && !r.steps.length) fail(new Error(r.error));
    } catch (e) {
      if (!isCancelled(e) && !ctl.signal.aborted) fail(e);
    } finally {
      if (controllers.get(id) === ctl) controllers.delete(id);
    }
    set((s) => ({ flowRuns: { ...s.flowRuns, [id]: steps }, running: { ...s.running, [id]: false } }));
    const S = get();
    keepPast(id, profileName(S.envId, as?.profile ?? (S.envId ? S.profileOf[S.envId] : undefined)) ?? "Run", steps, ctl.signal.aborted);
  },

  stop: (id) => controllers.get(id)?.abort(),
  pause: () => notHere("Pausing a run"),
  resume: () => undefined,
  clearHist: (flowId) => set((s) => ({ flowHist: { ...s.flowHist, [flowId]: [] } })),

  showStep(flow, step) {
    set({ focusStep: { flow, step, at: Date.now() } });
    useApp.getState().go({ kind: "beepost", item: flow });
  },

  duplicate: async () => notHere("Duplicating"),
  restoreVersion: async () => {
    notHere("Versions");
    return false;
  },
  askSaveDraft: (id) => get().save(id),
  saveRepeater: async () => {
    notHere("A draft request");
    return undefined;
  },
  runData: async () => notHere("A run with data"),
  loadData: () => notHere("A run with data"),
  rowsToProfiles: () => {
    throw new Error("Rows as profiles needs Melaio");
  },
  clearDataRun: (id) => set((s) => {
    const dataRuns = { ...s.dataRuns };
    delete dataRuns[id];
    return { dataRuns };
  }),
}));

/** Points the store at a collection (SCR-BEEPOST-TOOL): its notebooks loaded, its environment in use restored. */
export function connectHub(at: HubAt): Promise<void> {
  const same = hub && hub.ws === at.ws && hub.col === at.col;
  hub = at;
  if (!same) {
    saved.clear();
    versions.clear();
    const env = readJson<string | null>(envKey(at), null);
    let envId: string | undefined;
    try {
      envId = typeof env === "string" && env ? itemIdOf(env) : undefined;
    } catch {
      envId = undefined;
    }
    useBee.setState({ items: [], loaded: false, held: {}, dirty: {}, results: {}, prev: {}, flowRuns: {}, flowHist: {}, running: {}, envId });
  }
  return useBee.getState().load();
}

// ---------- used by ----------

/** The flows whose steps send any of ids. Flows among ids are left out. */
export function usedBy(items: BeeItem[], ids: Iterable<string>): UseOf[] {
  const want = new Set(ids);
  const out: UseOf[] = [];
  for (const f of items) {
    if (f.kind !== "flow" || want.has(f.id)) continue;
    const steps = flowOf(f).nodes.filter((n) => [n.ref, n.flowRef, n.onRun].some((x) => !!x && want.has(x)));
    if (steps.length) out.push({ flow: f, steps });
  }
  return out;
}

// ---------- variables ----------

/** The hub keeps no Vault in the browser: nothing to forget. */
export const forgetVaultVars = (): void => undefined;

/** The variables of an environment: its own, then its profile's (profileId; unset = the one in use). A secret's
 *  value is empty here: the hub puts it in when it runs. */
export async function envScope(envId = useBee.getState().envId, profileId?: string): Promise<{ env: Record<string, string>; secrets: string[] }> {
  const S = useBee.getState();
  const it = S.items.find((i) => i.id === envId && i.kind === "env");
  const env: Record<string, string> = {};
  const secrets: string[] = [];
  if (!it) return { env, secrets };
  const d = envOf(it);
  putVars(d.vars, env, secrets);
  const pid = profileId ?? S.profileOf[it.id];
  const p = pid ? d.profiles?.find((x) => x.id === pid) : undefined;
  if (p) putVars(p.vars, env, secrets);
  return { env, secrets };
}

/** The steps of the last run of a flow sending this request, as {{steps.<name>}} reads them. */
function lastSteps(reqId: string): Scope["steps"] {
  const S = useBee.getState();
  const run = usedBy(S.items, [reqId]).map((u) => S.flowRuns[u.flow.id]).find((r) => r && Object.keys(r).length);
  const steps: Scope["steps"] = {};
  for (const s of Object.values(run ?? {})) steps[s.name] = steps[s.id] = s.res ? { ...stepOf(s.res), output: s.output } : { output: s.output };
  return steps;
}

/** What a request sees now (Copy as curl): the environment and the session's variables; reqId: its flows' last steps too. */
export async function scopeNow(profileId?: string, reqId?: string): Promise<Scope> {
  const e = await envScope(undefined, profileId);
  const S = useBee.getState();
  const who = S.envId ? `${S.envId}:${profileId ?? S.profileOf[S.envId] ?? ""}` : undefined;
  return { vars: { ...S.vars }, env: e.env, secrets: e.secrets, steps: reqId ? lastSteps(reqId) : {}, who };
}

/** The environment in use's values now (a secret's is empty: the hub keeps it). */
export function envValuesNow(): Record<string, string> {
  const S = useBee.getState();
  const it = S.items.find((i) => i.id === S.envId && i.kind === "env");
  if (!it) return {};
  const d = envOf(it);
  const env: Record<string, string> = {};
  const sink: string[] = [];
  putVars(d.vars, env, sink);
  const p = d.profiles?.find((x) => x.id === S.profileOf[it.id]);
  if (p) putVars(p.vars, env, sink);
  return env;
}

const asText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

function setEnvVar(envId: string, profileId: string | undefined, name: string, value: string) {
  const S = useBee.getState();
  const it = S.items.find((i) => i.id === envId && i.kind === "env");
  if (!it) return;
  const d = envOf(it);
  const set = (vars: typeof d.vars) => (vars.some((v) => v.key === name) ? vars.map((v) => (v.key === name ? { ...v, value } : v)) : [...vars, { key: name, value }]);
  S.patch(it.id, { data: profileId ? { ...d, profiles: (d.profiles ?? []).map((p) => (p.id === profileId ? { ...p, vars: set(p.vars) } : p)) } : { ...d, vars: set(d.vars) } });
}

const defineIn = (env?: BeeItem): VarInfo["define"] => env
  ? { label: `Define it in “${env.name}”`, run: () => useApp.getState().go({ kind: "beepost", item: env.id }) }
  : undefined;

/** What a {{name}} would be now, and where it comes from (the session's variables, the profile in use, the environment). */
export function varInfo(raw: string, depth = 0): VarInfo {
  const i = varInfoOf(raw);
  if (!i.value?.includes("{{") || depth >= 8) return i;
  return { ...i, raw: i.value, value: i.value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (m: string, n: string) => { const x = varInfo(n, depth + 1); return x.value === undefined ? m : x.secret ? "••••" : x.value; }) };
}

function varInfoOf(raw: string): VarInfo {
  const name = raw.trim();
  const S = useBee.getState();
  if (name.startsWith("$")) return { name, state: "later", scope: "dynamic", source: "Dynamic — a new value each time it's sent" };
  if (Object.hasOwn(S.vars, name)) return { name, state: "ok", scope: "local", value: asText(S.vars[name]), source: "Session variable (bee.vars)",
    set: (v) => useBee.setState((s) => ({ vars: { ...s.vars, [name]: localValue(s.vars[name], v) } })) };
  const env = S.items.find((i) => i.id === S.envId && i.kind === "env");
  const editable = !!env && canWrite(env);
  if (env) {
    const d = envOf(env);
    const p = d.profiles?.find((x) => x.id === S.profileOf[env.id]);
    const pv = rowOf(p?.vars, name);
    if (p && pv) return { name, state: pv.secret ? "later" : "ok", scope: "profile", value: pv.secret ? undefined : pv.value, secret: pv.secret,
      source: pv.secret ? `Secret of profile “${p.name}” · ${env.name} — put in by the hub when it runs` : `Profile “${p.name}” · ${env.name}`,
      ...(editable && !pv.secret ? { set: (v: string) => setEnvVar(env.id, p.id, name, v) } : {}) };
    const ev = rowOf(d.vars, name);
    if (ev) return { name, state: ev.secret ? "later" : "ok", scope: "env", value: ev.secret ? undefined : ev.value, secret: ev.secret,
      source: ev.secret ? `Secret of “${env.name}” — put in by the hub when it runs` : `Environment “${env.name}”`,
      ...(editable && !ev.secret ? { set: (v: string) => setEnvVar(env.id, undefined, name, v) } : {}) };
  }
  const cur = S.current;
  const st = cur && name.includes(".") ? stepVar(name, lastSteps(cur)) : undefined;
  if (st) return { name, state: "later", scope: "step", value: asText(st.value), source: `Step “${st.step}” of the last flow run — filled when the flow runs` };
  if (name.includes(".")) return { name, state: "later", scope: "step", source: "Filled when it runs — an earlier step's result or a script's value" };
  return { name, state: "missing", source: env ? `Not defined in “${env.name}”` : "Not defined — no environment in use", define: defineIn(env) };
}

/** A field's text with its {{variables}} filled in for a quick look (secrets stay masked). */
export function previewFill(s: string): string {
  return s.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (m: string, n: string) => {
    const i = varInfo(n);
    if (i.value === undefined) return i.secret ? "••••" : i.state === "later" ? m : `‹${n.trim()}: not defined›`;
    return i.secret ? "••••" : i.value;
  });
}
