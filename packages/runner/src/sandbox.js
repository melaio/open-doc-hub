// The script sandbox (US-H1.5/AC6). script.ts runs this file in a fresh isolated-vm isolate per script — no require,
// no process, no file system, no network, no timers — then calls __run(json) and reads back the JSON it answers.
// Ported from melaio-one/frontend/src/lib/beequest/script.worker.ts (and bee.cookies from cookies.ts), the bodies kept
// as Melaio writes them so a test passes or fails here as it does in Melaio. What differs: it is called as
// __run(json) and answers JSON, instead of messages.
"use strict";

const show = (v) => {
  if (typeof v === "string") return JSON.stringify(v);
  try { const s = JSON.stringify(v); return s === undefined ? String(v) : s.length > 120 ? s.slice(0, 117) + "…" : s; } catch { return String(v); }
};
const full = (v) => {
  try { const s = JSON.stringify(v, null, 2); return s === undefined ? String(v) : s.length > 4000 ? s.slice(0, 4000) + "…" : s; } catch { return String(v); }
};
const plain = (v) => {
  if (v === undefined) return undefined;
  try { return JSON.parse(JSON.stringify(v)); } catch { return String(v); }
};
const msg = (e) => (e instanceof Error ? e.message : String(e));
const kind = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

function deepEq(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEq(a[k], b[k]));
}

function at(v, path) {
  let cur = v;
  for (const p of path.split(".").filter(Boolean)) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[p];
  }
  return cur;
}

/** bee.expect: Jest's matchers people use most. */
function expect(actual) {
  const make = (neg) => {
    const check = (ok, what) => { if (ok === neg) throw new Error(`expected ${show(actual)} ${neg ? "not " : ""}${what}`); };
    return {
      toBe: (v) => check(Object.is(actual, v), `to be ${show(v)}`),
      toEqual: (v) => check(deepEq(actual, v), `to equal ${show(v)}`),
      toBeTruthy: () => check(!!actual, "to be truthy"),
      toBeFalsy: () => check(!actual, "to be falsy"),
      toBeDefined: () => check(actual !== undefined, "to be defined"),
      toBeUndefined: () => check(actual === undefined, "to be undefined"),
      toBeNull: () => check(actual === null, "to be null"),
      toBeGreaterThan: (n) => check(Number(actual) > n, `to be greater than ${n}`),
      toBeGreaterThanOrEqual: (n) => check(Number(actual) >= n, `to be at least ${n}`),
      toBeLessThan: (n) => check(Number(actual) < n, `to be less than ${n}`),
      toBeLessThanOrEqual: (n) => check(Number(actual) <= n, `to be at most ${n}`),
      toContain: (v) => check(typeof actual === "string" ? actual.includes(String(v)) : Array.isArray(actual) && actual.some((x) => deepEq(x, v)), `to contain ${show(v)}`),
      toMatch: (re) => check((typeof re === "string" ? new RegExp(re) : re).test(String(actual)), `to match ${re}`),
      toHaveLength: (n) => check(actual?.length === n, `to have length ${n}`),
      toHaveProperty: (p, ...v) => { const got = at(actual, p); check(got !== undefined && (v.length === 0 || deepEq(got, v[0])), `to have property ${p}${v.length ? " = " + show(v[0]) : ""}`); },
      toBeOneOf: (list) => check(list.some((x) => deepEq(x, actual)), `to be one of ${show(list)}`),
    };
  };
  return Object.assign(make(false), { not: make(true) });
}

/** pm.expect: enough of Chai's chains for imported Postman tests. */
function chai(actual) {
  let neg = false, deep = false;
  const c = {};
  const check = (ok, what) => { if (ok === neg) throw new Error(`expected ${show(actual)} ${neg ? "not " : ""}${what}`); return c; };
  const prop = (name, get) => Object.defineProperty(c, name, { get });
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
  const eq = (v) => check(deep ? deepEq(actual, v) : Object.is(actual, v), `to equal ${show(v)}`);
  const inc = (v) => check(typeof actual === "string" ? actual.includes(String(v))
    : Array.isArray(actual) ? actual.some((x) => deepEq(x, v))
    : !!actual && typeof actual === "object" && !!v && typeof v === "object" && Object.entries(v).every(([k, x]) => deepEq(actual[k], x)), `to include ${show(v)}`);
  const gt = (n) => check(Number(actual) > n, `to be above ${n}`);
  const lt = (n) => check(Number(actual) < n, `to be below ${n}`);
  const typ = (t) => check(kind(actual) === t.toLowerCase(), `to be a ${t}`);
  Object.assign(c, {
    equal: eq, equals: eq, eq,
    eql: (v) => check(deepEq(actual, v), `to deeply equal ${show(v)}`),
    include: inc, includes: inc, contain: inc, contains: inc,
    property: (p, ...v) => check(!!actual && typeof actual === "object" && p in actual && (v.length === 0 || deepEq(actual[p], v[0])), `to have property ${p}`),
    above: gt, gt, greaterThan: gt, below: lt, lt, lessThan: lt,
    least: (n) => check(Number(actual) >= n, `to be at least ${n}`),
    most: (n) => check(Number(actual) <= n, `to be at most ${n}`),
    a: typ, an: typ,
    match: (re) => check(re.test(String(actual)), `to match ${re}`),
    lengthOf: (n) => check(actual?.length === n, `to have length ${n}`),
    oneOf: (list) => check(list.some((x) => deepEq(x, actual)), `to be one of ${show(list)}`),
  });
  return c;
}

