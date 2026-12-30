// US-H1.7/AC2, AC3, AC5, AC6: beepost run on local files, run by packages/runner against a local mock server.
import { spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMock, type Mock } from "../../../packages/runner/test/mock";
import { cli } from "../src/cli";
import { SECRET, capture, collectionFolder } from "./notebooks";

const BIN = fileURLToPath(new URL("../bin/beepost.js", import.meta.url));
const WITH_KEY = { BEEPOST_SECRET_APIKEY: SECRET };

let mock: Mock;
let dir = "";
beforeAll(async () => {
  mock = await startMock();
  dir = await collectionFolder(mock.origin);
});
afterAll(async () => {
  await mock?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function run(args: string[], env: Record<string, string> = WITH_KEY) {
  const c = capture(env, dir);
  const code = await cli(["run", ...args], c.io);
  return { code, ...c };
}
const last = (path: string) => mock.got.filter((g) => g.url.split("?")[0] === path).at(-1);
const TIME = String.raw`[\d.]+ m?s`;

/** The real binary, as CI runs it. */
function beepost(args: string[], env: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const p = spawn(process.execPath, [BIN, ...args], { cwd: dir, env: { ...process.env, ...env } });
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (d) => (stdout += String(d)));
    p.stderr.on("data", (d) => (stderr += String(d)));
    p.on("close", (code) => done({ code, stdout, stderr }));
  });
}

describe("US-H1.7/AC2 running local files", () => {
  it("runs a request notebook with its env file; the secret comes from BEEPOST_SECRET_<KEY>", async () => {
    const r = await run(["echo.json", "--env", "env.json"]);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    expect(last("/echo")).toMatchObject({ method: "POST", url: `/echo?key=${SECRET}`, body: '{"user": "ann"}' });
    expect(last("/echo")?.headers["x-api-key"]).toBe(SECRET);
    expect(r.out[0]).toBe("Echo (request, local files)");
    expect(r.out[1]).toMatch(new RegExp(String.raw`^✓ Echo · POST http://127\.0\.0\.1:\d+/echo\?key=•••• · 200 OK · 1/1 tests · ${TIME}$`));
    expect(r.out[2]).toBe("    ✓ status is 200");
    expect(r.out.at(-1)).toMatch(new RegExp(`^✓ passed · 1 ok, 0 failed, 0 skipped · tests 1/1 · ${TIME}$`));
  });

  it("runs a flow, the requests its steps name read from the notebook's folder", async () => {
    const r = await run(["./echo-flow.json", "--env", "./env.json"]);
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe("Echo flow (flow, local files)");
    expect(r.out[1]).toMatch(/^✓ echo · POST http:\/\/127\.0\.0\.1:\d+\/echo\?key=•••• · 200 OK · 1\/1 tests · /);
    expect(r.out[3]).toMatch(/^✓ who · GET http:\/\/127\.0\.0\.1:\d+\/who\/ann · 200 OK · 1\/1 tests · /);
    expect(r.out.at(-1)).toMatch(/^✓ passed · 2 ok, 0 failed, 0 skipped · tests 2\/2 · /);
  });

  it("--root names the collection's folder for a flow kept in a subfolder", async () => {
    expect((await run(["flows/nested.json", "--env", "env.json", "--root", "."])).code).toBe(0);
    // from its own folder, flows/, the requests it names aren't there
    const r = await run(["flows/nested.json", "--env", "env.json"]);
    expect(r.code).toBe(1);
    expect(r.out[1]).toMatch(/^✗ echo\b.* — /);
  });

  it("matches BEEPOST_SECRET_<KEY> by name in any case, and adds it when there is no env file", async () => {
    expect((await run(["echo.json", "--env", "env.json"], { BEEPOST_SECRET_api_key: SECRET })).code).toBe(0);
    expect(last("/echo")?.headers["x-api-key"]).toBe(SECRET);
    const r = await run(["who.json", "--var", `baseUrl=${mock.origin}`], { BEEPOST_SECRET_user: "carol" });
    expect(r.code).toBe(0);
    expect(last("/who/carol")).toBeDefined();
    expect(r.out[1]).toMatch(/\/who\/•••• · 200 OK/);
    expect(r.text()).not.toContain("carol");
  });
});

