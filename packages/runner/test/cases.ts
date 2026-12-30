// US-H1.5/AC3: notebooks, an environment and a mock API, run by Melaio's own beequest/run.ts (scripts/golden.ts →
// golden/melaio-run.json) and by the hub's runner (request.test.ts, flow.test.ts). The results must be the same: each
// request's resolved URL, headers and body, and pass/fail per test. Pure data: golden.ts imports it without the runner.
import { fileURLToPath } from "node:url";
import type { BeeItem } from "@beepost-hub/format";

/** The mock API's origin in the golden file (the hub's real mock server's origin is written as this). */
export const MOCK = "http://mock.test";
export const GOLDEN_FILE = fileURLToPath(new URL("./golden/melaio-run.json", import.meta.url));

export interface Case { name: string; target: BeeItem; items: BeeItem[]; env: Record<string, string>; secrets: string[] }
export interface MockReq { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: string }
export interface MockRes { status: number; headers: Record<string, string>; body: string }

const jsonRes = (status: number, body: unknown): MockRes => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** The mock API: the same answer for Melaio's runner (in memory) and the hub's (over HTTP). It echoes only what the
 *  request carries itself, never what a transport adds (Host, Connection…). */
export function respond(q: MockReq): MockRes {
  const [path, query = ""] = q.url.split("?");
  const h = (k: string) => { const v = q.headers[k]; return Array.isArray(v) ? v.join(", ") : v ?? null; };
  if (q.method === "POST" && path === "/login") {
    const user = (JSON.parse(q.body || "{}") as { user?: string }).user ?? "";
    return user ? jsonRes(200, { token: `tok-${user}`, user }) : jsonRes(401, { error: "who?" });
  }
  if (path === "/items") return jsonRes(200, { items: [{ id: 1, name: "apple" }, { id: 2, name: "pear" }], total: 2, auth: h("authorization") });
  if (path.startsWith("/status/")) return jsonRes(Number(path.slice(8)) || 500, { error: "as asked" });
  return jsonRes(200, { method: q.method, path, query, body: q.body, auth: h("authorization"), key: h("x-api-key"), type: h("content-type"), trace: h("x-trace") });
}

/** A request notebook as format's notebookItem makes it: its test cells are its after-response script. */
const request = (file: string, name: string, data: Record<string, unknown>, tests: string[] = []): BeeItem =>
  ({ id: `repo:${file}`, kind: "request", name, data: { ...data, post: tests.join("\n\n") } });

const login = request("login.json", "Login", { method: "POST", url: "{{baseUrl}}/login", body: { mode: "json", text: '{"user": "{{user}}"}', form: [] } });
const items = request("items.json", "Items", {
  method: "GET", url: "{{baseUrl}}/items", headers: [{ key: "Authorization", value: "Bearer {{steps.login.body.token}}" }],
}, ['bee.test("two items", () => bee.expect(bee.response.json().total).toBe(2));', 'bee.test("signed in", () => bee.expect(bee.response.json().auth).toBe("Bearer tok-ann"));']);

/** login → pick (script) → check (branch: many / one / else) → wait → skipme (Run only if false: passed over) → list
 *  (request + step script) → sum (reads steps.list.body); check → single (one). */
function flow(file: string, pick: string): BeeItem {
  return {
    id: `repo:${file}`, kind: "flow", name: file, data: {
      nodes: [
        { id: "n1", type: "request", name: "login", ref: "repo:login.json", x: 0, y: 0 },
        { id: "n2", type: "script", name: "pick", script: pick, x: 100, y: 0 },
        { id: "n3", type: "branch", name: "check", x: 200, y: 0, cases: [{ id: "many", label: "many", when: "input.n > 1" }, { id: "one", label: "one", when: "input.n === 1" }] },
        { id: "n4", type: "delay", name: "wait", ms: 20, x: 300, y: 0 },
        { id: "n5", type: "script", name: "single", script: 'bee.vars.set("way", "one"); return "single";', x: 300, y: 100 },
        { id: "n6", type: "script", name: "skipme", script: "return 0;", when: "false", onFalse: "go", x: 400, y: 0 },
        { id: "n7", type: "request", name: "list", ref: "repo:items.json", x: 500, y: 0, script: 'bee.test("first is apple", () => bee.expect(bee.response.json().items[0].name).toBe("apple"));' },
        { id: "n8", type: "script", name: "sum", x: 600, y: 0, script: 'bee.test("sees the list", () => bee.expect(bee.steps.list.body.total).toBe(2));\nbee.test("token kept", () => bee.expect(bee.vars.get("token")).toBe("tok-ann"));\nreturn bee.steps.list.body.items.length;' },
      ],
      edges: [
        { from: "n1", to: "n2" }, { from: "n2", to: "n3" },
        { from: "n3", to: "n4", port: "many" }, { from: "n3", to: "n5", port: "one" },
        { from: "n4", to: "n6" }, { from: "n6", to: "n7" }, { from: "n7", to: "n8" },
      ],
    },
  };
}

const SECRETS = { apiKey: "sk-golden-123", password: "p4ss-word" };

