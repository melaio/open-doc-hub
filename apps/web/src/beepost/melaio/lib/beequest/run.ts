// Running Beequest requests and flows. A request: its before-sending script,
// {{variables}}, the core sends it, then the scripts on the response. A flow:
// its steps in order (each after the steps with arrows into it), each step's
// result handed on — steps.<name> in {{…}} and scripts, bee.input in a script step.
import { api, errMsg, isCancelled } from "../ipc";
import type { BeeItem, BeeResponse, BeeSendReq } from "../types";
import { afterGraphQLScript, fill, fillSend, flowOf, fmtMs, fromScriptReq, headerMap, reqOf, stepName, stepOf, toScriptReq, toScriptRes, toSend, withInherited, type FlowData, type FlowEdge, type FlowNode, type ReqData, type RetryCfg, type Scope, type WhenCfg } from "./model";
import { checkAll, extractAll, jsChecks, jsRules } from "./checks";
import { findExample } from "./compare";
import { CRYPTO_OPS, runCrypto } from "./crypto";
import { runScript, type ScriptCtx, type ScriptOut, type TestResult } from "./script";
import { hostOf } from "./cookies";
import { parseOtpauth, totp } from "./totp";
import { grpcMethod } from "./grpc";

/** A send the project's Target scope stopped (US-P35.4.1/AC3): the core's error carries this prefix. */
const SCOPE_OUT = "outside Target scope: ";
/** What the scope kept out, from the core's error; "" when it wasn't the scope. */
const scopeOut = (e: unknown) => {
  const m = errMsg(e);
  return m.startsWith(SCOPE_OUT) ? m.slice(SCOPE_OUT.length) : "";
};
import type { SaveSink } from "./save";
import { folderSpace, type Space } from "./folders";

export type StepState = "running" | "ok" | "failed" | "skipped";
export interface StepRun {
  id: string; name: string; state: StepState;
  req?: BeeSendReq; res?: BeeResponse;
  tests: TestResult[]; logs: string[];
  error?: string; output?: unknown;
  /** {{names}} nothing defined — sent as typed */
  missing?: string[];
  ms?: number;
  /** a branch step: the way it took (a case id, or "else") */
  route?: string;
  /** a branch step: why — the condition of the way it took */
  why?: string;
  /** "Run only if" was false and it was passed over: the steps after it go on with what came in */
  through?: boolean;
  /** a Wait step running: when it ends (Date.now() ms) */
  until?: number;
  /** a Visualize step: its own text, filled in (shown on its step) */
  view?: { text: string; markdown?: boolean; /** the text it was filled in from */ template?: string };
  /** a flow step: the steps of the flow it ran, by id */
  sub?: Record<string, StepRun>;
  /** in a flow: the variables this step set or changed (env.<name> for the environment's) — debug mode shows them */
  setVars?: Record<string, unknown>;
  /** its "run a request or flow when…" fired: its first go, what ran (a request, or a flow's steps), its second go */
  chain?: StepRun[];
  /** a Save step: what it kept for its file (value: the first records; pending: written when the run ends) */
  saved?: { path: string; format: "csv" | "json" | "xlsx"; rows: number; bytes?: number; value?: unknown; pending?: boolean };
}
export interface RunOpts {
  signal?: AbortSignal;
  /** A flow step's own script, after the request's. */
  extra?: string;
  /** What bee.env.set() set: kept in the environment in use. */
  onEnv?(vals: Record<string, string>): void;
  /** An Alert step: show it; resolves whether the run goes on (right away unless it pauses). */
  onAlert?(a: { step: string; message: string; data: unknown; pause: boolean; viewer?: string; /** Text: its own text, filled in (markdown: shown as Markdown) */ text?: string; markdown?: boolean }): Promise<boolean>;
  /** A flow step's own profile: its variables (over the environment's) and secret values. */
  envFor?(profileId: string): Promise<{ vars: Record<string, string>; secrets: string[] }>;
  /** A flow step's own profile: the cookie jar it uses (its own: two profiles don't share cookies). */
  jarFor?(profileId: string): string;
  /** A step still running reports how far it got (a sign-in flow's steps). */
  progress?(r: StepRun): void;
  /** The sign-in flows running around this one (a flow can't sign in with itself). */
  within?: string[];
  /** Where Save steps keep what they save: written once the whole run ends (the store's flushSaves). */
  saves?: SaveSink;
  /** A run with data's row: its index (the file keeps the rows' order) and its columns (not the secret ones) a Save step puts in front. */
  row?: { i: number; cols: Record<string, string> };
  /** A run with data's row, all its columns: over any profile a step, a flow step or a sign-in flow picks. */
  over?: Record<string, string>;
  /** The profile the run (its data row) runs as — a Save step's {{profile}}. */
  profileName?: string;
  /** Paused: resolves on Resume (or Stop) — awaited before each step. */
  hold?(): Promise<void>;
  /** A Loop's item: what the first steps of the flow it runs get (bee.input). */
  input?: unknown;
  /** A send outside the project's Target scope: whether to send it anyway, this once (US-P35.4.1/AC3). */
  onScope?(why: string): Promise<boolean>;
}

const ctxOf = (sc: Scope) => ({ vars: sc.vars, env: sc.env, steps: sc.steps });
/** A profile's variables over the environment's — a data row's columns (opts.over) over both. */
const asProfile = (env: Record<string, string>, p: Record<string, string>, opts: RunOpts) => ({ ...env, ...p, ...opts.over });

/** A script run with the cookie jar in reach when it uses bee.cookies: the jar read as it starts, what it changed
 *  written back once it ends. url: its request's (the host a cookie it sets is for). */
async function script(code: string, ctx: ScriptCtx, sc: Scope, url?: string): Promise<ScriptOut> {
  if (!sc.jar || !/\bcookies\b/.test(code)) return runScript(code, ctx);
  const list = await api.beeCookies(sc.jar);
  const o = await runScript(code, { ...ctx, cookies: { list, host: hostOf(url) } });
  if (o.cookies) {
    try { await api.beeEditCookies(sc.jar, o.cookies); } catch (e) { return { ...o, ok: false, error: "bee.cookies: " + errMsg(e) }; }
  }
  return o;
}

