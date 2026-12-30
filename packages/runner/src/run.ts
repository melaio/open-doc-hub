// Ported from melaio-one/frontend/src/lib/beequest/run.ts (US-H1.5/AC1, AC2): a request (its before-sending script,
// {{variables}}, sent, then the scripts on its response) and a flow (its steps in order, each after the steps with
// arrows into it, each step's result handed on — steps.<name> in {{…}} and scripts, bee.input in a script step).
// The function bodies are kept as Melaio writes them; "hub:" marks what differs. hub: requests go out through send.ts
// (the SSRF guard, the limits); scripts run in isolated-vm; no cookie jar, no history; "Run a request or flow when…"
// and Flow, Loop, TOTP, Save, Set variables, Assert and Crypto steps don't run yet — each says so.
import type { BeeItem } from "@beepost-hub/format";
import { DEFAULT_LIMITS, LimitError, errMsg, limitMs, reasonOf, type RunLimits } from "./limits";
import { maskSecrets } from "./mask";
import { fill, fillSend, flowOf, fmtMs, fromScriptReq, headerMap, ownReq, reqOf, stepOf, toScriptReq, toScriptRes, toSend, type FlowData, type FlowNode, type ReqData, type RetryCfg, type Scope } from "./model";
import type { NetGuard } from "./net";
import { runScript, type ScriptCtx, type ScriptOut } from "./script";
import { send } from "./send";
import type { BeeSendReq, RunResult, StepRun, StepState } from "./types";

export interface RunOpts {
  net: NetGuard;
  limits: RunLimits;
  signal?: AbortSignal;
  /** A flow step's own script, after the request's. */
  extra?: string;
  /** A flow step's own profile: its variables (over the environment's) and secret values. */
  envFor?(profileId: string): Promise<{ vars: Record<string, string>; secrets: string[] }>;
  /** A step still running reports how far it got. */
  progress?(r: StepRun): void;
  /** Each flow step as it starts and ends. */
  onStep?(s: StepRun): void;
  /** What the first steps of the flow get (bee.input). */
  input?: unknown;
}

const ctxOf = (sc: Scope) => ({ vars: sc.vars, env: sc.env, steps: sc.steps });
/** A profile's variables over the environment's. */
const asProfile = (env: Record<string, string>, p: Record<string, string>) => ({ ...env, ...p });
const stopped = (opts: RunOpts) => (opts.signal ? reasonOf(opts.signal) : "Stopped");
const NOT_YET = "“Run a request or flow when…” doesn't run on the hub yet — skipped";

/** hub: every script in the isolated-vm sandbox, with the run's limits (Melaio: a worker, and the cookie jar). */
const script = (code: string, ctx: ScriptCtx, opts: RunOpts): Promise<ScriptOut> =>
  runScript(code, ctx, { timeoutMs: opts.limits.scriptMs, memoryMb: opts.limits.scriptMemoryMb, signal: opts.signal });

function absorb(run: StepRun, o: ScriptOut, sc: Scope) {
  for (const k of Object.keys(sc.vars)) delete sc.vars[k];
  Object.assign(sc.vars, o.vars);
  if (Object.keys(o.env).length) Object.assign(sc.env, o.env); // hub: kept for this run only
  run.tests.push(...o.tests);
  run.logs.push(...o.logs);
}

function finish(run: StepRun, t0: number, state: StepState, error?: string): StepRun {
  run.state = state;
  if (error) run.error = error;
  run.ms = Math.round(performance.now() - t0);
  return run;
}

const failedTests = (run: StepRun) => {
  const bad = run.tests.filter((t) => !t.ok).length;
  return bad ? `${bad} of ${run.tests.length} test${run.tests.length === 1 ? "" : "s"} failed` : "";
};