describe("US-H1.7/AC3 exit codes", () => {
  it("1 when a test fails", async () => {
    const r = await run(["fail.json", "--env", "env.json"]);
    expect(r.code).toBe(1);
    expect(r.out[1]).toMatch(new RegExp(String.raw`^✗ Fail · GET http://127\.0\.0\.1:\d+/fail · 200 OK · 0/1 tests · ${TIME} — 1 of 1 test failed$`));
    expect(r.out[2]).toMatch(/^ {4}✗ status is 201 — /);
    expect(r.out.at(-1)).toMatch(/^✗ failed — 1 of 1 test failed · 0 ok, 1 failed, 0 skipped · tests 0\/1 · /);
  });

  it("1 when a request errors", async () => {
    const r = await run(["down.json"]);
    expect(r.code).toBe(1);
    expect(r.out[1]).toMatch(/^✗ Down · GET http:\/\/127\.0\.0\.1:1\/down .* — \S/);
  });

  it("2 for usage errors", async () => {
    const usage: string[][] = [
      [],
      ["run"],
      ["lint", "echo.json"],
      ["run", "nope.json"],
      ["run", "notes.json"],
      ["run", "env.json"],
      ["run", "echo.json", "--bogus"],
      ["run", "echo.json", "--profile", "bob"],
      ["run", "echo.json", "--env", "nope.json"],
      ["run", "echo.json", "--env", "echo.json"],
      ["run", "echo.json", "--env", "env.json", "--profile", "nobody"],
      ["run", "echo.json", "--reporter", "html"],
      ["run", "echo.json", "--out", "x.xml"],
      ["run", "echo.json", "--root", "/elsewhere"],
      ["run", "echo.json", "who.json"],
    ];
    for (const argv of usage) {
      const c = capture(WITH_KEY, dir);
      expect(await cli(argv, c.io), argv.join(" ")).toBe(2);
      expect(c.err[0], argv.join(" ")).toMatch(/^beepost: /);
    }
    const help = capture({}, dir);
    expect(await cli(["--help"], help.io)).toBe(0);
    expect(help.out[0]).toMatch(/^Usage: beepost run <notebook>/);
  });

  it("the beepost binary exits 0, 1 and 2 as cli() answers", async () => {
    const ok = await beepost(["run", "echo.json", "--env", "env.json"], WITH_KEY);
    expect(ok.code).toBe(0);
    expect(ok.stdout).toMatch(/✓ Echo · POST /);
    expect(ok.stdout + ok.stderr).not.toContain(SECRET);
    expect((await beepost(["run", "fail.json", "--env", "env.json"], WITH_KEY)).code).toBe(1);
    const bad = await beepost(["run", "nope.json"], WITH_KEY);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("beepost: can't read nope.json: no such file");
  }, 60_000);
});

describe("US-H1.7/AC5 --var and --profile", () => {
  it("--var overrides an environment variable for that run only", async () => {
    const before = await readFile(join(dir, "env.json"), "utf8");
    const r = await run(["who.json", "--env", "env.json", "--var", "user=zed"]);
    expect(r.code).toBe(0);
    expect(last("/who/zed")).toBeDefined();
    expect(await readFile(join(dir, "env.json"), "utf8")).toBe(before);
    expect((await run(["who.json", "--env", "env.json", "--var=user=yan"])).code).toBe(0);
    expect(last("/who/yan")).toBeDefined();
    expect((await run(["who.json", "--env", "env.json"])).code).toBe(0);
    expect(mock.got.at(-1)?.url).toBe("/who/ann");
  });

  it("--profile picks a profile by name or id; --var goes over it", async () => {
    expect((await run(["who.json", "--env", "env.json", "--profile", "bob"])).code).toBe(0);
    expect(mock.got.at(-1)?.url).toBe("/who/bob");
    expect((await run(["who.json", "--env", "env.json", "--profile", "p-bob"])).code).toBe(0);
    expect(mock.got.at(-1)?.url).toBe("/who/bob");
    expect((await run(["who.json", "--env", "env.json", "--profile", "bob", "--var", "user=zed"])).code).toBe(0);
    expect(mock.got.at(-1)?.url).toBe("/who/zed");
  });

  it("--var without key=value is a usage error", async () => {
    const r = await run(["who.json", "--var", "novalue"]);
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe("beepost: --var takes key=value");
  });
});

describe("US-H1.7/AC6 no secret value in the output or the report", () => {
  it("masks BEEPOST_SECRET_<KEY> values in every line and in the JUnit report", async () => {
    const r = await run(["leak.json", "--env", "env.json", "--reporter", "cli,junit", "--out", "out/leak.xml"]);
    expect(r.code).toBe(1);
    expect(last("/leak")?.headers["x-api-key"]).toBe(SECRET);
    const report = await readFile(join(dir, "out/leak.xml"), "utf8");
    // the failing test's message showed the key: masked
    expect(r.text()).toContain("••••");
    expect(report).toContain("••••");
    expect(r.text()).not.toContain(SECRET);
    expect(report).not.toContain(SECRET);
  });

  it("masks a value given to a secret variable with --var, and every --env-var value", async () => {
    const other = "sk-other-55aa01";
    const a = await run(["leak.json", "--env", "env.json", "--var", `apiKey=${other}`], {});
    expect(last("/leak")?.headers["x-api-key"]).toBe(other);
    expect(a.text()).toContain("••••");
    expect(a.text()).not.toContain(other);
    const b = await run(["who.json", "--env", "env.json", "--env-var", "user=hidden-user-77"]);
    expect(b.code).toBe(0);
    expect(last("/who/hidden-user-77")).toBeDefined();
    expect(b.text()).not.toContain("hidden-user-77");
  });

  it("masks a secret in an error line too", async () => {
    const r = await run([`${SECRET}.json`]);
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe("beepost: can't read ••••.json: no such file");
  });
});
