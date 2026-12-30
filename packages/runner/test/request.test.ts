// US-H1.5/AC1: a request run with an environment — {{variables}}, secrets put in on the server, and the response's
// status, headers, body, timing and test results. Against a local mock server, the SSRF check off for its address only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NetGuard, envScope, runNotebook, type RunResult } from "../src";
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

const SECRET = "sk-live-123456";
const envData = () => ({
  vars: [
    { key: "baseUrl", value: mock.origin },
    { key: "user", value: "ann" },
    { key: "apiKey", value: SECRET, secret: true },
    { key: "off", value: "x", off: true },
  ],
  profiles: [{ id: "p-admin", name: "admin", vars: [{ key: "user", value: "root" }] }],
});

function run(data: Record<string, unknown>, profile?: string): Promise<RunResult> {
  const target = item("repo:req.json", "request", "Get user", data);
  return runNotebook({ target, items: [target], ...envScope(envData(), profile), net });
}
const last = () => mock.got[mock.got.length - 1];

describe("US-H1.5/AC1 running a request", () => {
  it("resolves {{variables}}, injects the secret on the server and returns status, headers, body, timing and tests", async () => {
    const r = await run({
      method: "POST",
      url: "{{baseUrl}}/users/{{user}}",
      params: [{ key: "q", value: "{{user}}" }],
      headers: [{ key: "X-Api-Key", value: "{{apiKey}}" }],
      body: { mode: "json", text: '{"name": "{{user}}"}', form: [] },
      post: [
        'bee.test("status is 200", () => bee.expect(bee.response.status).toBe(200));',
        'bee.test("the server got the user", () => bee.expect(bee.response.json().url).toBe("/users/ann?q=ann"));',
      ].join("\n"),
    });
    expect(r.kind).toBe("request");
    expect(r.state).toBe("ok");
    expect(r.error).toBeUndefined();
    // what the server sent: every {{variable}} filled in, the secret value put in
    expect(last()).toMatchObject({ method: "POST", url: "/users/ann?q=ann", body: '{"name": "ann"}' });
    expect(last().headers["x-api-key"]).toBe(SECRET);
    expect(last().headers["content-type"]).toBe("application/json");
    const [s] = r.steps;
    expect(s.req).toMatchObject({ method: "POST", url: `${mock.origin}/users/ann?q=ann`, body: '{"name": "ann"}' });
    expect(s.req?.headers).toContainEqual({ name: "X-Api-Key", value: "••••" });
    expect(s.req).not.toHaveProperty("secrets");
    // what came back: status, headers, body, timing, tests
    expect(s.res?.status).toBe(200);
    expect(s.res?.statusText).toBe("OK");
    expect(s.res?.headers).toContainEqual({ name: "content-type", value: "application/json" });
    expect(JSON.parse(s.res!.body)).toMatchObject({ method: "POST", url: "/users/ann?q=ann", headers: { "x-api-key": "••••" } });
    expect(s.res?.size).toBeGreaterThan(0);
    expect(s.res?.timeMs).toBeGreaterThanOrEqual(0);
    expect(s.ms).toBeGreaterThanOrEqual(s.res!.timeMs);
    expect(r.ms).toBeGreaterThanOrEqual(s.ms!);
    expect(s.tests).toEqual([{ name: "status is 200", ok: true }, { name: "the server got the user", ok: true }]);
    // the secret never comes back
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it("takes a profile's variables over the environment's (by id or by name)", async () => {
    const data = { method: "GET", url: "{{baseUrl}}/who/{{user}}" };
    expect((await run(data, "p-admin")).state).toBe("ok");
    expect(last().url).toBe("/who/root");
    await run(data, "admin");
    expect(last().url).toBe("/who/root");
    await run(data);
    expect(last().url).toBe("/who/ann");
  });

  it("fails when a test fails, with each test's result", async () => {
    const r = await run({
      method: "GET", url: "{{baseUrl}}/x",
      post: 'bee.test("is 200", () => bee.expect(bee.response.status).toBe(200));\nbee.test("is 201", () => bee.expect(bee.response.status).toBe(201));',
    });
    expect(r.state).toBe("failed");
    expect(r.error).toBe("1 of 2 tests failed");
    expect(r.steps[0].tests).toEqual([{ name: "is 200", ok: true }, { name: "is 201", ok: false, error: "expected 200 to be 201" }]);
  });

  it("runs the before-sending script: the request it changed and the variables it set", async () => {
    const r = await run({
      method: "GET", url: "{{baseUrl}}/n/{{n}}",
      pre: 'bee.vars.set("n", 7);\nbee.request.headers["X-Trace"] = "t-{{user}}";',
    });
    expect(r.state).toBe("ok");
    expect(last().url).toBe("/n/7");
    expect(last().headers["x-trace"]).toBe("t-ann");
    expect(r.steps[0].missing).toBeUndefined();
  });

  it("sends what isn't defined as typed, and says so", async () => {
    const r = await run({ method: "GET", url: "{{baseUrl}}/x/{{nope}}" });
    expect(r.steps[0].missing).toEqual(["nope"]);
    expect(r.steps[0].logs).toContain("⚠ not defined, sent as typed: {{nope}}");
    expect(last().url).toBe("/x/%7B%7Bnope%7D%7D");
  });

  it("adds a bearer token from the environment, masked in the result", async () => {
    const r = await run({ method: "GET", url: "{{baseUrl}}/me", auth: { type: "bearer", token: "{{apiKey}}" } });
    expect(last().headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(r.steps[0].req?.headers).toContainEqual({ name: "Authorization", value: "Bearer ••••" });
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it("says what the hub doesn't run yet instead of running it", async () => {
    const g = await run({ method: "POST", url: "{{baseUrl}}/gql", body: { mode: "graphql", text: "{ me { id } }", form: [] } });
    expect(g.error).toBe("GraphQL bodies don't run on the hub yet");
    const d = await run({ method: "GET", url: "{{baseUrl}}/d", auth: { type: "digest", user: "a", pass: "b" } });
    expect(d.error).toBe("Digest auth doesn't run on the hub yet");
  });
});

describe("US-H1.5/AC3 a request gives the same result as Melaio's beequest/run.ts", () => {
  let api: Mock;
  beforeAll(async () => { api = await startMock({}, fromRespond(respond)); });
  afterAll(() => api.close());
  const want = golden();

  it("the golden file has every case", () => {
    expect(Object.keys(want).sort()).toEqual(CASES(MOCK).map((c) => c.name).sort());
  });

  it.each(CASES(MOCK).filter((c) => c.target.kind === "request").map((c) => c.name))("%s", async (name) => {
    const c = CASES(api.origin).find((x) => x.name === name)!;
    expect(await hubRecord(c, net, api.origin)).toEqual(melaioMasked(want[name], c));
  });
});