function absorb(run: StepRun, o: ScriptOut, sc: Scope, opts: RunOpts) {
  for (const k of Object.keys(sc.vars)) delete sc.vars[k];
  Object.assign(sc.vars, o.vars);
  if (Object.keys(o.env).length) { Object.assign(sc.env, o.env); opts.onEnv?.(o.env); }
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

export async function runRequest(r: ReqData, meta: { id: string; name: string; itemId?: string }, sc: Scope, opts: RunOpts = {}): Promise<StepRun> {
  const run: StepRun = { id: meta.id, name: meta.name, state: "running", tests: [], logs: [] };
  const t0 = performance.now();
  try {
    const req = await prepare(r, meta, sc, opts, run);
    if (typeof req === "string") return finish(run, t0, "failed", req);
    if (opts.signal?.aborted) return finish(run, t0, "failed", "Stopped");
    if (req.grpc && !grpcMethod(req.grpc.method)) return finish(run, t0, "failed", "Choose a gRPC method from the service, or enter package.Service/Method.");
    let res: BeeResponse;
    try {
      res = await api.beeSend(req, opts.signal);
    } catch (e) {
      // Outside the project's Target scope (US-P35.4.1/AC3): the core stopped it before it went;
      // "Send anyway" sends it this once, and the next send is judged by the scope again.
      const why = isCancelled(e) ? "" : scopeOut(e);
      if (!why || !opts.onScope || !(await opts.onScope(why))) throw e;
      res = await api.beeSend({ ...req, sendAnyway: true }, opts.signal);
    }
    run.res = res;
    if (res.note) run.logs.push("ℹ " + res.note); // a stream: how much came, why it stopped
    const step = stepOf(res);
    sc.steps[meta.name] = sc.steps[meta.id] = step;
    run.output = step.output;
    if (res.error) return finish(run, t0, "failed", res.error);
    const scripts: [string, string][] = [["After-response script", r.post], ["Step script", opts.extra ?? ""]];
    for (const [label, code] of scripts) {
      if (!code.trim()) continue;
      const o = await script(code, { ...ctxOf(sc), request: toScriptReq(req), response: toScriptRes(res) }, sc, req.url);
      absorb(run, o, sc, opts);
      if (o.output !== undefined) step.output = run.output = o.output;
      if (!o.ok) return finish(run, t0, "failed", `${label}: ${o.error}`);
    }
    const bad = failedTests(run);
    return finish(run, t0, bad ? "failed" : "ok", bad || undefined);
  } catch (e) {
    return finish(run, t0, "failed", isCancelled(e) || opts.signal?.aborted ? "Stopped" : errMsg(e));
  }
}

/** A request as it goes out: its before-sending script run (what it sets kept in sc), {{variables}} filled in, the
 *  secrets to mask (run.req too). A string: why it can't go. */
async function prepare(r: ReqData, meta: { id: string; name: string; itemId?: string }, sc: Scope, opts: RunOpts, run: StepRun): Promise<BeeSendReq | string> {
  const missing = new Set<string>();
  let req: BeeSendReq;
  if (r.pre.trim()) {
    const graphql = r.body.mode === "graphql" && r.proto !== "grpc" && r.proto !== "ws";
    const before = toScriptReq(toSend(r, sc, undefined, graphql));
    const pre = await script(r.pre, { ...ctxOf(sc), request: before }, sc, before.url);
    absorb(run, pre, sc, opts);
    if (!pre.ok) return "Before-sending script: " + pre.error;
    // A script that changed the request sends its version; either way, the variables it set count.
    const changed = !!pre.request && JSON.stringify(pre.request) !== JSON.stringify(before);
    req = graphql ? afterGraphQLScript(r, before, pre.request, sc, missing)
      : changed ? fillSend(fromScriptReq(pre.request!, toSend(r, sc)), sc, missing) : toSend(r, sc, missing);
  } else req = toSend(r, sc, missing);
  if (missing.size) {
    run.missing = [...missing];
    run.logs.push(`⚠ not defined, sent as typed: ${run.missing.map((m) => `{{${m}}}`).join(", ")}`);
  }
  // The environment's secrets and the auth's filled-in values (a token, a query's API key): masked in the history.
  const secrets = [...new Set([...(sc.secrets ?? []), ...(req.secrets ?? [])])];
  req = { ...req, itemId: meta.itemId, name: meta.name, secrets: secrets.length ? secrets : undefined, repoId: sc.repoId };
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

/** Would an arrow from → to close a loop? */
export function wouldLoop(edges: FlowEdge[], from: string, to: string): boolean {
  if (from === to) return true;
  const seen = new Set<string>();
  const todo = [to];
  while (todo.length) {
    const n = todo.pop()!;
    if (n === from) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    for (const e of edges) if (e.from === n) todo.push(e.to);
  }
  return false;
}

// Wait steps waiting now, by step id: Skip ends one early.
const waits = new Map<string, () => void>();
/** Ends a running Wait step now (its Skip button); the flow goes on. */
export function skipWait(stepId: string) { waits.get(stepId)?.(); }

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((r) => {
  const t = setTimeout(r, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true });
});

async function runNode(n: FlowNode, items: BeeItem[], sc: Scope, input: unknown, opts: RunOpts, lastId?: string): Promise<StepRun> {
  const run: StepRun = { id: n.id, name: n.name, state: "running", tests: [], logs: [] };
  const t0 = performance.now();
  if (n.type === "branch") {
    // The first way whose condition is true; none = "else". It hands on what came in.
    const cases = n.cases ?? [];
    const code = `const input = bee.input; const last = bee.steps[${JSON.stringify(lastId ?? "")}] ?? {};\nreturn [${cases.map((c) => `() => (${c.when.trim() || "false"})`).join(",\n")}].findIndex((f) => f());`;
    const o = await runScript(code, { ...ctxOf(sc), input });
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
      // Visualize: shown on its step, on the canvas — the run goes on.
      if (text !== undefined) run.view = { text, markdown, template: n.template };
      run.logs.push(`👁 ${n.name}`);
      return finish(run, t0, "ok");
    }
    run.logs.push(`🔔 ${text ?? n.name}`);
    const goOn = opts.onAlert ? await opts.onAlert({ step: n.name, message: "", data: input, pause: !!n.pause, viewer: text === undefined ? n.viewer : undefined, text, markdown }) : true;
    return goOn ? finish(run, t0, "ok") : finish(run, t0, "failed", "Stopped at this step");
  }
  if (n.type === "flow") {
    // Another saved flow, run here: its own steps (steps.<name> in it are its own), this run's variables and environment.
    const fl = items.find((i) => i.id === n.flowRef && i.kind === "flow");
    if (!fl) return finish(run, t0, "failed", n.flowRef ? "Its flow was deleted" : "Pick the flow this step runs");
    if (opts.within?.includes(fl.id)) return finish(run, t0, "failed", `“${fl.name}” leads back to itself`);
    // As: this step's profile (overriding), else that flow's own, else as the flow around it.
    const pid = n.profile || flowOf(fl).profile;
    const p = pid && opts.envFor ? await opts.envFor(pid) : undefined;
    const inner: Scope = { vars: sc.vars, env: p ? asProfile(sc.env, p.vars, opts) : sc.env, steps: {}, secrets: [...(sc.secrets ?? []), ...(p?.secrets ?? [])], jar: pid && opts.jarFor ? opts.jarFor(pid) : sc.jar };
    const sub: Record<string, StepRun> = {};
    run.sub = sub;
    let ran: StepRun[];
    try {
      ran = await runFlow(flowOf(fl), items, inner, {
        ...opts, within: [...(opts.within ?? []), fl.id], progress: undefined, input: undefined,
        onStep: (s) => { sub[s.id] = s; opts.progress?.({ ...run, sub: { ...sub } }); },
      });
    } catch (e) { return finish(run, t0, "failed", `“${fl.name}”: ${errMsg(e)}`); }
    if (p) for (const [k, v] of Object.entries(inner.env)) if (!Object.hasOwn(p.vars, k)) sc.env[k] = v; // bee.env.set() goes on
    sc.secrets = inner.secrets;
    run.logs.push(...ran.map((s) => `${s.state === "ok" ? "✓" : s.state === "failed" ? "✗" : "–"} ${s.name}${s.res ? " · " + s.res.status : ""}${s.error ? " · " + s.error : ""}`));
    // It hands on what the last of its steps that went well gave.
    const last = ran.filter((s) => s.state === "ok").at(-1);
    run.res = last?.res; run.req = last?.req; run.output = last?.output;
    sc.steps[n.name] = sc.steps[n.id] = { ...(last ? inner.steps[last.id] : {}), output: last?.output };
    const bad = ran.find((s) => s.state === "failed");
    return bad ? finish(run, t0, "failed", `“${fl.name}” › ${bad.name}: ${bad.error ?? "failed"}`) : finish(run, t0, "ok");
  }
  if (n.type === "request") {
    // A step of an imported flow carries its own request (US-P97.5.4/AC3): no file, no item.
    const it = items.find((i) => i.id === n.ref && i.kind === "request")
      ?? (n.req && !n.ref ? { id: n.id, kind: "request", name: n.name, data: n.req } as (typeof items)[number] : undefined);
    if (!it) return finish(run, t0, "failed", n.ref ? "Its request was deleted" : "Pick the request this step sends");
    const meta = { id: n.id, name: n.name, itemId: it.id };
    if (n.profile && opts.envFor) {
      // This step signs in as its own profile: its variables over the environment's, for this step only.
      const p = await opts.envFor(n.profile);
      const sc2: Scope = { ...sc, env: asProfile(sc.env, p.vars, opts), secrets: [...(sc.secrets ?? []), ...p.secrets], jar: opts.jarFor?.(n.profile) ?? sc.jar };
      const r = await inheriting(it, items, sc2, (d, s) => runRequest(d, meta, s, { ...opts, extra: n.script }));
      for (const [k, v] of Object.entries(sc2.env)) if (!Object.hasOwn(p.vars, k)) sc.env[k] = v; // bee.env.set() goes on
      return r;
    }
    return inheriting(it, items, sc, (d, s) => runRequest(d, meta, s, { ...opts, extra: n.script }));
  }
  if (n.type === "totp") {
    // A code like an authenticator app's, from the secret (its profile's, if it has one); kept as {{otp}}.
    try {
      const env = n.profile && opts.envFor ? asProfile(sc.env, (await opts.envFor(n.profile)).vars, opts) : sc.env;
      const p = parseOtpauth(fill(n.secret ?? "", { ...sc, env }));
      if (!p.secret || p.secret.includes("{{")) return finish(run, t0, "failed", "Give it the TOTP secret — e.g. {{totpSecret}} from the environment");
      const o = { digits: n.digits ?? p.digits, period: n.period ?? p.period, algorithm: n.algorithm ?? p.algorithm };
      let t = await totp(p.secret, o);
      // So close to the end of its window the server may already want the next one: wait for a fresh code.
      if (t.left <= (n.fresh ?? 3)) {
        run.logs.push(`⏳ ${t.left}s left on this code — waiting for the next one`);
        await sleep(t.left * 1000 + 50, opts.signal);
        if (opts.signal?.aborted) return finish(run, t0, "failed", "Stopped");
        t = await totp(p.secret, o);
      }
      const name = n.saveAs?.trim() || "otp";
      sc.vars[name] = t.code;
      run.output = t.code;
      sc.steps[n.name] = sc.steps[n.id] = { output: t.code };
      run.logs.push(`🔢 {{${name}}} = ${t.code} · ${t.left}s left`);
      return finish(run, t0, "ok");
    } catch (e) { return finish(run, t0, "failed", "TOTP: " + errMsg(e)); }
  }
  if (n.type === "save") {
    // Keeps a record for its file from its schema — {{profile}}, {{data}} (what came in), {{item}} (a line per item of
    // a list), the row's columns, the environment's… — written once the whole run ends, so a run that stops after it
    // still writes; it hands on what came in.
    const { collect, flushSaves, fromSchema } = await import("./save");
    run.output = input;
    sc.steps[n.name] = sc.steps[n.id] = { output: input };
    const path = fill(n.file ?? "", sc).trim();
    if (!path) return finish(run, t0, "failed", "Pick the file it saves to");
    if (path.includes("{{")) return finish(run, t0, "failed", "The file's name has a {{variable}} nothing defined: " + path);
    const format = n.fileFormat ?? "csv";
    try {
      const recs = await fromSchema(n, sc, saveVars(opts, input));
      if (opts.saves) collect(opts.saves, n, path, recs, opts.row?.i);
      else {
        // Not in a run that writes at its end: written now.
        const one: SaveSink = new Map();
        collect(one, n, path, recs);
        const f = (await flushSaves(one))[n.id]?.files[0];
        if (f?.error) return finish(run, t0, "failed", "Save: " + f.error);
      }
      run.saved = { path, format, rows: recs.length, value: recs.slice(0, 50), pending: !!opts.saves };
      run.logs.push(`💾 ${recs.length} ${format === "json" ? "item" : "row"}${recs.length === 1 ? "" : "s"} for ${path}${opts.saves ? " — written when the run ends" : ""}`);
      return finish(run, t0, "ok");
    } catch (e) { return finish(run, t0, "failed", "Save: " + errMsg(e)); }
  }
  if (n.type === "delay") {
    const ms = n.ms ?? 1000;
    const until = Date.now() + ms;
    opts.progress?.({ ...run, until }); // the step counts down
    const skipped = await new Promise<boolean>((r) => {
      const end = (skip: boolean) => { clearTimeout(t); waits.delete(n.id); r(skip); };
      const t = setTimeout(() => end(false), ms);
      waits.set(n.id, () => end(true));
      opts.signal?.addEventListener("abort", () => end(false), { once: true });
    });
    if (skipped) run.logs.push(`⏭ skipped the wait (${((until - Date.now()) / 1000).toFixed(1)} s left)`);
    return opts.signal?.aborted ? finish(run, t0, "failed", "Stopped") : finish(run, t0, "ok");
  }
  if (n.type === "loop") return runLoop(n, items, sc, input, opts, run, t0, lastId);
  if (n.type === "extract" || n.type === "assert") {
    // No script: values read by a path (or a JavaScript expression) from the step before and what came in — handed on as it came.
    const src = { last: sc.steps[lastId ?? ""] ?? {}, input };
    const js = await evalAll(n.type === "extract" ? jsRules(n.rules ?? []) : jsChecks(n.checks ?? []), sc, input, lastId);
    run.logs.push(...js.logs);
    if (!js.ok) return finish(run, t0, "failed", "JavaScript: " + js.error);
    run.output = input;
    sc.steps[n.name] = sc.steps[n.id] = { output: input };
    if (n.type === "assert") {
      run.tests.push(...checkAll(n.checks ?? [], src, sc, js.values, (c, name) => findExample(items, c.ref, name)));
      if (!run.tests.length) run.logs.push("No checks yet");
      const bad = failedTests(run);
      if (bad && n.soft) { run.logs.push(`⚠ ${bad} — it goes on (soft)`); return finish(run, t0, "ok"); }
      return finish(run, t0, bad ? "failed" : "ok", bad || undefined);
    }
    const x = extractAll(n.rules ?? [], src, sc, js.values);
    const env: Record<string, string> = {};
    for (const { rule, value } of x.vals) {
      const k = rule.name.trim();
      if (rule.env) env[k] = typeof value === "string" ? value : JSON.stringify(value) ?? "";
      else sc.vars[k] = value;
      run.logs.push(`${rule.env ? "env · " : ""}{{${k}}} = ${peekVar(k, value)}`);
    }
    if (Object.keys(env).length) { Object.assign(sc.env, env); opts.onEnv?.(env); }
    if (x.bad.length) return finish(run, t0, "failed", "Regex: " + x.bad.join(" · "));
    if (x.missing.length) return finish(run, t0, "failed", `Nothing found for ${x.missing.map((m) => `{{${m}}}`).join(", ")} — check its path, or make it optional`);
    if (!x.vals.length) run.logs.push("No variables yet");
    return finish(run, t0, "ok");
  }
  if (n.type === "crypto") {
    // A signature, a hash, Base64, a JWT: from its text ({{input}}: what came in; empty: that), kept as {{saveAs}} and handed on.
    const op = n.cryptoOp ?? "hmac";
    const tsc: Scope = { ...sc, vars: { ...sc.vars, input } };
    const missing = new Set<string>();
    const data = n.cryptoIn?.trim() ? fill(n.cryptoIn, tsc, missing) : typeof input === "string" ? input : input === undefined ? "" : JSON.stringify(input);
    const key = fill(n.cryptoKey ?? "", tsc, missing);
    if (missing.size) return finish(run, t0, "failed", `Not defined: ${[...missing].map((m) => `{{${m}}}`).join(", ")}`);
    if ((op === "hmac" || op === "jwtSign") && !key) return finish(run, t0, "failed", "Give it the key — e.g. {{webhookSecret}} from the environment");
    if (key.length >= 3) sc.secrets = [...new Set([...(sc.secrets ?? []), key])]; // masked in the history
    try {
      const out = await runCrypto({ op, data, key, algo: n.algorithm, encoding: n.encoding, expSec: n.expSec });
      const name = n.saveAs?.trim() || CRYPTO_OPS.find((c) => c.v === op)?.base || "result";
      sc.vars[name] = out;
      run.output = out;
      sc.steps[n.name] = sc.steps[n.id] = { output: out };
      run.logs.push(`🔑 {{${name}}} = ${peekVar(name, out)}`);
      return finish(run, t0, "ok");
    } catch (e) { return finish(run, t0, "failed", "Crypto: " + errMsg(e)); }
  }
  const o = await script(n.script ?? "", { ...ctxOf(sc), input }, sc);
  absorb(run, o, sc, opts);
  run.output = o.output !== undefined ? o.output : input; // nothing returned: what came in goes on
  sc.steps[n.name] = sc.steps[n.id] = { output: run.output };
  if (!o.ok) return finish(run, t0, "failed", o.error);
  const bad = failedTests(run);
  return finish(run, t0, bad ? "failed" : "ok", bad || undefined);
}

