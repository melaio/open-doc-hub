// Runs one Beequest script away from the app: a worker of its own per run
// (script.ts ends it when it runs too long), with no network — fetch, XHR,
// WebSocket and friends are gone before the script sees anything — and no DOM.
// It gets `bee` (and `pm`: enough of Postman's API for imported scripts) and
// sends back what it changed: variables, the request, its output, tests, logs.
import type { ScriptCtx, ScriptOut, TestResult } from "./script";
import { scriptCookies } from "./cookies";

const g = self as unknown as Record<string, unknown> & { onmessage: ((e: MessageEvent<{ code: string; ctx: ScriptCtx }>) => void) | null; postMessage(m: ScriptOut): void };
for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches", "BroadcastChannel", "Worker", "SharedWorker"]) {
  try { Object.defineProperty(g, k, { value: undefined, configurable: false, writable: false }); } catch { /* not in this engine */ }
}

const show = (v: unknown): string => {
  if (typeof v === "string") return JSON.stringify(v);
  try { const s = JSON.stringify(v); return s === undefined ? String(v) : s.length > 120 ? s.slice(0, 117) + "…" : s; } catch { return String(v); }
};
const full = (v: unknown): string => {
  try { const s = JSON.stringify(v, null, 2); return s === undefined ? String(v) : s.length > 4000 ? s.slice(0, 4000) + "…" : s; } catch { return String(v); }
};
const plain = (v: unknown): unknown => {
  if (v === undefined) return undefined;
  try { return JSON.parse(JSON.stringify(v)); } catch { return String(v); }
};
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const kind = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