export async function runRequest(r: ReqData, meta: { id: string; name: string; itemId?: string }, sc: Scope, opts: RunOpts): Promise<StepRun> {
  const run: StepRun = { id: meta.id, name: meta.name, state: "running", tests: [], logs: [] };
  const t0 = performance.now();
  try {
    const req = await prepare(r, meta, sc, opts, run);
    if (typeof req === "string") return finish(run, t0, "failed", req);
    if (opts.signal?.aborted) return finish(run, t0, "failed", stopped(opts));
    // hub: sent by send.ts — every address and redirect checked by the guard, the time and size limits.
    const res = await send(req, { net: opts.net, timeoutMs: opts.limits.requestMs, maxBodyBytes: opts.limits.bodyBytes, signal: opts.signal });
    run.res = res;
    const step = stepOf(res);
    sc.steps[meta.name] = sc.steps[meta.id] = step;
    run.output = step.output;
    if (res.error) return finish(run, t0, "failed", res.error);
    const scripts: [string, string][] = [["After-response script", r.post], ["Step script", opts.extra ?? ""]];
    for (const [label, code] of scripts) {
      if (!code.trim()) continue;
      const o = await script(code, { ...ctxOf(sc), request: toScriptReq(req), response: toScriptRes(res) }, opts);
      absorb(run, o, sc);
      if (o.output !== undefined) step.output = run.output = o.output;
      if (!o.ok) return finish(run, t0, "failed", `${label}: ${o.error}`);
    }
    const bad = failedTests(run);
    return finish(run, t0, bad ? "failed" : "ok", bad || undefined);
  } catch (e) {
    return finish(run, t0, "failed", opts.signal?.aborted ? stopped(opts) : errMsg(e));
  }
}

/** A request as it goes out: its before-sending script run (what it sets kept in sc), {{variables}} filled in, the
 *  secrets to mask (run.req too). A string: why it can't go. */
async function prepare(r: ReqData, meta: { id: string; name: string; itemId?: string }, sc: Scope, opts: RunOpts, run: StepRun): Promise<BeeSendReq | string> {
  // hub: GraphQL isn't built here yet (Melaio: afterGraphQLScript).
  if (r.body.mode === "graphql" && r.proto !== "grpc" && r.proto !== "ws") return "GraphQL bodies don't run on the hub yet";
  const missing = new Set<string>();
  let req: BeeSendReq;
  if (r.pre.trim()) {
    const before = toScriptReq(toSend(r, sc));
    const pre = await script(r.pre, { ...ctxOf(sc), request: before }, opts);
    absorb(run, pre, sc);
    if (!pre.ok) return "Before-sending script: " + pre.error;
    // A script that changed the request sends its version; either way, the variables it set count.
    const changed = !!pre.request && JSON.stringify(pre.request) !== JSON.stringify(before);
    req = changed ? fillSend(fromScriptReq(pre.request!, toSend(r, sc)), sc, missing) : toSend(r, sc, missing);
  } else req = toSend(r, sc, missing);
  if (missing.size) {
    run.missing = [...missing];
    run.logs.push(`⚠ not defined, sent as typed: ${run.missing.map((m) => `{{${m}}}`).join(", ")}`);
  }
  // The environment's secrets and the auth's filled-in values (a token, a query's API key): masked in the result.
  const secrets = [...new Set([...(sc.secrets ?? []), ...(req.secrets ?? [])])];
  req = { ...req, itemId: meta.itemId, name: meta.name, secrets: secrets.length ? secrets : undefined };
  run.req = req;
  return req;
}

/** The steps in an order where each comes after every step leading to it; throws on a loop. */
export function flowOrder(f: FlowData): FlowNode[] {
  const indeg = new Map(f.nodes.map((n) => [n.id, 0]));
  for (const e of f.edges) if (indeg.has(e.from) && indeg.has(e.to)) indeg.set(e.to, indeg.get(e.to)! + 1);
  const ready = f.nodes.filter((n) => indeg.get(n.id) === 0);
  const out: FlowNode[] = [];
  while (ready.length) {
    ready.sort((a, b) => a.x - b.x || a.y - b.y); // the order you read the canvas in
    const n = ready.shift()!;
    out.push(n);
    for (const e of f.edges) {
      if (e.from !== n.id || !indeg.has(e.to)) continue;
      const d = indeg.get(e.to)! - 1;
      indeg.set(e.to, d);
      if (d === 0) ready.push(f.nodes.find((x) => x.id === e.to)!);
    }
  }
  if (out.length < f.nodes.length) throw new Error("the flow goes in a circle — remove one of the arrows in the loop");
  return out;
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => {
  const t = setTimeout(r, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true });
});