/** A step's condition held: run the request or flow it names with this run's variables (a token it keeps counts
 *  — an Authenticator in that flow signs the next requests too), then the step again unless onAgain is false. */
async function whenRun(n: WhenCfg, name: string, r: StepRun, items: BeeItem[], sc: Scope, opts: RunOpts, again: () => Promise<StepRun>, emit: (s: StepRun) => void): Promise<StepRun> {
  const it = items.find((i) => i.id === n.onRun && (i.kind === "request" || i.kind === "flow"));
  const goAgain = n.onAgain !== false;
  const logs = [...r.logs, `⚡ ${n.onWhen} → ${it ? it.name : "nothing picked"}${it && goAgain ? ", then again" : ""}`];
  if (!it) return { ...r, logs };
  // What Last run shows under the step: its first go, what ran, its second go.
  const chain: StepRun[] = [{ ...r, name: `${name} · first`, chain: undefined }];
  emit({ ...r, state: "running", logs, chain: [...chain] });
  let bad = "";
  if (it.kind === "request") {
    const x = await inheriting(it, items, sc, (d, s) => runRequest(d, { id: r.id + ":when", name: stepName(it.name), itemId: it.id }, s, opts));
    chain.push({ ...x, name: it.name });
    logs.push(`  ${it.name}: ${x.res ? x.res.status + " " + (x.res.statusText ?? "") : x.error ?? x.state}`);
    if (x.state !== "ok") bad = x.error ?? "failed";
  } else if (opts.within?.includes(it.id)) bad = "it leads back to itself";
  else {
    const inner: Scope = { ...sc, steps: {} };
    try {
      const ran = await runFlow(flowOf(it), items, inner, {
        ...opts, within: [...(opts.within ?? []), it.id], progress: undefined, input: undefined,
        onStep: (s) => { if (s.state !== "running") emit({ ...r, state: "running", logs, chain: [...chain, { ...s, name: `${it.name} › ${s.name}` }] }); },
      });
      chain.push(...ran.map((s) => ({ ...s, name: `${it.name} › ${s.name}` })));
      logs.push(...ran.map((s) => `  ${s.state === "ok" ? "✓" : s.state === "failed" ? "✗" : "–"} ${s.name}${s.res ? " · " + s.res.status : ""}${s.error ? " · " + s.error : ""}`));
      const f = ran.find((s) => s.state === "failed");
      if (f) bad = `${f.name}: ${f.error ?? "failed"}`;
    } catch (e) { bad = errMsg(e); }
    sc.secrets = inner.secrets; // secrets it read: masked here too
  }
  if (bad) return { ...r, state: "failed", logs, chain, error: `${it.name} failed — ${bad}` };
  if (!goAgain || opts.signal?.aborted) return { ...r, logs, chain };
  emit({ ...r, state: "running", logs, chain: [...chain] });
  const r2 = await again();
  chain.push({ ...r2, name: `${name} · again` });
  return { ...r2, logs: [...logs, ...r2.logs], chain };
}

