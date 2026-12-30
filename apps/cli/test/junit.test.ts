// US-H1.7/AC4: --reporter junit --out report.xml writes a JUnit file with one test case per request/step and one per
// test, valid against the JUnit schema (test/junit.xsd: the layout of Jenkins' junit-10.xsd, which GitHub Actions' test
// reporters and GitLab's artifacts:reports:junit read), checked with xmllint.
import { spawnSync } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RunResult } from "@beepost-hub/runner";
import { startMock, type Mock } from "../../../packages/runner/test/mock";
import { cli } from "../src/cli";
import { junitOf } from "../src/report";
import { SECRET, capture, collectionFolder } from "./notebooks";

const XSD = fileURLToPath(new URL("./junit.xsd", import.meta.url));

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

let n = 0;
/** xmllint's verdict on `text` against the JUnit schema. */
async function validate(text: string): Promise<{ ok: boolean; out: string }> {
  const file = join(dir, `check-${++n}.xml`);
  await writeFile(file, text);
  const r = spawnSync("xmllint", ["--noout", "--schema", XSD, file], { encoding: "utf8" });
  if (r.error) throw new Error(`this test needs xmllint (libxml2-utils): ${r.error.message}`);
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` };
}
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;

describe("US-H1.7/AC4 the JUnit report", () => {
  it("writes --out for a flow: a case per step and per test, valid JUnit", async () => {
    const c = capture({ BEEPOST_SECRET_APIKEY: SECRET }, dir);
    const code = await cli(["run", "mixed-flow.json", "--env", "env.json", "--reporter", "junit", "--out", "reports/report.xml"], c.io);
    expect(code).toBe(1);
    expect(c.out).toEqual([expect.stringMatching(/^✗ failed — .* · 1 ok, 2 failed, 1 skipped · tests 1\/2 · /), "JUnit report: reports/report.xml"]);
    const text = await readFile(join(dir, "reports/report.xml"), "utf8");
    const v = await validate(text);
    expect(v.out).toContain("validates");
    expect(v.ok).toBe(true);
    // 4 steps (echo, fail, after, down) and 2 tests (echo's, fail's)
    expect(count(text, /<testcase /g)).toBe(6);
    expect(text).toMatch(/<testsuite name="Mixed flow" tests="6" failures="1" errors="1" skipped="1" time="[\d.]+" timestamp="\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d">/);
    expect(text).toMatch(/<testcase classname="Mixed flow" name="echo" time="[\d.]+"\/>/);
    expect(text).toContain('<testcase classname="Mixed flow / echo" name="status is 200"/>');
    expect(text).toMatch(/<testcase classname="Mixed flow" name="fail" time="[\d.]+"\/>/);
    expect(text).toMatch(/<testcase classname="Mixed flow \/ fail" name="status is 201">\n {6}<failure message="[^"]+" type="AssertionError">/);
    expect(text).toMatch(/<testcase classname="Mixed flow" name="after" time="[\d.]+">\n {6}<skipped message="Nothing before it succeeded"\/>/);
    expect(text).toMatch(/<testcase classname="Mixed flow" name="down" time="[\d.]+">\n {6}<error message="[^"]+" type="Error">/);
  });

  it("escapes names and messages, and replaces characters XML can't hold", async () => {
    const odd = `a <b> & "c" 'd'\u0001`;
    const r: RunResult = {
      kind: "request", id: "repo:x.json", name: odd, state: "failed", error: "1 of 2 tests failed", ms: 1234,
      steps: [{ id: "repo:x.json", name: odd, state: "failed", error: "1 of 2 tests failed", ms: 1234, logs: [], tests: [{ name: odd, ok: true }, { name: "t2", ok: false, error: odd }] }],
    };
    const text = junitOf(r, new Date("2026-12-01T10:00:00Z"));
    expect((await validate(text)).ok).toBe(true);
    expect(text).toContain("a &lt;b&gt; &amp; &quot;c&quot; &apos;d&apos;\uFFFD");
    expect(text).toContain('timestamp="2026-12-01T10:00:00"');
    expect(text).toContain('time="1.234"');
    expect(count(text, /<testcase /g)).toBe(3);
  });

  it("a run that failed before any step is one error case", async () => {
    const r: RunResult = { kind: "flow", id: "repo:f.json", name: "Slow", state: "failed", error: "the flow went over its time limit (5 min)", ms: 300000, steps: [] };
    const text = junitOf(r, new Date());
    expect((await validate(text)).ok).toBe(true);
    expect(count(text, /<testcase /g)).toBe(1);
    expect(text).toContain('<error message="the flow went over its time limit (5 min)" type="Error">');
  });

  it("the schema refuses what isn't JUnit, so the check above means something", async () => {
    const v = await validate('<?xml version="1.0"?>\n<testsuites><testsuite tests="1"><testcase/></testsuite></testsuites>\n');
    expect(v.ok).toBe(false);
    expect(v.out).toContain("fails to validate");
  });
});