// bee.cookies, as cookies.ts's scriptCookies: the hub keeps no cookie jar, so a script starts with none.
const sameCookie = (a, b) => a.name === b.name && a.domain === b.domain && a.path === b.path;
const live = (c, now) => !c.expires || c.expires > now;
function scriptCookies(start, host, now = Date.now()) {
  let list = start.filter((c) => live(c, now));
  const e = {};
  const api = {
    get: (name) => list.find((c) => c.name === name)?.value,
    has: (name) => list.some((c) => c.name === name),
    all: () => list.map((c) => ({ ...c })),
    set(name, value, o = {}) {
      const domain = (o.domain ?? host).trim().replace(/^\./, "").toLowerCase();
      if (!name || !domain) throw new Error("bee.cookies.set(name, value, { domain }) — it needs a name, and a domain when there's no request");
      const expires = o.maxAge !== undefined ? now + o.maxAge * 1000 : o.expires !== undefined ? new Date(o.expires).getTime() : undefined;
      if (expires !== undefined && !Number.isFinite(expires)) throw new Error(`bee.cookies.set: ${String(o.expires)} isn't a date`);
      const c = { name, value: String(value), domain, path: o.path || "/", hostOnly: !o.domain, expires: expires === undefined ? undefined : Math.max(1, expires), secure: o.secure, httpOnly: o.httpOnly };
      list = list.filter((x) => !sameCookie(x, c));
      if (live(c, now)) list.push(c);
      e.set = [...(e.set ?? []).filter((x) => !sameCookie(x, c)), c];
    },
    clear(name) {
      if (name === undefined) { list = []; e.clear = true; e.set = []; e.remove = []; return; }
      e.remove = [...(e.remove ?? []), ...list.filter((c) => c.name === name)];
      e.set = (e.set ?? []).filter((c) => c.name !== name);
      list = list.filter((c) => c.name !== name);
    },
  };
  return { api, edit: () => (e.clear || e.remove?.length || e.set?.length ? e : undefined) };
}

const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor;

globalThis.__run = async (input) => {
  const { code, ctx } = JSON.parse(input);
  const logs = [];
  const tests = [];
  const waits = [];
  const vars = { ...ctx.vars };
  const env = {};
  let output;
  const line = (a) => a.map((x) => (typeof x === "string" ? x : full(x))).join(" ");
  const say = (prefix) => (...a) => { if (logs.length < 500) logs.push(prefix + line(a)); };
  const console = { log: say(""), info: say(""), debug: say(""), warn: say("⚠ "), error: say("✖ ") };
  const test = (name, fn) => {
    const pass = () => void tests.push({ name, ok: true });
    const fail = (x) => void tests.push({ name, ok: false, error: msg(x) });
    try {
      const r = fn();
      if (r && typeof r.then === "function") waits.push(r.then(pass, fail));
      else pass();
    } catch (x) { fail(x); }
  };
  const res = ctx.response;
  const response = res && { ...res, json: () => JSON.parse(res.body), text: () => res.body, header: (k) => res.headers[k.toLowerCase()] };
  const getVar = (k) => vars[k];
  const setVar = (k, v) => { vars[k] = v; };
  const unsetVar = (k) => { delete vars[k]; };
  const getEnv = (k) => (k in env ? env[k] : ctx.env[k]);
  const setEnv = (k, v) => { env[k] = typeof v === "string" ? v : JSON.stringify(v); };
  const jar = scriptCookies(ctx.cookies?.list ?? [], ctx.cookies?.host ?? "");
  const bee = {
    request: ctx.request, response, input: ctx.input, steps: ctx.steps,
    vars: { get: getVar, set: setVar, unset: unsetVar, all: () => ({ ...vars }) },
    env: { get: getEnv, set: setEnv },
    cookies: jar.api,
    test, expect,
    get output() { return output; },
    set output(v) { output = v; },
  };
  const store = { get: getVar, set: setVar, unset: unsetVar };
  const pm = {
    request: ctx.request,
    response: response && {
      code: response.status, status: response.statusText, responseTime: response.timeMs,
      json: response.json, text: response.text, headers: { get: response.header },
      to: {
        have: { status: (n) => { if (response.status !== n) throw new Error(`expected status ${n}, got ${response.status}`); } },
        be: { get ok() { if (response.status < 200 || response.status > 299) throw new Error(`expected a 2xx status, got ${response.status}`); return true; } },
      },
    },
    environment: { get: getEnv, set: setEnv, unset: (k) => { delete env[k]; } },
    variables: { get: (k) => getVar(k) ?? getEnv(k), set: setVar, unset: unsetVar },
    collectionVariables: store, globals: store,
    test, expect: chai,
  };
  const send = (ok, error) => {
    const vOut = {};
    for (const [k, v] of Object.entries(vars)) vOut[k] = plain(v);
    return JSON.stringify({ ok, error, vars: vOut, env, request: plain(bee.request), output: plain(output), tests, logs, cookies: jar.edit() });
  };
  try {
    const ret = await new AsyncFunction("bee", "pm", "console", code)(bee, pm, console);
    await Promise.all(waits);
    if (ret !== undefined) output = ret;
    return send(true);
  } catch (x) {
    await Promise.allSettled(waits);
    return send(false, msg(x));
  }
};