/** A result and its when-config: if the condition holds (last = bee.steps[stepId]), the when-run; else the result as it is. */
async function whenCheck(cfg: WhenCfg | undefined, name: string, stepId: string, r: StepRun, items: BeeItem[], sc: Scope, opts: RunOpts, input: unknown, again: () => Promise<StepRun>, emit: (s: StepRun) => void): Promise<StepRun> {
  if (!cfg?.onWhen?.trim() || opts.signal?.aborted) return r;
  const w = await runScript(`const last = bee.steps[${JSON.stringify(stepId)}] ?? {};\nreturn (${cfg.onWhen});`, { ...ctxOf(sc), input });
  if (!w.ok) { r.logs.push("When: " + w.error); return r; }
  return w.output ? whenRun(cfg, name, r, items, sc, opts, again, emit) : r;
}

/** A saved request run with what its collection and folders hand down (auth, headers, scripts — US-P20.3.1): their
 *  variables under the environment's, for it only; what its scripts set in the environment still reaches the run's. */
async function inheriting(it: BeeItem, items: BeeItem[], sc: Scope, go: (r: ReqData, sc: Scope) => Promise<StepRun>): Promise<StepRun> {
  const { req, vars } = withInherited(reqOf(it), items, it);
  if (!Object.keys(vars).length) return go(req, sc);
  const sc2: Scope = { ...sc, env: { ...vars, ...sc.env } };
  try { return await go(req, sc2); } finally {
    for (const [k, v] of Object.entries(sc2.env)) if (Object.hasOwn(sc.env, k) || !Object.hasOwn(vars, k) || v !== vars[k]) sc.env[k] = v;
  }
}