/** hub: the step types that don't run here yet. */
const NOT_ON_HUB: Record<string, string> = { flow: "Flow", loop: "Loop", totp: "TOTP", save: "Save", extract: "Set variables", assert: "Assert", crypto: "Crypto" };

async function runNode(n: FlowNode, items: BeeItem[], sc: Scope, input: unknown, opts: RunOpts, lastId?: string): Promise<StepRun> {
  const run: StepRun = { id: n.id, name: n.name, state: "running", tests: [], logs: [] };
  const t0 = performance.now();
  if (Object.hasOwn(NOT_ON_HUB, n.type)) return finish(run, t0, "failed", `${NOT_ON_HUB[n.type]} steps don't run on the hub yet`);
  if (n.type === "branch") {
    // The first way whose condition is true; none = "else". It hands on what came in.
    const cases = n.cases ?? [];
    const code = `const input = bee.input; const last = bee.steps[${JSON.stringify(lastId ?? "")}] ?? {};\nreturn [${cases.map((c) => `() => (${c.when.trim() || "false"})`).join(",\n")}].findIndex((f) => f());`;
    const o = await script(code, { ...ctxOf(sc), input }, opts);
    run.logs.push(...o.logs);
    if (!o.ok) return finish(run, t0, "failed", "Branch: " + o.error);
    const i = typeof o.output === "number" ? o.output : -1;
    const c = i >= 0 ? cases[i] : undefined;
    run.route = c?.id ?? "else";
    run.why = c ? c.when.trim() : cases.length ? "none of the ways held" : undefined;
    run.output = input;
    sc.steps[n.name] = sc.steps[n.id] = { output: input };
    run.logs.push(`→ ${c ? c.label || `way ${i + 1}` : "otherwise"}${run.why ? (c ? " — because " : " — ") + run.why : ""}`);
    return finish(run, t0, "ok");
  }
  if (n.type === "alert" || n.type === "popup") {
    // {{input.…}}: what the step before handed on, besides the variables and earlier steps.
    const tsc: Scope = { ...sc, vars: { ...sc.vars, input } };
    const own = n.type === "popup" || n.viewer === "text" || n.viewer === "custom";
    const text = own && n.template?.trim() ? fill(n.template, tsc) : undefined;
    const markdown = n.textFormat === "md";
    run.output = input;
    sc.steps[n.name] = sc.steps[n.id] = { output: input };
    if (n.type === "alert") {
      if (text !== undefined) run.view = { text, markdown, template: n.template };
      run.logs.push(`👁 ${n.name}`);
      return finish(run, t0, "ok");
    }
    // hub: no one to show an Alert to — it goes on, as Melaio's CLI does.
    run.logs.push(`🔔 ${text ?? n.name}`);
    return finish(run, t0, "ok");
  }
  if (n.type === "request") {
    // A step of an imported flow carries its own request: no file, no item.
    const it = items.find((i) => i.id === n.ref && i.kind === "request")
      ?? (n.req && !n.ref ? ({ id: n.id, kind: "request", name: n.name, data: n.req } as BeeItem) : undefined);
    if (!it) return finish(run, t0, "failed", n.ref ? "Its request was deleted" : "Pick the request this step sends");
    const meta = { id: n.id, name: n.name, itemId: it.id };
    if (n.profile && opts.envFor) {
      // This step signs in as its own profile: its variables over the environment's, for this step only.
      const p = await opts.envFor(n.profile);
      const sc2: Scope = { ...sc, env: asProfile(sc.env, p.vars), secrets: [...(sc.secrets ?? []), ...p.secrets] };
      const r = await runRequest(ownReq(it), meta, sc2, { ...opts, extra: n.script });
      for (const [k, v] of Object.entries(sc2.env)) if (!Object.hasOwn(p.vars, k)) sc.env[k] = v; // bee.env.set() goes on
      sc.secrets = sc2.secrets; // hub: masked in the whole result
      return r;
    }
    return runRequest(ownReq(it), meta, sc, { ...opts, extra: n.script });
  }
  if (n.type === "delay") {
    const ms = n.ms ?? 1000;
    const until = Date.now() + ms;
    opts.progress?.({ ...run, until }); // the step counts down
    await sleep(ms, opts.signal); // hub: no Skip button
    return opts.signal?.aborted ? finish(run, t0, "failed", stopped(opts)) : finish(run, t0, "ok");
  }
  const o = await script(n.script ?? "", { ...ctxOf(sc), input }, opts);
  absorb(run, o, sc);
  run.output = o.output !== undefined ? o.output : input; // nothing returned: what came in goes on
  sc.steps[n.name] = sc.steps[n.id] = { output: run.output };
  if (!o.ok) return finish(run, t0, "failed", o.error);
  const bad = failedTests(run);
  return finish(run, t0, bad ? "failed" : "ok", bad || undefined);
}