/** The cases, their mock API at `origin`. */
export function CASES(origin: string): Case[] {
  const env = { baseUrl: origin, user: "ann", region: "eu", ...SECRETS };
  const secrets = Object.values(SECRETS);
  const one = (name: string, target: BeeItem): Case => ({ name, target, items: [target], env, secrets });
  const flows = (name: string, target: BeeItem): Case => ({ name, target, items: [target, login, items], env, secrets });
  return [
    one("request: variables, params, headers, a JSON body with comments", request("vars.json", "Vars", {
      method: "POST", url: "{{baseUrl}}/users/{{user}}?x=1",
      params: [{ key: "region", value: "{{region}}" }, { key: "off", value: "x", off: true }],
      headers: [{ key: "X-Api-Key", value: "{{apiKey}}" }, { key: "X-Trace", value: "t-{{user}}" }],
      body: { mode: "json", text: '{\n  // who\n  "name": "{{user}}",\n  "tags": ["a", "b",],\n}', form: [] },
    }, [
      'bee.test("status 200", () => bee.expect(bee.response.status).toBe(200));',
      'bee.test("query", () => bee.expect(bee.response.json().query).toBe("x=1&region=eu"));',
      'bee.test("json body", () => bee.expect(JSON.parse(bee.response.json().body)).toEqual({ name: "ann", tags: ["a", "b"] }));',
      'bee.test("key arrived", () => bee.expect(bee.response.json().key).toBe("{{apiKey}}"));',
      'bee.test("fails on purpose", () => bee.expect(bee.response.json().path).toBe("/users/bob"));',
    ])),
    one("request: basic auth, a form body, pm tests", request("form.json", "Form", {
      method: "POST", url: "{{baseUrl}}/form",
      auth: { type: "basic", user: "{{user}}", pass: "{{password}}" },
      body: { mode: "form", text: "", form: [{ key: "a", value: "{{region}}" }, { key: "b c", value: "x&y" }] },
    }, [
      'pm.test("form", () => pm.expect(pm.response.json().body).to.equal("a=eu&b%20c=x%26y"));',
      'pm.test("basic", () => pm.expect(pm.response.json().auth).to.match(/^Basic /));',
      'pm.test("status", () => pm.response.to.have.status(200));',
      'pm.test("wrong type", () => pm.expect(pm.response.json().type).to.equal("application/json"));',
    ])),
    one("request: a before-sending script and a bearer token", request("pre.json", "Pre", {
      method: "GET", url: "{{baseUrl}}/n/{{n}}",
      auth: { type: "bearer", token: "{{apiKey}}" },
      pre: 'bee.vars.set("n", 7);\nbee.request.headers["X-Trace"] = "pre-" + bee.vars.get("n");',
    }, [
      'bee.test("n filled", () => bee.expect(bee.response.json().path).toBe("/n/7"));',
      'bee.test("bearer", () => bee.expect(bee.response.json().auth).toBe("Bearer {{apiKey}}"));',
      'bee.test("trace", () => bee.expect(bee.response.json().trace).toBe("pre-7"));',
    ])),
    one("request: an undefined variable and a 404", request("missing.json", "Missing", {
      method: "GET", url: "{{baseUrl}}/status/404", headers: [{ key: "X-Missing", value: "{{nope}}" }],
    }, [
      'pm.test("404", () => pm.response.to.have.status(404));',
      'bee.test("under 400", () => bee.expect(bee.response.status).toBeLessThan(400));',
    ])),
    one("request: an API key in the query, a text body", request("query.json", "Query", {
      method: "POST", url: "{{baseUrl}}/echo",
      auth: { type: "header", header: "api_key", value: "{{apiKey}}", in: "query" },
      body: { mode: "text", text: "hello {{user}}", form: [] },
    }, [
      'bee.test("key in the query", () => bee.expect(bee.response.json().query).toBe("api_key={{apiKey}}"));',
      'bee.test("text", () => bee.expect(bee.response.json().type).toBe("text/plain; charset=utf-8"));',
      'bee.test("body", () => bee.expect(bee.response.json().body).toBe("hello ann"));',
    ])),
    flows("flow: login, script, branch, wait, Run only if, step script, steps.<name>", flow("flows/many.json",
      'const t = bee.input.token;\nbee.vars.set("token", t);\nbee.test("got a token", () => bee.expect(t).toBe("tok-ann"));\nreturn { token: t, n: 2 };')),
    flows("flow: the branch's other way", flow("flows/one.json", 'bee.vars.set("token", bee.input.token);\nreturn { n: 1 };')),
    flows("flow: a script step that throws", flow("flows/throws.json", 'throw new Error("no token for " + bee.input.user);')),
  ];
}

/** What is compared of a step. */
export interface Recorded {
  name: string; state: string; error?: string; route?: string; missing?: string[]; status?: number;
  req?: { method: string; url: string; headers: { name: string; value: string }[]; body?: string };
  /** the values the request masked (Melaio's side only: the hub's result doesn't carry them) */
  secrets?: string[];
  tests: { name: string; ok: boolean; error?: string }[];
}

interface StepLike {
  name: string; state: string; error?: string; route?: string; missing?: string[];
  req?: { method: string; url: string; headers?: { name: string; value: string }[]; body?: string; secrets?: string[] };
  res?: { status: number };
  tests: { name: string; ok: boolean; error?: string }[];
}

/** A step as compared, its mock origin written as MOCK. */
export function record(s: StepLike, origin: string): Recorded {
  const at = (u: string) => u.split(origin).join(MOCK);
  return {
    name: s.name,
    state: s.state,
    ...(s.error ? { error: at(s.error) } : {}),
    ...(s.route ? { route: s.route } : {}),
    ...(s.missing?.length ? { missing: s.missing } : {}),
    ...(s.res ? { status: s.res.status } : {}),
    ...(s.req ? { req: { method: s.req.method, url: at(s.req.url), headers: s.req.headers ?? [], ...(s.req.body !== undefined ? { body: s.req.body } : {}) } } : {}),
    ...(s.req?.secrets?.length ? { secrets: s.req.secrets } : {}),
    tests: s.tests.map((t) => ({ name: t.name, ok: t.ok, ...(t.error ? { error: t.error } : {}) })),
  };
}