/** A saved request sent on its own, with its "run a request or flow when…" (sign in again on a 401, then send again). */
export async function sendRequest(it: BeeItem, items: BeeItem[], sc: Scope, opts: RunOpts = {}, onProgress?: (r: StepRun) => void): Promise<StepRun> {
  const d = reqOf(it);
  const once = () => inheriting(it, items, sc, (r, s) => runRequest(r, { id: it.id, name: it.name, itemId: it.id }, s, opts));
  return whenCheck(d, it.name, it.id, await once(), items, sc, opts, undefined, once, onProgress ?? (() => undefined));
}

/** A saved request made ready as Send would send it (what its collection and folders hand down, its before-sending
 *  script, {{variables}}) without sending it: an interactive WebSocket / SSE session opens with it (US-P20.3.3).
 *  The run holds req (ok), or why it can't go (failed), and the script's logs. */
export async function prepareRequest(it: BeeItem, items: BeeItem[], sc: Scope, opts: RunOpts = {}): Promise<StepRun> {
  return inheriting(it, items, sc, async (r, s) => {
    const run: StepRun = { id: it.id, name: it.name, state: "running", tests: [], logs: [] };
    const t0 = performance.now();
    try {
      const req = await prepare(r, { id: it.id, name: it.name, itemId: it.id }, s, opts, run);
      return typeof req === "string" ? finish(run, t0, "failed", req) : finish(run, t0, "ok");
    } catch (e) { return finish(run, t0, "failed", errMsg(e)); }
  });
}

/** A step set to stop on an HTTP error (4xx, 5xx) its tests didn't expect: it fails — the steps after it don't run. */
function httpFail(r: StepRun): StepRun {
  const s = r.res?.status ?? 0;
  if (r.state !== "ok" || s < 400 || r.tests.length) return r;
  return { ...r, state: "failed", error: `HTTP ${s}${r.res?.statusText ? " " + r.res.statusText : ""} — the step is set to stop the flow on an HTTP error` };
}

const peek = (v: unknown, max = 80) => { const s = JSON.stringify(v) ?? String(v); return s.length > max ? s.slice(0, max - 1) + "…" : s; };
// A variable that looks like a secret: its start only, in the console.
const SECRETISH = /token|secret|passw|otp|api[-_]?key|cookie|session|jwt|signature/i;
const peekVar = (name: string, v: unknown) => (SECRETISH.test(name) && typeof v === "string" && v.length > 8 ? JSON.stringify(v.slice(0, 6) + "…") : peek(v));