/** A step set to stop on an HTTP error (4xx, 5xx) its tests didn't expect: it fails — the steps after it don't run. */
function httpFail(r: StepRun): StepRun {
  const s = r.res?.status ?? 0;
  if (r.state !== "ok" || s < 400 || r.tests.length) return r;
  return { ...r, state: "failed", error: `HTTP ${s}${r.res?.statusText ? " " + r.res.statusText : ""} — the step is set to stop the flow on an HTTP error` };
}

/** A request step tried again (RetryCfg): on no answer, 429 or 5xx, and — polling — while its `until` is false. */
async function retrying(n: FlowNode, cfg: RetryCfg, first: StepRun, sc: Scope, opts: RunOpts, again: () => Promise<StepRun>, emit: (s: StepRun) => void): Promise<StepRun> {
  const times = Math.max(0, Math.min(100, cfg.times ?? 3));
  const tries: StepRun[] = [], logs: string[] = [];
  let r = first, why = await retryWhy(n, cfg, r, sc, opts);
  while (why && tries.length < times && !opts.signal?.aborted) {
    const wait = retryWait(cfg, r, tries.length);
    tries.push(r);
    logs.push(`↻ ${why} — try ${tries.length + 1} of ${times + 1} in ${fmtMs(wait)}`);
    emit({ ...r, state: "running", logs: [...r.logs, ...logs], chain: undefined });
    await sleep(wait, opts.signal);
    if (opts.signal?.aborted) break;
    r = await again();
    why = await retryWhy(n, cfg, r, sc, opts);
  }
  if (!tries.length) return r;
  const chain = [...tries, r].map((x, i) => ({ ...x, name: `${n.name} · try ${i + 1}`, chain: undefined }));
  const out: StepRun = { ...r, logs: [...logs, ...r.logs], chain };
  if (opts.signal?.aborted) return { ...out, state: "failed", error: stopped(opts) };
  // Polling that never got there fails the step; an error status after its tries is left to "When the status is an error".
  if (why.startsWith("not yet")) return { ...out, state: "failed", error: `Still not ${cfg.until} after ${chain.length} tries` };
  return out;
}

/** Why a request step's result is tried again ("" = it isn't): no answer, 429 / 5xx, or its `until` still false. */
async function retryWhy(n: FlowNode, cfg: RetryCfg, r: StepRun, sc: Scope, opts: RunOpts): Promise<string> {
  const s = r.res?.status ?? 0;
  if (cfg.onError !== false && r.res && (r.res.error || s === 429 || s >= 500)) return r.res.error ? "no answer" : `HTTP ${s}`;
  if (!cfg.until?.trim() || !r.res || r.res.error) return "";
  const w = await script(`const last = bee.steps[${JSON.stringify(n.id)}] ?? {};\nreturn !!(${cfg.until});`, ctxOf(sc), opts);
  if (!w.ok) { r.logs.push("Retry until: " + w.error); return ""; }
  return w.output ? "" : "not yet: " + cfg.until;
}

