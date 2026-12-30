// US-H1.7/AC1, AC3 (and AC6 through the hub): beepost run --hub against a test hub (apps/server's startHub, listening
// on a port) that runs the notebooks with its server-side runner against a local mock server. BEEPOST_TOKEN is a
// viewer's API token.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMock, type Mock } from "../../../packages/runner/test/mock";
import { addUser, collection, importBytes, login, startHub, withSession, type Hub } from "../../server/test/hub";
import { cli } from "../src/cli";
import { ECHO_FLOW, REQUESTS, SECRET, capture, envData, notebook } from "./notebooks";

let mock: Mock;
let hub: Hub;
let url = "";
let token = "";
let dir = "";

beforeAll(async () => {
  mock = await startMock();
  dir = await mkdtemp(join(tmpdir(), "beepost-cli-hub-"));
  hub = await startHub(undefined, { run: { allow: "127.0.0.1/32" } }); // the SSRF check off for the mock's address only
  await collection(hub.app);
  const files: [string, string][] = [["env.json", notebook("env", "Mock", envData(mock.origin, SECRET))], ...Object.entries(REQUESTS), ["echo-flow.json", ECHO_FLOW]];
  for (const [file, text] of files) {
    const res = await importBytes(hub.app, file, text);
    if (res.statusCode !== 201) throw new Error(`${file}: ${res.body}`);
    // US-H1.4: the key is kept encrypted in the database, the file holds it empty
    if (file === "env.json" && res.json().secretsMoved !== 1) throw new Error(`secretsMoved: ${res.body}`);
  }
  url = await hub.app.listen({ port: 0, host: "127.0.0.1" });
  const ci = await addUser(hub, "ci@hub.test", "viewer");
  const session = await login(hub.raw, ci.email, ci.password);
  const res = await hub.raw(withSession(session, { method: "POST", url: "/api/tokens", payload: { name: "ci", workspace: "w", role: "viewer" } }));
  if (res.statusCode !== 201) throw new Error(res.body);
  token = res.json().token;
});

afterAll(async () => {
  await hub?.close();
  await mock?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function run(args: string[], env: Record<string, string> = { BEEPOST_TOKEN: token }) {
  const c = capture(env, dir);
  const code = await cli(["run", ...args], c.io);
  return { code, ...c };
}
const last = (path: string) => mock.got.filter((g) => g.url.split("?")[0] === path).at(-1);

describe("US-H1.7/AC1 running a notebook on the hub", () => {
  it("runs <workspace>/<collection>/<file> with --env and BEEPOST_TOKEN, and prints each request with status, time and tests", async () => {
    const r = await run(["w/c/echo.json", "--env", "env.json", "--hub", url]);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    // run on the hub (API-RUN-START): the env's secret was put in there
    expect(last("/echo")?.headers["x-api-key"]).toBe(SECRET);
    expect(r.out[0]).toBe(`Echo (request, on ${url})`);
    expect(r.out[1]).toMatch(/^✓ Echo · POST http:\/\/127\.0\.0\.1:\d+\/echo\?key=•••• · 200 OK · 1\/1 tests · [\d.]+ m?s$/);
    expect(r.out[2]).toBe("    ✓ status is 200");
    expect(r.out.at(-1)).toMatch(/^✓ passed · 1 ok, 0 failed, 0 skipped · tests 1\/1 · [\d.]+ m?s$/);
  });

  it("runs a flow with --env and --profile named without .json: each step on its line", async () => {
    const r = await run(["w/c/echo-flow", "--env", "env", "--profile", "bob", "--hub", `${url}/`]);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    expect(last("/who/bob")).toBeDefined();
    expect(r.out[0]).toBe(`Echo flow (flow, on ${url})`);
    expect(r.out[1]).toMatch(/^✓ echo · POST http:\/\/127\.0\.0\.1:\d+\/echo\?key=•••• · 200 OK · 1\/1 tests · [\d.]+ m?s$/);
    expect(r.out[2]).toBe("    ✓ status is 200");
    expect(r.out[3]).toMatch(/^✓ who · GET http:\/\/127\.0\.0\.1:\d+\/who\/bob · 200 OK · 1\/1 tests · [\d.]+ m?s$/);
    expect(r.out[4]).toBe("    ✓ who answers");
    expect(r.out.at(-1)).toMatch(/^✓ passed · 2 ok, 0 failed, 0 skipped · tests 2\/2 · /);
  });
});

describe("US-H1.7/AC3 exit codes on the hub", () => {
  it("1 when a test fails or a request errors", async () => {
    const fail = await run(["w/c/fail.json", "--env", "env.json", "--hub", url]);
    expect(fail.code).toBe(1);
    expect(fail.out[1]).toMatch(/^✗ Fail · GET .* · 0\/1 tests · .* — 1 of 1 test failed$/);
    expect(fail.out[2]).toMatch(/^ {4}✗ status is 201 — /);
    const down = await run(["w/c/down.json", "--hub", url]);
    expect(down.code).toBe(1);
    expect(down.out[1]).toMatch(/^✗ Down · GET http:\/\/127\.0\.0\.1:1\/down .* — \S/);
  });

  it("2 for usage, auth and network errors", async () => {
    const cases: [string[], Record<string, string> | undefined, RegExp][] = [
      [["w/c/echo.json", "--hub", url], {}, /BEEPOST_TOKEN is not set/],
      [["w/c/echo.json", "--hub", url], { BEEPOST_TOKEN: "bp_not-a-token" }, /the hub refused BEEPOST_TOKEN \(401\)/],
      [["w/c/echo.json", "--hub", "http://127.0.0.1:1"], undefined, /can't reach the hub at http:\/\/127\.0\.0\.1:1/],
      [["w/c/nope.json", "--hub", url], undefined, /the hub answered 404/],
      [["w/echo.json", "--hub", url], undefined, /<workspace>\/<collection>\/<file>/],
      [["w/c/echo.json", "--hub", "ftp://hub.test"], undefined, /--hub takes the hub's URL/],
      [["w/c/echo.json", "--hub", url, "--var", "user=zed"], undefined, /local files only/],
    ];
    for (const [args, env, message] of cases) {
      const r = await run(args, env);
      expect(r.code, args.join(" ")).toBe(2);
      expect(r.err.join("\n"), args.join(" ")).toMatch(message);
    }
  });
});

describe("US-H1.7/AC6 on the hub", () => {
  it("shows neither the env's secret nor the token, in the output or the report", async () => {
    const out = join(dir, "hub.xml");
    const r = await run(["w/c/leak.json", "--env", "env.json", "--hub", url, "--reporter", "cli,junit", "--out", out]);
    expect(r.code).toBe(1);
    expect(last("/leak")?.headers["x-api-key"]).toBe(SECRET);
    const report = await readFile(out, "utf8");
    expect(r.text()).toContain("••••");
    expect(report).toContain("••••");
    for (const s of [SECRET, token]) {
      expect(r.text()).not.toContain(s);
      expect(report).not.toContain(s);
    }
  });
});