/** JavaScript expressions run at once (input, last — the step before, bee.steps…): their values, in order. */
async function evalAll(exprs: string[], sc: Scope, input: unknown, lastId?: string): Promise<{ ok: boolean; error?: string; values: unknown[]; logs: string[] }> {
  if (!exprs.length) return { ok: true, values: [], logs: [] };
  const code = `const input = bee.input; const last = bee.steps[${JSON.stringify(lastId ?? "")}] ?? {};\nreturn [${exprs.map((e) => `(${e.trim() || "undefined"})`).join(",\n")}];`;
  const o = await runScript(code, { ...ctxOf(sc), input });
  return { ok: o.ok, error: o.error, values: Array.isArray(o.output) ? o.output : [], logs: o.logs };
}

/** A Loop step: the flow or request it runs — once per item of a list (each; `parallel` at once), or again while
 *  its condition holds (while; {{item}}: what the go before gave). Each go is in its chain; it hands on what each gave. */
async function runLoop(n: FlowNode, items: BeeItem[], sc: Scope, input: unknown, opts: RunOpts, run: StepRun, t0: number, lastId?: string): Promise<StepRun> {
  const target = items.find((i) => (i.kind === "flow" && i.id === n.flowRef) || (i.kind === "request" && i.id === n.ref));
  if (!target) return finish(run, t0, "failed", n.flowRef || n.ref ? "What it runs was deleted" : "Pick the flow or request it runs");
  if (target.kind === "flow" && opts.within?.includes(target.id)) return finish(run, t0, "failed", `“${target.name}” leads back to itself`);
  const whileMode = n.loopMode === "while";
  let list: unknown[] = [];
  if (!whileMode) {
    const o = await evalAll([n.items?.trim() || "input"], sc, input, lastId);
    run.logs.push(...o.logs);
    if (!o.ok) return finish(run, t0, "failed", "The list: " + o.error);
    const v = o.values[0];
    if (Array.isArray(v)) list = v;
    else if (v && typeof v === "object") list = Object.entries(v).map(([key, value]) => ({ key, value }));
    else return finish(run, t0, "failed", `The list isn't a list: ${peek(v)} — e.g. input.items, last.body.data`);
  }
  const itemAs = stepName(n.itemAs?.trim() || "item");
  const keep = { item: sc.vars[itemAs], hasItem: Object.hasOwn(sc.vars, itemAs), index: sc.vars.index, hasIndex: Object.hasOwn(sc.vars, "index") };
  const chain: StepRun[] = [];
  let failed = 0, stop = false;
  // One go: a copy of the steps so far; the variables shared (one at a time) or a copy (side by side).
  const one = async (i: number, item: unknown, vars: Record<string, unknown>): Promise<StepRun> => {
    vars[itemAs] = item;
    vars.index = i;
    const isc: Scope = { vars, env: sc.env, steps: { ...sc.steps }, secrets: sc.secrets, jar: sc.jar };
    const id = `${n.id}#${i}`, t1 = performance.now();
    if (target.kind === "request") return { ...(await sendRequest(target, items, isc, { ...opts, input: undefined, progress: undefined })), id, name: `#${i + 1} · ${target.name}` };
    try {
      const sub: Record<string, StepRun> = {};
      const ran = await runFlow(flowOf(target), items, isc, { ...opts, input: item, within: [...(opts.within ?? []), target.id], progress: undefined, onStep: (s) => { sub[s.id] = s; } });
      const last = ran.filter((s) => s.state === "ok").at(-1), bad = ran.find((s) => s.state === "failed");
      return {
        id, name: `#${i + 1}`, state: bad ? "failed" : "ok", error: bad ? `${bad.name}: ${bad.error ?? "failed"}` : undefined, sub,
        tests: ran.flatMap((s) => s.tests), logs: ran.map((s) => `${s.state === "ok" ? "✓" : s.state === "failed" ? "✗" : "–"} ${s.name}${s.res ? " · " + s.res.status : ""}${s.error ? " · " + s.error : ""}`),
        output: last?.output, req: last?.req, res: last?.res, ms: Math.round(performance.now() - t1),
      };
    } catch (e) { return { id, name: `#${i + 1}`, state: "failed", error: errMsg(e), tests: [], logs: [], ms: Math.round(performance.now() - t1) }; }
  };
  const done = (r: StepRun, i: number) => {
    chain[i] = r;
    if (r.state === "failed") { failed++; if (n.onItemFail !== "go") stop = true; }
    run.chain = chain.filter(Boolean);
    run.logs.push(`${r.state === "ok" ? "✓" : "✗"} #${i + 1}${whileMode ? "" : " " + peek(list[i], 40)}${r.error ? " · " + r.error : r.res && !r.res.error ? " · " + r.res.status : ""}`);
    opts.progress?.({ ...run, logs: [...run.logs] });
  };
  try {
    if (whileMode) {
      const max = Math.max(1, n.maxTimes ?? 100);
      let item: unknown = input;
      for (let i = 0; !stop && !opts.signal?.aborted; i++) {
        if (i >= max) { run.logs.push(`⚠ stopped after ${max} goes — the most it does`); break; }
        const r = await one(i, item, sc.vars);
        done(r, i);
        if (stop) break;
        item = r.output;
        const last = r.res && !r.res.error ? { ...stepOf(r.res), output: r.output } : { output: r.output };
        const c = await runScript(`const last = bee.input, output = last.output, index = ${i};\nreturn !!(${n.whileExpr?.trim() || "false"});`, { ...ctxOf(sc), input: last });
        run.logs.push(...c.logs);
        if (!c.ok) return finish(run, t0, "failed", "Again while: " + c.error);
        if (!c.output) break;
      }
    } else {
      const par = Math.max(1, Math.min(20, n.parallel ?? 1));
      let next = 0;
      const worker = async () => {
        while (!stop && !opts.signal?.aborted && next < list.length) {
          const i = next++;
          done(await one(i, list[i], par > 1 ? { ...sc.vars } : sc.vars), i);
        }
      };
      await Promise.all(Array.from({ length: Math.min(par, list.length) }, worker));
    }
  } finally {
    if (keep.hasItem) sc.vars[itemAs] = keep.item; else delete sc.vars[itemAs];
    if (keep.hasIndex) sc.vars.index = keep.index; else delete sc.vars.index;
  }
  const got = chain.filter(Boolean);
  const outs = got.map((c) => (c.output === undefined ? null : c.output));
  run.output = outs;
  sc.steps[n.name] = sc.steps[n.id] = { output: outs };
  run.logs.push(`${got.length} go${got.length === 1 ? "" : "es"}${failed ? ` · ${failed} failed` : ""}`);
  if (opts.signal?.aborted) return finish(run, t0, "failed", "Stopped");
  const bad = got.find((c) => c.state === "failed");
  if (bad && n.onItemFail !== "go") return finish(run, t0, "failed", `${bad.name} failed — ${bad.error ?? "see that go"}`);
  return finish(run, t0, "ok");
}

