// Scripts (US-H1.5/AC6): before a request is sent, after its response (tests), and a flow's script, branch and
// condition steps. Melaio runs each in a fresh Web Worker; the hub runs each in a fresh isolated-vm isolate — a V8
// isolate of its own, with a heap limit, no require, no process, no file system, no network — running sandbox.js
// (Melaio's script.worker.ts). It is stopped at the time limit, even inside an endless loop, by disposing the isolate.
// Needs node --no-node-snapshot (isolated-vm's README).
import { readFileSync } from "node:fs";
import ivm from "isolated-vm";
import { reasonOf } from "./limits";
import { fillScript, whyMissing, type Scope, type ScriptReq, type ScriptRes } from "./model";
import type { TestResult } from "./types";

const SANDBOX = readFileSync(new URL("./sandbox.js", import.meta.url), "utf8");

export const SCRIPT_TIMEOUT = 5000;
export const SCRIPT_MEMORY_MB = 64;

export interface ScriptCtx {
  request?: ScriptReq; response?: ScriptRes; vars: Record<string, unknown>; env: Record<string, string>; steps: Record<string, unknown>; input?: unknown;
  /** bee.cookies: the jar's cookies as the script starts (the hub keeps none) */
  cookies?: { list: unknown[]; host: string };
}
export interface ScriptOut {
  ok: boolean; error?: string;
  /** The run's variables after the script (bee.vars). */
  vars: Record<string, unknown>;
  /** What bee.env.set() set. */
  env: Record<string, string>;
  request?: ScriptReq;
  /** bee.output, or what the script returned. */
  output?: unknown;
  cookies?: unknown;
  tests: TestResult[];
  logs: string[];
}
export interface ScriptLimits {
  /** stopped after this long (SCRIPT_TIMEOUT) */
  timeoutMs?: number;
  /** the isolate's heap limit (SCRIPT_MEMORY_MB, at least 8) */
  memoryMb?: number;
  /** the run's: stops the script when the run stops */
  signal?: AbortSignal;
}

export async function runScript(code: string, ctx: ScriptCtx, lim: ScriptLimits = {}): Promise<ScriptOut> {
  const timeoutMs = lim.timeoutMs ?? SCRIPT_TIMEOUT;
  const memoryMb = Math.max(8, lim.memoryMb ?? SCRIPT_MEMORY_MB);
  const none = (error?: string): ScriptOut => ({ ok: !error, error, vars: ctx.vars, env: {}, request: ctx.request, tests: [], logs: [] });
  if (!code.trim()) return none();
  // {{…}} in the code: filled in first ({{input.…}} too), so a value copied as {{steps.x.body.id}} works here as well.
  const missing = new Set<string>();
  const sc: Scope = { vars: ctx.input === undefined ? ctx.vars : { input: ctx.input, ...ctx.vars }, env: ctx.env, steps: ctx.steps as Scope["steps"] };
  code = fillScript(code, sc, missing);
  // Said in its console, with where the path stops — so a {{…}} left as typed isn't a mystery.
  const warn = [...missing].map((m) => `⚠ not filled in: {{${m}}} — ${whyMissing(m, sc) || "nothing there in this run"}`);
  const o = await isolated(code, ctx, timeoutMs, memoryMb, none, lim.signal);
  return warn.length ? { ...o, logs: [...warn, ...o.logs] } : o;
}

async function isolated(code: string, ctx: ScriptCtx, timeoutMs: number, memoryMb: number, none: (error?: string) => ScriptOut, signal?: AbortSignal): Promise<ScriptOut> {
  if (signal?.aborted) return none(reasonOf(signal));
  const slow = `the script ran longer than ${timeoutMs / 1000} s and was stopped`;
  const isolate = new ivm.Isolate({ memoryLimit: memoryMb });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    const context = await isolate.createContext();
    await (await isolate.compileScript(SANDBOX)).run(context, { timeout: timeoutMs });
    const run = await context.global.get("__run", { reference: true });
    // The script runs on the isolate's own thread: this timer (and the run's signal) can end it by disposing the
    // isolate, which stops even `for (;;) {}` after an await.
    const stop = new Promise<ScriptOut>((resolve) => {
      timer = setTimeout(() => resolve(none(slow)), timeoutMs);
      if (signal) {
        onAbort = () => resolve(none(reasonOf(signal)));
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });
    const go = run.apply(undefined, [JSON.stringify({ code, ctx })], { timeout: timeoutMs, result: { promise: true } })
      .then((text: unknown) => JSON.parse(String(text)) as ScriptOut);
    go.catch(() => undefined); // once stop won, its rejection (the isolate disposed) isn't news
    return await Promise.race([go, stop]);
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (/timed out/i.test(m)) return none(slow);
    if (/memory limit/i.test(m)) return none(`the script used more than ${memoryMb} MB and was stopped`);
    return none(`the script couldn't run: ${m}`);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    if (!isolate.isDisposed) isolate.dispose();
  }
}