function deepEq(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEq((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function at(v: unknown, path: string): unknown {
  let cur = v;
  for (const p of path.split(".").filter(Boolean)) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

/** bee.expect: Jest's matchers people use most. */
function expect(actual: unknown) {
  const make = (neg: boolean) => {
    const check = (ok: boolean, what: string) => { if (ok === neg) throw new Error(`expected ${show(actual)} ${neg ? "not " : ""}${what}`); };
    return {
      toBe: (v: unknown) => check(Object.is(actual, v), `to be ${show(v)}`),
      toEqual: (v: unknown) => check(deepEq(actual, v), `to equal ${show(v)}`),
      toBeTruthy: () => check(!!actual, "to be truthy"),
      toBeFalsy: () => check(!actual, "to be falsy"),
      toBeDefined: () => check(actual !== undefined, "to be defined"),
      toBeUndefined: () => check(actual === undefined, "to be undefined"),
      toBeNull: () => check(actual === null, "to be null"),
      toBeGreaterThan: (n: number) => check(Number(actual) > n, `to be greater than ${n}`),
      toBeGreaterThanOrEqual: (n: number) => check(Number(actual) >= n, `to be at least ${n}`),
      toBeLessThan: (n: number) => check(Number(actual) < n, `to be less than ${n}`),
      toBeLessThanOrEqual: (n: number) => check(Number(actual) <= n, `to be at most ${n}`),
      toContain: (v: unknown) => check(typeof actual === "string" ? actual.includes(String(v)) : Array.isArray(actual) && actual.some((x) => deepEq(x, v)), `to contain ${show(v)}`),
      toMatch: (re: RegExp | string) => check((typeof re === "string" ? new RegExp(re) : re).test(String(actual)), `to match ${re}`),
      toHaveLength: (n: number) => check((actual as { length?: unknown } | null)?.length === n, `to have length ${n}`),
      toHaveProperty: (p: string, ...v: unknown[]) => { const got = at(actual, p); check(got !== undefined && (v.length === 0 || deepEq(got, v[0])), `to have property ${p}${v.length ? " = " + show(v[0]) : ""}`); },
      toBeOneOf: (list: unknown[]) => check(list.some((x) => deepEq(x, actual)), `to be one of ${show(list)}`),
    };
  };
  return Object.assign(make(false), { not: make(true) });
}

/** pm.expect: enough of Chai's chains for imported Postman tests. */
function chai(actual: unknown) {
  let neg = false, deep = false;
  const c: Record<string, unknown> = {};
  const check = (ok: boolean, what: string) => { if (ok === neg) throw new Error(`expected ${show(actual)} ${neg ? "not " : ""}${what}`); return c; };
  const prop = (name: string, get: () => unknown) => Object.defineProperty(c, name, { get });
  for (const w of ["to", "be", "been", "is", "that", "which", "and", "has", "have", "with", "at", "of", "same", "does", "still"]) prop(w, () => c);
  prop("not", () => { neg = !neg; return c; });
  prop("deep", () => { deep = true; return c; });
  prop("ok", () => check(!!actual, "to be ok"));
  prop("true", () => check(actual === true, "to be true"));
  prop("false", () => check(actual === false, "to be false"));
  prop("null", () => check(actual === null, "to be null"));
  prop("undefined", () => check(actual === undefined, "to be undefined"));
  prop("exist", () => check(actual != null, "to exist"));
  prop("empty", () => check(actual == null || (typeof actual === "object" ? Object.keys(actual).length === 0 : String(actual).length === 0), "to be empty"));
  const eq = (v: unknown) => check(deep ? deepEq(actual, v) : Object.is(actual, v), `to equal ${show(v)}`);
  const inc = (v: unknown) => check(typeof actual === "string" ? actual.includes(String(v))
    : Array.isArray(actual) ? actual.some((x) => deepEq(x, v))
    : !!actual && typeof actual === "object" && !!v && typeof v === "object" && Object.entries(v).every(([k, x]) => deepEq((actual as Record<string, unknown>)[k], x)), `to include ${show(v)}`);
  const gt = (n: number) => check(Number(actual) > n, `to be above ${n}`);
  const lt = (n: number) => check(Number(actual) < n, `to be below ${n}`);
  const typ = (t: string) => check(kind(actual) === t.toLowerCase(), `to be a ${t}`);
  Object.assign(c, {
    equal: eq, equals: eq, eq,
    eql: (v: unknown) => check(deepEq(actual, v), `to deeply equal ${show(v)}`),
    include: inc, includes: inc, contain: inc, contains: inc,
    property: (p: string, ...v: unknown[]) => check(!!actual && typeof actual === "object" && p in actual && (v.length === 0 || deepEq((actual as Record<string, unknown>)[p], v[0])), `to have property ${p}`),
    above: gt, gt, greaterThan: gt, below: lt, lt, lessThan: lt,
    least: (n: number) => check(Number(actual) >= n, `to be at least ${n}`),
    most: (n: number) => check(Number(actual) <= n, `to be at most ${n}`),
    a: typ, an: typ,
    match: (re: RegExp) => check(re.test(String(actual)), `to match ${re}`),
    lengthOf: (n: number) => check((actual as { length?: unknown } | null)?.length === n, `to have length ${n}`),
    oneOf: (list: unknown[]) => check(list.some((x) => deepEq(x, actual)), `to be one of ${show(list)}`),
  });
  return c;
}

const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (...args: string[]) => (...a: unknown[]) => Promise<unknown>;

g.onmessage = async (e) => {
  const { code, ctx } = e.data;
  const logs: string[] = [];
  const tests: TestResult[] = [];
  const waits: Promise<void>[] = [];
  const vars: Record<string, unknown> = { ...ctx.vars };
  const env: Record<string, string> = {};
  let output: unknown;
  const line = (a: unknown[]) => a.map((x) => (typeof x === "string" ? x : full(x))).join(" ");
  const say = (prefix: string) => (...a: unknown[]) => { if (logs.length < 500) logs.push(prefix + line(a)); };
  const console = { log: say(""), info: say(""), debug: say(""), warn: say("⚠ "), error: say("✖ ") };
  const test = (name: string, fn: () => unknown) => {
    const pass = () => void tests.push({ name, ok: true });
    const fail = (x: unknown) => void tests.push({ name, ok: false, error: msg(x) });
    try {
      const r = fn();
      if (r && typeof (r as Promise<unknown>).then === "function") waits.push((r as Promise<unknown>).then(pass, fail));
      else pass();
    } catch (x) { fail(x); }
  };
  const res = ctx.response;
  const response = res && { ...res, json: () => JSON.parse(res.body) as unknown, text: () => res.body, header: (k: string) => res.headers[k.toLowerCase()] };
  const getVar = (k: string) => vars[k];
  const setVar = (k: string, v: unknown) => { vars[k] = v; };
  const unsetVar = (k: string) => { delete vars[k]; };
  const getEnv = (k: string) => (k in env ? env[k] : ctx.env[k]);
  const setEnv = (k: string, v: unknown) => { env[k] = typeof v === "string" ? v : JSON.stringify(v); };
  const jar = scriptCookies(ctx.cookies?.list ?? [], ctx.cookies?.host ?? "");
  const bee = {
    request: ctx.request, response, input: ctx.input, steps: ctx.steps,
    vars: { get: getVar, set: setVar, unset: unsetVar, all: () => ({ ...vars }) },
    env: { get: getEnv, set: setEnv },
    cookies: jar.api,
    test, expect,
    get output() { return output; },
    set output(v: unknown) { output = v; },
  };
  const store = { get: getVar, set: setVar, unset: unsetVar };
  const pm = {
    request: ctx.request,
    response: response && {
      code: response.status, status: response.statusText, responseTime: response.timeMs,
      json: response.json, text: response.text, headers: { get: response.header },
      to: {
        have: { status: (n: number) => { if (response.status !== n) throw new Error(`expected status ${n}, got ${response.status}`); } },
        be: { get ok() { if (response.status < 200 || response.status > 299) throw new Error(`expected a 2xx status, got ${response.status}`); return true; } },
      },
    },
    environment: { get: getEnv, set: setEnv, unset: (k: string) => { delete env[k]; } },
    variables: { get: (k: string) => getVar(k) ?? getEnv(k), set: setVar, unset: unsetVar },
    collectionVariables: store, globals: store,
    test, expect: chai,
  };
  const send = (ok: boolean, error?: string) => {
    const vOut: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(vars)) vOut[k] = plain(v);
    g.postMessage({ ok, error, vars: vOut, env, request: plain(bee.request) as ScriptCtx["request"], output: plain(output), tests, logs, cookies: jar.edit() });
  };
  try {
    const ret = await new AsyncFunction("bee", "pm", "console", code)(bee, pm, console);
    await Promise.all(waits);
    if (ret !== undefined) output = ret;
    send(true);
  } catch (x) {
    await Promise.allSettled(waits);
    send(false, msg(x));
  }
};