/** A request step tried again (RetryCfg): on no answer, 429 or 5xx, and — polling — while its `until` is false.
 *  Each try is one go of the step (its when-run included); Last run lists them under it. */
async function retrying(n: FlowNode, cfg: RetryCfg, first: StepRun, sc: Scope, opts: RunOpts, again: () => Promise<StepRun>, emit: (s: StepRun) => void): Promise<StepRun> {
  const times = Math.max(0, Math.min(100, cfg.times ?? 3));
  const tries: StepRun[] = [], logs: string[] = [];
  let r = first, why = await retryWhy(n, cfg, r, sc);
  while (why && tries.length < times && !opts.signal?.aborted) {
    const wait = retryWait(cfg, r, tries.length);
    tries.push(r);
    logs.push(`↻ ${why} — try ${tries.length + 1} of ${times + 1} in ${fmtMs(wait)}`);
    emit({ ...r, state: "running", logs: [...r.logs, ...logs], chain: undefined });
    await sleep(wait, opts.signal);
    if (opts.signal?.aborted) break;
    r = await again();
    why = await retryWhy(n, cfg, r, sc);
  }
  if (!tries.length) return r;
  const chain = [...tries, r].map((x, i) => ({ ...x, name: `${n.name} · try ${i + 1}`, chain: undefined }));
  const out: StepRun = { ...r, logs: [...logs, ...r.logs], chain };
  if (opts.signal?.aborted) return { ...out, state: "failed", error: "Stopped" };
  // Polling that never got there fails the step; an error status after its tries is left to "When the status is an error".
  if (why.startsWith("not yet")) return { ...out, state: "failed", error: `Still not ${cfg.until} after ${chain.length} tries` };
  return out;
}