/** The wait before try k + 2: a Retry-After header's, else delayMs × backoff^k — at most 5 minutes. */
function retryWait(cfg: RetryCfg, r: StepRun, k: number): number {
  const ra = headerMap(r.res?.headers)["retry-after"];
  if (ra) {
    const s = Number(ra), ms = Number.isFinite(s) ? s * 1000 : Date.parse(ra) - Date.now();
    if (ms >= 0) return Math.min(ms, 300_000);
  }
  return Math.min(300_000, Math.round((cfg.delayMs ?? 1000) * Math.pow(Math.max(1, cfg.backoff ?? 1), k)));
}

/** The variables set or changed between two snapshots (the environment's as env.<name>), or none. */
function changes(vb: Record<string, unknown>, va: Record<string, unknown>, eb: Record<string, string>, ea: Record<string, string>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(va)) if (!Object.hasOwn(vb, k) || JSON.stringify(vb[k]) !== JSON.stringify(v)) out[k] = v;
  for (const [k, v] of Object.entries(ea)) if (eb[k] !== v) out["env." + k] = v;
  return Object.keys(out).length ? out : undefined;
}

/** Runs a flow; onStep reports each step as it starts and ends. */
export async function runFlow(f: FlowData, items: BeeItem[], sc: Scope, opts: RunOpts): Promise<StepRun[]> {
  const order = flowOrder(f);
  const done = new Map<string, StepRun>();
  const emit = (s: StepRun) => { done.set(s.id, s); opts.onStep?.({ ...s, tests: [...s.tests], logs: [...s.logs] }); };
  let halt = ""; // a "Run only if" set to stop the flow said no
  for (const n of order) {
    const run: StepRun = { id: n.id, name: n.name, state: "running", tests: [], logs: [] };
    if (halt) { emit({ ...run, state: "skipped", error: halt }); continue; }
    // A branch leads on only along the way it took; its other arrows count as skipped. A step passed over hands on what came in.
    const parents = f.edges.filter((e) => e.to === n.id).map((e) => {
      const p0 = done.get(e.from);
      const p = p0?.through ? { ...p0, state: "ok" as const } : p0;
      if (!p || p.state !== "ok" || f.nodes.find((x) => x.id === e.from)?.type !== "branch") return p;
      return (e.port ?? "else") === (p.route ?? "else") ? p : { ...p, state: "skipped" as const };
    }).filter((x): x is StepRun => !!x);
    if (opts.signal?.aborted) { emit({ ...run, state: "skipped", error: stopped(opts) }); continue; }
    if (parents.length && !parents.some((p) => p.state === "ok")) { emit({ ...run, state: "skipped", error: parents.some((p) => p.route) ? "Not on the way the branch took" : "Nothing before it succeeded" }); continue; }
    const okp = parents.filter((p) => p.state === "ok").at(-1);
    const input = parents.length ? okp?.output : opts.input;
    emit(run);
    if (n.when?.trim()) {
      const w = await script(`const input = bee.input; const last = bee.steps[${JSON.stringify(okp?.id ?? "")}] ?? {};\nreturn (${n.when});`, { ...ctxOf(sc), input }, opts);
      if (!w.ok) { emit({ ...run, state: "failed", error: "Run only if: " + w.error }); continue; }
      if (!w.output) {
        if (n.onFalse === "go") {
          sc.steps[n.name] = sc.steps[n.id] = { output: input };
          emit({ ...run, state: "skipped", through: true, output: input, error: `Run only if is false — passed over: ${n.when}` });
        } else if (n.onFalse === "stop") {
          halt = `The flow stopped at ${n.name} (its Run only if is false)`;
          emit({ ...run, state: "skipped", error: `Run only if is false — the flow stops here: ${n.when}` });
        } else emit({ ...run, state: "skipped", error: `Run only if is false: ${n.when}` });
        continue;
      }
    }
    const o: RunOpts = { ...opts, progress: emit };
    const vb = { ...sc.vars }, eb = { ...sc.env }; // to tell what this step set
    const cfg = n.onWhen?.trim() ? n : n.type === "request" ? reqOf(items.find((i) => i.id === n.ref && i.kind === "request")) : undefined;
    const go = () => runNode(n, items, sc, input, o, okp?.id);
    let r = await go();
    // hub: Melaio's whenCheck (run a request or flow when the result matches) isn't here yet: said in the step's console.
    if (cfg?.onWhen?.trim()) r.logs.push("⚠ " + NOT_YET);
    // A request step set to try again: on no answer, 429 or 5xx — or, polling, until its condition holds.
    if (n.type === "request" && n.retry) r = await retrying(n, n.retry, r, sc, o, go, emit);
    // Still an HTTP error: the flow goes on, unless the step is set to stop there.
    if (n.onHttpError === "stop") r = httpFail(r);
    r.setVars = changes(vb, sc.vars, eb, sc.env);
    emit(r);
  }
  return order.map((n) => done.get(n.id)!);
}

