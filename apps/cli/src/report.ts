// What a run shows (US-H1.7): a line per request or step for the terminal (AC1), and a JUnit report (AC4) with one test
// case per request/step and one per test, written as Melaio's beequest/report.ts writes JUnit (its XML escaping,
// AssertionError failures, Error errors, skipped cases).
import type { RunResult, StepRun } from "@beepost-hub/runner";

const MARK: Record<StepRun["state"], string> = { ok: "✓", failed: "✗", skipped: "–", running: "…" };

/** 12 → "12 ms", 1534 → "1.5 s". */
export const fmtMs = (ms = 0): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

/** ✓ name · METHOD url · status · passed/all tests · time — error */
function stepLine(s: StepRun): string {
  const req = s.req ? ` · ${s.req.method} ${s.req.url}` : "";
  const status = s.res && !s.res.error ? ` · ${s.res.status}${s.res.statusText ? ` ${s.res.statusText}` : ""}` : "";
  const tests = s.tests.length ? ` · ${s.tests.filter((t) => t.ok).length}/${s.tests.length} tests` : "";
  const time = s.ms !== undefined ? ` · ${fmtMs(s.ms)}` : "";
  return `${MARK[s.state] ?? " "} ${s.name}${req}${status}${tests}${time}${s.error ? ` — ${s.error}` : ""}`;
}

/** The run's last line: passed or failed, the steps and tests counted, the time. */
export function summaryOf(r: RunResult): string {
  const n = (state: StepRun["state"]) => r.steps.filter((s) => s.state === state).length;
  const tests = r.steps.flatMap((s) => s.tests);
  const head = r.state === "ok" ? "✓ passed" : `✗ failed${r.error ? ` — ${r.error}` : ""}`;
  return `${head} · ${n("ok")} ok, ${n("failed")} failed, ${n("skipped")} skipped · tests ${tests.filter((t) => t.ok).length}/${tests.length} · ${fmtMs(r.ms)}`;
}

/** The run as the terminal shows it: what ran and where, a line per request or step, a line per test, the summary. */
export function linesOf(r: RunResult, where: string): string[] {
  const out = [`${r.name} (${r.kind}, ${where})`];
  for (const s of r.steps) {
    out.push(stepLine(s));
    for (const t of s.tests) out.push(`    ${t.ok ? "✓" : "✗"} ${t.name}${t.error ? ` — ${t.error}` : ""}`);
  }
  out.push(summaryOf(r));
  return out;
}

// ---------- JUnit ----------

// XML 1.0 can't hold control characters (a test's message may): they're replaced.
const xml = (s: string) => s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "\uFFFD")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const secs = (ms?: number) => ((ms ?? 0) / 1000).toFixed(3);

interface Case { classname: string; name: string; ms?: number; fail?: string; error?: string; skip?: string }

/** Per step: its own case (skipped; an error when it failed with no failing test to say why, e.g. it couldn't send or a
 *  script threw; else passed, its tests telling the rest), then a case per test. */
function casesOf(r: RunResult): Case[] {
  const out: Case[] = [];
  for (const s of r.steps) {
    const step: Case = { classname: r.name, name: s.name, ms: s.ms ?? 0 };
    if (s.state === "skipped") step.skip = s.error || "Not run";
    else if (s.state !== "ok" && !s.tests.some((t) => !t.ok)) step.error = s.error || "failed";
    out.push(step);
    for (const t of s.tests) out.push({ classname: `${r.name} / ${s.name}`, name: t.name, ...(t.ok ? {} : { fail: t.error || "failed" }) });
  }
  // A run that failed with no case saying so (a time limit before the first step): a case of its own.
  if (r.state === "failed" && !out.some((c) => c.fail !== undefined || c.error !== undefined)) {
    out.push({ classname: r.name, name: r.name, ms: r.ms, error: r.error || "failed" });
  }
  return out;
}

function caseXml(c: Case): string {
  const head = `    <testcase classname="${xml(c.classname)}" name="${xml(c.name)}"${c.ms !== undefined ? ` time="${secs(c.ms)}"` : ""}`;
  if (c.fail !== undefined) return `${head}>\n      <failure message="${xml(c.fail)}" type="AssertionError">${xml(c.fail)}</failure>\n    </testcase>\n`;
  if (c.error !== undefined) return `${head}>\n      <error message="${xml(c.error)}" type="Error">${xml(c.error)}</error>\n    </testcase>\n`;
  if (c.skip !== undefined) return `${head}>\n      <skipped message="${xml(c.skip)}"/>\n    </testcase>\n`;
  return `${head}/>\n`;
}

/** The run as a JUnit file: one test suite (the notebook), a test case per request/step and per test. */
export function junitOf(r: RunResult, at: Date): string {
  const cases = casesOf(r);
  const n = (k: "fail" | "error" | "skip") => cases.filter((c) => c[k] !== undefined).length;
  const counts = `tests="${cases.length}" failures="${n("fail")}" errors="${n("error")}" skipped="${n("skip")}" time="${secs(r.ms)}"`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="${xml(r.name)}" ${counts}>\n` +
    `  <testsuite name="${xml(r.name)}" ${counts} timestamp="${at.toISOString().slice(0, 19)}">\n${cases.map(caseXml).join("")}  </testsuite>\n</testsuites>\n`;
}