/** Why a request step's result is tried again ("" = it isn't): no answer, 429 / 5xx, or its `until` still false. */
async function retryWhy(n: FlowNode, cfg: RetryCfg, r: StepRun, sc: Scope): Promise<string> {
  const s = r.res?.status ?? 0;
  if (cfg.onError !== false && r.res && (r.res.error || s === 429 || s >= 500)) return r.res.error ? "no answer" : `HTTP ${s}`;
  if (!cfg.until?.trim() || !r.res || r.res.error) return "";
  const w = await runScript(`const last = bee.steps[${JSON.stringify(n.id)}] ?? {};\nreturn !!(${cfg.until});`, ctxOf(sc));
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

/** What a Save step's schema reaches besides the run's variables: {{profile}} — the profile it ran as, {{data}} (and
 *  {{input}}) — what came in, and why a run stopped before it ({{_status}}, {{_error}}, {{_step}}). */
const saveVars = (opts: RunOpts, data: unknown, status = "ok", error = "", step = ""): Record<string, unknown> =>
  ({ profile: opts.profileName ?? "", data, input: data, _status: status, _error: error, _step: step });

/** A run's Save steps set to write the runs that stopped before them too, that didn't run: a record of why. */
async function keepMissed(f: FlowData, ran: StepRun[], sc: Scope, opts: RunOpts) {
  const sink = opts.saves;
  if (!sink) return;
  const missed = f.nodes.filter((n) => n.type === "save" && n.always && ran.find((s) => s.id === n.id)?.state !== "ok");
  if (!missed.length) return;
  const { collect, fromSchema } = await import("./save");
  const bad = ran.find((s) => s.state === "failed");
  for (const n of missed) {
    const path = fill(n.file ?? "", sc).trim();
    if (!path || path.includes("{{")) continue;
    const why = bad ?? ran.find((s) => s.id === n.id);
    try { collect(sink, n, path, await fromSchema(n, sc, saveVars(opts, "", bad ? "failed" : "skipped", why?.error ?? "", why?.name ?? "")), opts.row?.i); }
    catch { /* its schema can't be filled in without what it would have got */ }
  }
}

/** Runs a flow; onStep reports each step as it starts and ends. */
export async function runFlow(f: FlowData, items: BeeItem[], sc: Scope, opts: RunOpts & { onStep(s: StepRun): void }): Promise<StepRun[]> {
  const order = flowOrder(f);
  const done = new Map<string, StepRun>();
  const emit = (s: StepRun) => { done.set(s.id, s); opts.onStep({ ...s, tests: [...s.tests], logs: [...s.logs] }); };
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
    await opts.hold?.(); // paused: the next step waits for Resume
    if (opts.signal?.aborted) { emit({ ...run, state: "skipped", error: "Stopped" }); continue; }
    if (parents.length && !parents.some((p) => p.state === "ok")) { emit({ ...run, state: "skipped", error: parents.some((p) => p.route) ? "Not on the way the branch took" : "Nothing before it succeeded" }); continue; }
    const okp = parents.filter((p) => p.state === "ok").at(-1);
    const input = parents.length ? okp?.output : opts.input; // a first step: a Loop's item (unset otherwise)
    emit(run);
    if (n.when?.trim()) {
      const w = await runScript(`const input = bee.input; const last = bee.steps[${JSON.stringify(okp?.id ?? "")}] ?? {};\nreturn (${n.when});`, { ...ctxOf(sc), input });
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
    const o = { ...opts, progress: emit };
    const vb = { ...sc.vars }, eb = { ...sc.env }; // to tell what this step set
    // When its result matches: run the saved request or flow named — the step's own, else its request's — then it once more.
    const cfg = n.onWhen?.trim() ? n : n.type === "request" ? reqOf(items.find((i) => i.id === n.ref && i.kind === "request")) : undefined;
    const go = async () => whenCheck(cfg, n.name, n.id, await runNode(n, items, sc, input, o, okp?.id), items, sc, o, input, () => runNode(n, items, sc, input, o, okp?.id), emit);
    let r = await go();
    // A request step set to try again: on no answer, 429 or 5xx — or, polling, until its condition holds.
    if (n.type === "request" && n.retry) r = await retrying(n, n.retry, r, sc, o, go, emit);
    // Still an HTTP error after its when-run: the flow goes on, unless the step is set to stop there.
    if (n.onHttpError === "stop") r = httpFail(r);
    r.setVars = changes(vb, sc.vars, eb, sc.env);
    emit(r);
  }
  const out = order.map((n) => done.get(n.id)!);
  await keepMissed(f, out, sc, opts);
  return out;
}

// ---------- a folder or collection run (US-P20.4.1) ----------

/** A folder's or collection's requests and flows in the order its trees show them: in each folder its folders first
 *  (each with what's in it), then its own requests or flows, by their place. A collection: its Requests tree, then its
 *  Flows tree. */
export function collectionItems(items: BeeItem[], rootId: string): BeeItem[] {
  const root = items.find((i) => i.id === rootId);
  if (!root || (root.kind !== "folder" && root.kind !== "collection")) return [];
  const order = new Map(items.map((i, k) => [i.id, i.pos ?? (k + 1) * 1000]));
  const byOrder = (a: BeeItem, b: BeeItem) => order.get(a.id)! - order.get(b.id)!;
  const out: BeeItem[] = [], seen = new Set<string>();
  const walk = (p: string, s: Space) => {
    if (seen.has(s + ":" + p)) return;
    seen.add(s + ":" + p);
    for (const f of items.filter((i) => i.kind === "folder" && i.parent === p && folderSpace(i) === s).sort(byOrder)) walk(f.id, s);
    out.push(...items.filter((i) => i.kind === (s === "requests" ? "request" : "flow") && i.parent === p).sort(byOrder));
  };
  for (const s of root.kind === "collection" ? (["requests", "flows"] as const) : [folderSpace(root)]) walk(root.id, s);
  return out;
}

/** A saved flow run as a Flow step runs one: its own profile, its steps in `sub`, the run's variables shared. */
export function runSavedFlow(it: BeeItem, items: BeeItem[], sc: Scope, opts: RunOpts = {}): Promise<StepRun> {
  return runNode({ id: it.id, type: "flow", x: 0, y: 0, name: it.name, flowRef: it.id }, items, sc, undefined, opts);
}

/** One item of a folder's or collection's run, in one of its iterations. */
export interface ColItemRun {
  /** iteration:item id, unique in the run */ key: string;
  itemId: string; name: string; kind: "request" | "flow"; iteration: number;
  state: StepState; ms?: number; error?: string; tests: TestResult[];
  /** a request: its run; a flow: its steps, in the flow's order */
  steps: StepRun[];
}
export interface ColRunOpts extends RunOpts {
  /** how many times the list runs (rows given: once per row instead) */
  iterations: number;
  /** a data source's rows: an iteration each, its columns {{variables}} over the environment's (as Run with data) */
  rows?: Record<string, string>[];
  /** the wait between two items */
  delayMs: number;
  /** an item that fails: the ones after it don't run */
  stopOnFail: boolean;
  /** each item as it starts, goes on and ends */
  onItem(r: ColItemRun): void;
}

/** A flow's steps from a run of it (StepRun.sub), in the flow's order. */
function stepsOf(it: BeeItem, r: StepRun): StepRun[] {
  const fd = flowOf(it);
  let order = fd.nodes;
  try { order = flowOrder(fd); } catch { /* a loop: as they are */ }
  return order.map((n) => r.sub?.[n.id]).filter((s): s is StepRun => !!s);
}

/** Runs a folder's or collection's items (list, in order) one after another, `iterations` times or once per data row.
 *  In an iteration the items share bee.vars: what one sets reaches the next ones (a flow's steps too). What
 *  bee.env.set() keeps goes on to the next iterations. Each item runs as on its own: a request as Send sends it, a flow
 *  as a Flow step runs it. */
export async function runCollection(list: BeeItem[], items: BeeItem[], sc: Scope, opts: ColRunOpts): Promise<ColItemRun[]> {
  const out: ColItemRun[] = [];
  const emit = (r: ColItemRun) => opts.onItem({ ...r, tests: [...r.tests], steps: [...r.steps] });
  const vars0 = { ...sc.vars };
  const n = opts.rows?.length || Math.max(1, Math.floor(opts.iterations) || 1);
  let halt = "", first = true;
  for (let i = 0; i < n && !halt; i++) {
    const row = opts.rows?.[i];
    // A row's empty cell doesn't override (as in Run with data).
    const cols = row ? Object.fromEntries(Object.entries(row).filter(([, v]) => v !== "")) : undefined;
    const isc: Scope = { ...sc, vars: { ...vars0, $iteration: i + 1, ...(row ? { $row: row } : {}) }, env: { ...sc.env, ...cols }, steps: {} };
    const o: RunOpts = { ...opts, over: cols ?? opts.over, onEnv: (v) => { Object.assign(sc.env, v); opts.onEnv?.(v); } };
    for (const it of list) {
      const r: ColItemRun = { key: `${i + 1}:${it.id}`, itemId: it.id, name: it.name, kind: it.kind === "flow" ? "flow" : "request", iteration: i + 1, state: "running", tests: [], steps: [] };
      if (!halt && !opts.signal?.aborted) {
        if (!first && opts.delayMs > 0) await sleep(opts.delayMs, opts.signal);
        await opts.hold?.(); // paused: the next item waits for Resume
      }
      if (halt || opts.signal?.aborted) {
        const s: ColItemRun = { ...r, state: "skipped", error: opts.signal?.aborted ? "Stopped" : halt };
        out.push(s);
        emit(s);
        continue;
      }
      first = false;
      emit(r);
      const t0 = performance.now();
      let s: StepRun;
      if (it.kind === "flow") {
        s = await runSavedFlow(it, items, isc, { ...o, progress: (p) => emit({ ...r, steps: stepsOf(it, p) }) });
        r.steps = stepsOf(it, s);
        r.tests = r.steps.flatMap((x) => x.tests);
      } else {
        s = await sendRequest(it, items, isc, o, (p) => emit({ ...r, steps: [p] }));
        r.steps = [s];
        r.tests = s.tests;
      }
      r.state = s.state === "ok" ? "ok" : "failed";
      r.error = s.error;
      r.ms = s.ms ?? Math.round(performance.now() - t0);
      out.push(r);
      emit(r);
      if (r.state === "failed" && opts.stopOnFail) halt = `Not run: “${it.name}” failed`;
    }
  }
  return out;
}