// ---------- a notebook's run (hub) ----------

export interface RunInput {
  /** The request or flow notebook to run, as an item (@beepost-hub/format's notebookItem). */
  target: BeeItem;
  /** The collection's notebooks, by their ids (repo:<file>): the requests a flow's steps name. */
  items: BeeItem[];
  /** The environment's variables (envScope), secret values put in on the server. */
  env: Record<string, string>;
  /** The values masked in the result (AC7). */
  secrets: string[];
  net: NetGuard;
  limits?: Partial<RunLimits>;
  /** A flow step's own profile (profileVars of the same environment). */
  envFor?: RunOpts["envFor"];
  signal?: AbortSignal;
  onStep?: RunOpts["onStep"];
}

/** A step and the tries under it, each once. */
const each = (s: StepRun): StepRun[] => [s, ...(s.chain ?? []).flatMap(each)];
/** A step as the result shows it: without the list of secret values its request carried. */
function shown(s: StepRun): StepRun {
  const out: StepRun = { ...s, ...(s.chain ? { chain: s.chain.map(shown) } : {}) };
  if (s.req) {
    const { secrets: _secrets, ...req } = s.req;
    out.req = req;
  }
  return out;
}

/** Runs a request or flow notebook: the whole run under its time limit (a request's or a flow's), every secret value
 *  masked in what it returns. */
export async function runNotebook(input: RunInput): Promise<RunResult> {
  const limits: RunLimits = { ...DEFAULT_LIMITS, ...input.limits };
  const t = input.target;
  const kind = t.kind === "flow" ? "flow" : "request";
  const total = kind === "flow" ? limits.flowMs : limits.requestMs;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new LimitError(`the ${kind} went over its time limit (${limitMs(total)})`)), total);
  const outer = () => ac.abort(input.signal?.reason);
  if (input.signal?.aborted) outer();
  else input.signal?.addEventListener("abort", outer, { once: true });
  const sc: Scope = { vars: {}, env: { ...input.env }, steps: {}, secrets: [...input.secrets] };
  const opts: RunOpts = { net: input.net, limits, signal: ac.signal, envFor: input.envFor, onStep: input.onStep };
  const t0 = performance.now();
  let steps: StepRun[] = [];
  let error: string | undefined;
  try {
    if (t.kind === "request") {
      const r = await runRequest(ownReq(t), { id: t.id, name: t.name, itemId: t.id }, sc, opts);
      if (reqOf(t).onWhen?.trim()) r.logs.push("⚠ " + NOT_YET);
      steps = [r];
    } else if (t.kind === "flow") steps = await runFlow(flowOf(t), input.items, sc, opts);
    else error = `a${t.kind === "env" ? "n" : ""} ${t.kind} notebook doesn't run: run a request or a flow`;
  } catch (e) {
    error = errMsg(e);
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", outer);
  }
  if (ac.signal.aborted) error = reasonOf(ac.signal);
  const bad = steps.find((s) => s.state === "failed");
  if (!error && bad) error = kind === "flow" ? `${bad.name}: ${bad.error ?? "failed"}` : bad.error ?? "failed";
  const secrets = [...(sc.secrets ?? []), ...steps.flatMap(each).flatMap((s) => s.req?.secrets ?? [])];
  const result: RunResult = {
    kind, id: t.id, name: t.name, state: error ? "failed" : "ok", ...(error ? { error } : {}),
    ms: Math.round(performance.now() - t0), steps: steps.map(shown),
  };
  return maskSecrets(result, secrets);
}
