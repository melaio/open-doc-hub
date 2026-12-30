// US-H1.5/AC6: a script that loops forever is stopped at the script time limit; a script can't read the file system,
// environment variables or `process`. AC8: a run over the time limit or a response over the size limit stops with an
// error naming the limit.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NetGuard, runNotebook, runScript } from "../src";
import { item, json, startMock, type Mock } from "./mock";

const ctx = { vars: {}, env: {}, steps: {} };

describe("US-H1.5/AC6 the script sandbox", () => {
  it("stops a test script that loops forever at the script time limit", async () => {
    const t0 = Date.now();
    const o = await runScript('bee.test("never ends", () => { for (;;) {} });', ctx, { timeoutMs: 300 });
    expect(o).toMatchObject({ ok: false, error: "the script ran longer than 0.3 s and was stopped" });
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("stops a script that loops forever after an await", async () => {
    const t0 = Date.now();
    const o = await runScript("await null;\nwhile (true) {}", ctx, { timeoutMs: 300 });
    expect(o).toMatchObject({ ok: false, error: "the script ran longer than 0.3 s and was stopped" });
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("stops a script at its memory limit", async () => {
    const o = await runScript("const a = [];\nfor (;;) a.push(new Array(1e5).fill(a.length));", ctx, { memoryMb: 16 });
    expect(o).toMatchObject({ ok: false, error: "the script used more than 16 MB and was stopped" });
  });

  it("a script sees no process, require, file system, network or environment variables", async () => {
    process.env.RUNNER_CANARY = "canary-6f1d";
    try {
      const code = [
        'bee.test("no process", () => bee.expect(typeof process).toBe("undefined"));',
        'bee.test("no require", () => bee.expect(typeof require).toBe("undefined"));',
        'bee.test("no process through Function", () => bee.expect(Function("return typeof process")()).toBe("undefined"));',
        'bee.test("no process through a constructor", () => bee.expect(bee.constructor.constructor("return typeof process")()).toBe("undefined"));',
        'bee.test("no network", () => bee.expect(typeof fetch).toBe("undefined"));',
        'let fsError = "";',
        'try { await import("node:fs"); } catch (e) { fsError = String(e); }',
        'bee.test("no node:fs", () => bee.expect(fsError).not.toBe(""));',
        "return Object.getOwnPropertyNames(globalThis).join(\",\");",
      ].join("\n");
      const o = await runScript(code, ctx);
      expect(o.ok).toBe(true);
      expect(o.tests.map((t) => [t.name, t.ok])).toEqual([
        ["no process", true], ["no require", true], ["no process through Function", true],
        ["no process through a constructor", true], ["no network", true], ["no node:fs", true],
      ]);
      const globals = String(o.output).split(",");
      expect(globals).not.toContain("process");
      expect(globals).not.toContain("require");
      expect(String(o.output)).not.toContain("canary-6f1d");
    } finally {
      delete process.env.RUNNER_CANARY;
    }
  });

  it("runs bee and pm tests as Melaio does", async () => {
    const o = await runScript(
      'bee.test("bee", () => bee.expect({ a: [1] }).toEqual({ a: [1] }));\npm.test("pm", () => pm.expect("abc").to.include("b"));\nconsole.log("hi", { n: 1 });',
      ctx,
    );
    expect(o.tests).toEqual([{ name: "bee", ok: true }, { name: "pm", ok: true }]);
    expect(o.logs).toEqual(['hi {\n  "n": 1\n}']);
  });
});

describe("US-H1.5/AC8 time and size limits", () => {
  let mock: Mock;
  let net: NetGuard;
  beforeAll(async () => {
    mock = await startMock({
      "/slow": (_g, res) => { setTimeout(() => json(res, 200, { late: true }), 2000); },
      "/big": (_g, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("x".repeat(2 * 1024 * 1024)); },
    });
    net = new NetGuard({ allow: "127.0.0.1/32" });
  });
  afterAll(async () => {
    await mock.close();
    await net.close();
  });

  const request = (path: string) => item("repo:r.json", "request", "R", { method: "GET", url: mock.origin + path });

  it("a request over its time limit stops with an error naming the limit", async () => {
    const t = request("/slow");
    const t0 = Date.now();
    const r = await runNotebook({ target: t, items: [t], env: {}, secrets: [], net, limits: { requestMs: 200 } });
    expect(r.state).toBe("failed");
    expect(r.error).toBe("the request went over its time limit (200 ms)");
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it("a response over the size limit stops with an error naming the limit", async () => {
    const t = request("/big");
    const r = await runNotebook({ target: t, items: [t], env: {}, secrets: [], net, limits: { bodyBytes: 1024 * 1024 } });
    expect(r.state).toBe("failed");
    expect(r.error).toBe("the response body went over the size limit (1 MB)");
  });

  it("a flow over its time limit stops with an error naming the limit", async () => {
    const f = item("repo:flows/slow.json", "flow", "Slow", {
      nodes: [
        { id: "w", type: "delay", name: "wait", ms: 5000, x: 0, y: 0 },
        { id: "s", type: "script", name: "after", script: "return 1;", x: 100, y: 0 },
      ],
      edges: [{ from: "w", to: "s" }],
    });
    const t0 = Date.now();
    const r = await runNotebook({ target: f, items: [f], env: {}, secrets: [], net, limits: { flowMs: 300 } });
    expect(r.error).toBe("the flow went over its time limit (300 ms)");
    expect(r.steps.map((s) => [s.name, s.state, s.error])).toEqual([
      ["wait", "failed", "the flow went over its time limit (300 ms)"],
      ["after", "skipped", "the flow went over its time limit (300 ms)"],
    ]);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("a script in a flow is stopped when the flow goes over its time limit", async () => {
    const f = item("repo:flows/spin.json", "flow", "Spin", { nodes: [{ id: "s", type: "script", name: "spin", script: "for (;;) {}", x: 0, y: 0 }], edges: [] });
    const t0 = Date.now();
    const r = await runNotebook({ target: f, items: [f], env: {}, secrets: [], net, limits: { flowMs: 300 } });
    expect(r.error).toBe("the flow went over its time limit (300 ms)");
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
