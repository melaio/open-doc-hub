// Beequest scripts: before a request is sent (change it, set variables), after
// its response (tests, transforms, variables for the next requests), and the
// script steps of a flow. Each run gets a fresh worker (script.worker.ts) with
// no network and no DOM; it's stopped when it runs too long.
import { fillScript, whyMissing, type ScriptReq, type ScriptRes, type Scope } from "./model";
import type { BeeCookie, BeeCookieEdit } from "../types";

export interface TestResult { name: string; ok: boolean; error?: string }
export interface ScriptCtx {
  request?: ScriptReq; response?: ScriptRes; vars: Record<string, unknown>; env: Record<string, string>; steps: Record<string, unknown>; input?: unknown;
  /** bee.cookies: the jar's cookies as the script starts, and the host a cookie it sets is for (its request's) */
  cookies?: { list: BeeCookie[]; host: string };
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
  /** What bee.cookies.set() and clear() changed in the jar. */
  cookies?: BeeCookieEdit;
  tests: TestResult[];
  logs: string[];
}

export const SCRIPT_TIMEOUT = 5000;

export function runScript(code: string, ctx: ScriptCtx, timeoutMs = SCRIPT_TIMEOUT): Promise<ScriptOut> {
  const none = (error?: string): ScriptOut => ({ ok: !error, error, vars: ctx.vars, env: {}, request: ctx.request, tests: [], logs: [] });
  if (!code.trim()) return Promise.resolve(none());
  // {{…}} in the code: filled in first ({{input.…}} too), so a value copied as {{steps.x.body.id}} works here as well.
  const missing = new Set<string>();
  const sc: Scope = { vars: ctx.input === undefined ? ctx.vars : { input: ctx.input, ...ctx.vars }, env: ctx.env, steps: ctx.steps as Scope["steps"] };
  code = fillScript(code, sc, missing);
  // Said in its console, with where the path stops — so a {{…}} left as typed isn't a mystery.
  const warn = [...missing].map((m) => `⚠ not filled in: {{${m}}} — ${whyMissing(m, sc) || "nothing there in this run"}`);
  return new Promise((resolve) => {
    let w: Worker;
    try { w = new Worker(new URL("./script.worker.ts", import.meta.url), { type: "module" }); } catch (e) { resolve(none(`scripts can't run here: ${e instanceof Error ? e.message : String(e)}`)); return; }
    const timer = setTimeout(() => done(none(`the script ran longer than ${timeoutMs / 1000} s and was stopped`)), timeoutMs);
    function done(o: ScriptOut) { clearTimeout(timer); w.terminate(); resolve(warn.length ? { ...o, logs: [...warn, ...o.logs] } : o); }
    w.onmessage = (e: MessageEvent<ScriptOut>) => done(e.data);
    w.onerror = (e) => { e.preventDefault(); done(none(e.message || "the script couldn't start")); };
    w.postMessage({ code, ctx: JSON.parse(JSON.stringify(ctx)) });
  });
}
