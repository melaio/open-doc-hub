// US-H1.5/AC2: a flow runs its steps in order; a later step reads an earlier one with {{steps.<name>.body.field}};
// script, branch and wait steps behave as in Melaio; the result lists every step.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BeeItem } from "@beepost-hub/format";
import { NetGuard, runNotebook, type RunResult } from "../src";
import { CASES, MOCK, respond } from "./cases";
import { fromRespond, item, json, startMock, type Mock } from "./mock";
import { golden, hubRecord, melaioMasked } from "./same";

let mock: Mock;
let net: NetGuard;
beforeAll(async () => {
  mock = await startMock({
    "POST /login": (g, res) => json(res, 200, { token: "tok-" + (JSON.parse(g.body) as { user: string }).user }),
  });
  net = new NetGuard({ allow: "127.0.0.1/32" });
});
afterAll(async () => {
  await mock.close();
  await net.close();
});

const login = () => item("repo:login.json", "request", "Login", {
  method: "POST", url: "{{baseUrl}}/login", body: { mode: "json", text: '{"user": "{{user}}"}', form: [] },
});
const me = () => item("repo:me.json", "request", "Me", {
  method: "GET", url: "{{baseUrl}}/me",
  headers: [{ key: "Authorization", value: "Bearer {{steps.login.body.token}}" }],
  post: 'bee.test("me ok", () => bee.expect(bee.response.json().headers.authorization).toBe("Bearer tok-ann"));',
});

/** login → pick (script) → check (branch: has id / else) → wait (delay) → me;  check → other (else). */
function flow(pick: string): BeeItem {
  return item("repo:flows/login.json", "flow", "Login flow", {
    nodes: [
      { id: "n1", type: "request", name: "login", ref: "repo:login.json", x: 0, y: 0 },
      { id: "n2", type: "script", name: "pick", script: pick, x: 100, y: 0 },
      { id: "n3", type: "branch", name: "check", cases: [{ id: "c1", label: "has id", when: "input.id === 42" }], x: 200, y: 0 },
      { id: "n4", type: "delay", name: "wait", ms: 50, x: 300, y: 0 },
      { id: "n5", type: "script", name: "other", script: 'bee.vars.set("went", "else")', x: 300, y: 100 },
      { id: "n6", type: "request", name: "me", ref: "repo:me.json", x: 400, y: 0 },
    ],
    edges: [
      { from: "n1", to: "n2" }, { from: "n2", to: "n3" },
      { from: "n3", to: "n4", port: "c1" }, { from: "n3", to: "n5", port: "else" },
      { from: "n4", to: "n6" },
    ],
  });
}

function run(target: BeeItem, extra: BeeItem[] = []): Promise<RunResult> {
  return runNotebook({ target, items: [target, login(), me(), ...extra], env: { baseUrl: mock.origin, user: "ann" }, secrets: [], net });
}
const states = (r: RunResult) => r.steps.map((s) => [s.name, s.state]);

describe("US-H1.5/AC2 running a flow", () => {
  it("runs the steps in order, hands each result on and lists every step", async () => {
    const r = await run(flow('bee.vars.set("token", bee.input.token);\nreturn { id: 42, token: bee.input.token };'));
    expect(r.kind).toBe("flow");
    expect(states(r)).toEqual([["login", "ok"], ["pick", "ok"], ["check", "ok"], ["wait", "ok"], ["other", "skipped"], ["me", "ok"]]);
    expect(r.state).toBe("ok");
    // a script step gets what came in (bee.input) and hands on what it returns
    expect(r.steps[1].output).toEqual({ id: 42, token: "tok-ann" });
    expect(r.steps[1].setVars).toEqual({ token: "tok-ann" });
    // the branch took its first true way; the other way is skipped
    expect(r.steps[2]).toMatchObject({ route: "c1", why: "input.id === 42" });
    expect(r.steps[4].error).toBe("Not on the way the branch took");
    // the wait step waited
    expect(r.steps[3].ms).toBeGreaterThanOrEqual(45);
    // {{steps.login.body.token}} read the first step's response
    expect(mock.got.filter((g) => g.url === "/me").at(-1)?.headers.authorization).toBe("Bearer tok-ann");
    expect(r.steps[5].tests).toEqual([{ name: "me ok", ok: true }]);
    expect(r.steps[5].req?.headers).toContainEqual({ name: "Authorization", value: "Bearer tok-ann" });
  });

  it("goes the else way when no case holds; what only follows the other way is skipped", async () => {
    const r = await run(flow("return { id: 1 };"));
    expect(states(r)).toEqual([["login", "ok"], ["pick", "ok"], ["check", "ok"], ["wait", "skipped"], ["other", "ok"], ["me", "skipped"]]);
    expect(r.steps[2]).toMatchObject({ route: "else", why: "none of the ways held" });
    expect(r.steps[5].error).toBe("Nothing before it succeeded");
    expect(r.state).toBe("ok");
  });

  it("a script step that throws fails the flow; the steps after it are skipped", async () => {
    const r = await run(flow('throw new Error("boom");'));
    expect(states(r)).toEqual([["login", "ok"], ["pick", "failed"], ["check", "skipped"], ["wait", "skipped"], ["other", "skipped"], ["me", "skipped"]]);
    expect(r.state).toBe("failed");
    expect(r.error).toBe("pick: boom");
  });

  it("a step type the hub doesn't run yet fails with a clear error", async () => {
    const f = item("repo:flows/loop.json", "flow", "Loop", { nodes: [{ id: "l", type: "loop", name: "each", x: 0, y: 0 }], edges: [] });
    const r = await run(f);
    expect(r.steps[0]).toMatchObject({ state: "failed", error: "Loop steps don't run on the hub yet" });
  });

  it("a flow that goes in a circle doesn't run", async () => {
    const f = item("repo:flows/circle.json", "flow", "Circle", {
      nodes: [{ id: "a", type: "script", name: "a", x: 0, y: 0 }, { id: "b", type: "script", name: "b", x: 1, y: 0 }],
      edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }],
    });
    const r = await run(f);
    expect(r).toMatchObject({ state: "failed", error: "the flow goes in a circle — remove one of the arrows in the loop", steps: [] });
  });
});

describe("US-H1.5/AC3 a flow gives the same result as Melaio's beequest/run.ts", () => {
  let api: Mock;
  beforeAll(async () => { api = await startMock({}, fromRespond(respond)); });
  afterAll(() => api.close());
  const want = golden();

  it.each(CASES(MOCK).filter((c) => c.target.kind === "flow").map((c) => c.name))("%s", async (name) => {
    const c = CASES(api.origin).find((x) => x.name === name)!;
    expect(await hubRecord(c, net, api.origin)).toEqual(melaioMasked(want[name], c));
  });
});
