// Run reports (US-P20.4.2): a folder's or collection's run, or a run with data, as CSV, JUnit XML or one HTML file that
// opens offline (its styles inside, no script, nothing to fetch). A collection run's report is made from the run as
// kept — the core masked it (beeRunMasked) — and a run with data's from its rows with the run's secrets hidden, so no
// report holds a secret. The CLI (gitmama-core call run) writes its reports with these as well.
import type { BeeRunRecord, BeeRunTest } from "../types";
import { toCsv, type RowRun } from "./data";
import { fmtMs } from "./model";

export type ReportFormat = "csv" | "html" | "junit";
export const REPORTS: { f: ReportFormat; label: string; ext: string }[] = [
  { f: "csv", label: "CSV", ext: ".csv" },
  { f: "html", label: "HTML", ext: ".html" },
  { f: "junit", label: "JUnit", ext: ".junit.xml" },
];

/** A request (or a flow's step) in a report: what it sent and got, masked. */
export interface ReportStep { name: string; state: string; ms?: number; error?: string; tests: BeeRunTest[]; method?: string; url?: string; status?: number; body?: string }
/** A request or flow in a report, in one iteration (a run with data: one row). */
export interface ReportItem { name: string; kind: "request" | "flow"; iteration: number; state: string; ms?: number; error?: string; tests: BeeRunTest[]; steps: ReportStep[] }
export interface Report { name: string; /** when it started */ at: string; ms: number; items: ReportItem[] }

// A response's body in the HTML report: its start (a kept run's bodies are cut at 64 KB already).
const BODY_MAX = 4000;
const cut = (s: string) => (s.length > BODY_MAX ? s.slice(0, BODY_MAX) + "…" : s);
const passed = (t: BeeRunTest[]) => (t.length ? `${t.filter((x) => x.ok).length}/${t.length}` : "");
const statusOf = (it: ReportItem) => it.steps.filter((s) => s.status).at(-1)?.status;
const iso = (at: string) => { const d = new Date(at); return isNaN(d.getTime()) ? "" : d.toISOString(); };

/** A folder's or collection's run as kept (masked by the core) as a report. */
export function reportOfRun(r: Pick<BeeRunRecord, "name" | "at" | "ms" | "items">): Report {
  return {
    name: r.name, at: r.at, ms: r.ms,
    items: r.items.map((it) => ({
      name: it.name, kind: it.kind, iteration: it.iteration, state: it.state, ms: it.ms, error: it.error, tests: it.tests ?? [],
      steps: (it.steps ?? []).map((s) => ({
        name: s.name, state: s.state, ms: s.ms, error: s.error, tests: s.tests ?? [], method: s.req?.method, url: s.req?.url,
        status: s.res && !s.res.error ? s.res.status : undefined, body: s.res?.body && !s.res.base64 ? cut(s.res.body) : undefined,
      })),
    })),
  };
}

/** A text with each secret as ••••, as the core masks it (beeHide): as typed and as sent in a URL. */
export function hideSecrets(s: string, secrets: string[]): string {
  for (const v of secrets) {
    if (v.length < 3) continue; // too short to mask without hiding everything else
    s = s.split(v).join("••••");
    const e = encodeURIComponent(v).replace(/%20/g, "+");
    if (e !== v) s = s.split(e).join("••••");
  }
  return s;
}

/** A report with each secret as •••• in all its texts (the CLI's: secrets it was given in its environment). */
export function hideReport(r: Report, secrets: string[]): Report {
  if (!secrets.length) return r;
  const h = <T extends string | undefined>(s: T): T => (s === undefined ? s : hideSecrets(s, secrets)) as T;
  const tests = (l: BeeRunTest[]) => l.map((t) => ({ ...t, name: h(t.name), ...(t.error ? { error: h(t.error) } : {}) }));
  return {
    ...r, name: h(r.name),
    items: r.items.map((it) => ({
      ...it, name: h(it.name), error: h(it.error), tests: tests(it.tests),
      steps: it.steps.map((s) => ({ ...s, name: h(s.name), error: h(s.error), url: h(s.url), body: h(s.body), tests: tests(s.tests) })),
    })),
  };
}

/** A run with data's rows (each an item) as a report: names, states, statuses and tests, not what they sent — each text
 *  without the run's secrets (secrets, and those its requests carried). */
export function reportOfData(name: string, kind: "request" | "flow", at: number, rows: RowRun[], secrets: string[]): Report {
  const runsOf = (r: RowRun) => (r.run ? [r.run] : Object.values(r.steps ?? {}));
  const all = [...secrets, ...rows.flatMap((r) => runsOf(r).flatMap((s) => s.req?.secrets ?? []))];
  const hide = (s: string) => hideSecrets(s, all);
  const tests = (l: BeeRunTest[]): BeeRunTest[] => l.map((t) => ({ name: hide(t.name), ok: t.ok, ...(t.error ? { error: hide(t.error) } : {}) }));
  const items = rows.map((r): ReportItem => {
    const runs = runsOf(r);
    // A row past the ones whose runs are kept in detail has its tests' counts only.
    const own: BeeRunTest[] = runs.length ? runs.flatMap((s) => s.tests)
      : r.tests ? [{ name: `${r.tests.ok} of ${r.tests.all} tests passed`, ok: r.tests.ok === r.tests.all }] : [];
    return {
      name: hide(r.label), kind, iteration: r.i + 1, state: r.state === "queued" ? "skipped" : r.state, ms: r.ms,
      ...(r.error ? { error: hide(r.error) } : {}), tests: tests(own),
      steps: runs.map((s) => ({ name: hide(s.name), state: s.state, ms: s.ms, ...(s.error ? { error: hide(s.error) } : {}), tests: tests(s.tests), status: s.res && !s.res.error ? s.res.status : undefined })),
    };
  });
  return { name, at: new Date(at).toISOString(), ms: rows.reduce((n, r) => n + (r.ms ?? 0), 0), items };
}

export const reportName = (r: Report, f: ReportFormat) =>
  (r.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "run") + "-report" + REPORTS.find((x) => x.f === f)!.ext;

export function reportText(r: Report, f: ReportFormat): string {
  return f === "csv" ? reportCsv(r) : f === "html" ? reportHtml(r) : reportJUnit(r);
}

/** A line per item and iteration. */
export function reportCsv(r: Report): string {
  return toCsv(["iteration", "item", "kind", "state", "status", "tests", "ms", "error"], r.items.map((it) => [
    String(it.iteration), it.name, it.kind, it.state, String(statusOf(it) ?? ""), passed(it.tests), it.ms !== undefined ? String(it.ms) : "", it.error ?? "",
  ]));
}

// ---------- JUnit ----------

// XML 1.0 can't hold control characters (a test's message may): they're replaced.
const xml = (s: string) => s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "\uFFFD")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const secs = (ms?: number) => ((ms ?? 0) / 1000).toFixed(3);

interface Case { name: string; fail?: string; error?: string; skip?: string }
/** An item's cases: its tests; a failure none of them tells (it couldn't send, a script threw) a case of its own; not
 *  run: one skipped; nothing to tell: one that passed. */
function casesOf(it: ReportItem): Case[] {
  if (it.state === "skipped") return [{ name: it.name, skip: it.error || "Not run" }];
  const out: Case[] = it.tests.map((t) => (t.ok ? { name: t.name } : { name: t.name, fail: t.error || "failed" }));
  if (it.state === "failed" && !it.tests.some((t) => !t.ok)) out.push({ name: it.name, error: it.error || "failed" });
  return out.length ? out : [{ name: it.name }];
}

/** A test suite per item and iteration, a test case per test. */
export function reportJUnit(r: Report): string {
  const seen = new Map<string, number>();
  for (const it of r.items) seen.set(it.name, (seen.get(it.name) ?? 0) + 1);
  const at = iso(r.at), stamp = at ? ` timestamp="${at.slice(0, 19)}"` : "";
  let tests = 0, failures = 0, errors = 0, skipped = 0;
  const suites = r.items.map((it) => {
    const cases = casesOf(it);
    const f = cases.filter((c) => c.fail !== undefined).length, e = cases.filter((c) => c.error !== undefined).length, s = cases.filter((c) => c.skip !== undefined).length;
    tests += cases.length; failures += f; errors += e; skipped += s;
    // The same item in several iterations: told apart by its iteration.
    const suite = seen.get(it.name)! > 1 ? `${it.name} · iteration ${it.iteration}` : it.name;
    const cls = xml(`${r.name} / ${it.name}`);
    return `  <testsuite name="${xml(suite)}" tests="${cases.length}" failures="${f}" errors="${e}" skipped="${s}" time="${secs(it.ms)}"${stamp}>\n` +
      cases.map((c) => {
        const head = `    <testcase classname="${cls}" name="${xml(c.name)}"`;
        if (c.fail !== undefined) return `${head}>\n      <failure message="${xml(c.fail)}" type="AssertionError">${xml(c.fail)}</failure>\n    </testcase>\n`;
        if (c.error !== undefined) return `${head}>\n      <error message="${xml(c.error)}" type="Error">${xml(c.error)}</error>\n    </testcase>\n`;
        if (c.skip !== undefined) return `${head}>\n      <skipped message="${xml(c.skip)}"/>\n    </testcase>\n`;
        return `${head}/>\n`;
      }).join("") + "  </testsuite>\n";
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="${xml(r.name)}" tests="${tests}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${secs(r.ms)}">\n${suites.join("")}</testsuites>\n`;
}

// ---------- HTML ----------

const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const STATE: Record<string, string> = { ok: "passed", failed: "failed", skipped: "not run", running: "running" };
const CSS = `:root{color-scheme:light dark;--ok:#1a7f37;--bad:#cf222e;--skip:#8c959f}
body{font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;margin:24px auto;max-width:1000px;padding:0 16px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:24px 0 8px}
.faint{opacity:.65}.grow{flex:1}.sum{display:flex;gap:16px;margin:8px 0 16px}
.item{border:1px solid #8884;border-radius:6px;padding:8px 12px;margin:6px 0}.item.failed{border-color:var(--bad)}
.head{display:flex;gap:8px;align-items:center}
.dot{width:8px;height:8px;border-radius:50%;background:var(--skip);display:inline-block}.dot.ok{background:var(--ok)}.dot.failed{background:var(--bad)}
.step{margin:4px 0 0 16px}.err,.fail{color:var(--bad)}.pass{color:var(--ok)}
.tests{list-style:none;margin:4px 0 0 16px;padding:0}
code,pre{font:12px ui-monospace,Menlo,monospace}
pre{white-space:pre-wrap;word-break:break-all;max-height:320px;overflow:auto;background:#8881;padding:8px;border-radius:4px}`;

const testsHtml = (l: BeeRunTest[]) => (l.length ? `<ul class="tests">${l.map((t) =>
  `<li class="${t.ok ? "pass" : "fail"}">${t.ok ? "✓" : "✗"} ${html(t.name)}${t.error ? ` <span class="faint">— ${html(t.error)}</span>` : ""}</li>`).join("")}</ul>` : "");

function stepHtml(s: ReportStep, flow: boolean): string {
  const line = [
    flow ? `<span class="dot ${s.state}" title="${STATE[s.state] ?? s.state}"></span> <b>${html(s.name)}</b>` : "",
    s.method && s.url ? `<code>${html(s.method)} ${html(s.url)}</code>` : "",
    s.status ? `<b>${s.status}</b>` : "",
    s.error ? `<span class="err">${html(s.error)}</span>` : "",
    `<span class="faint">${fmtMs(s.ms)}</span>`,
  ].filter(Boolean).join(" ");
  return `<div class="step">${line}${flow ? testsHtml(s.tests) : ""}${s.body ? `<details><summary>Response</summary><pre>${html(s.body)}</pre></details>` : ""}</div>`;
}

/** One file that opens offline: the run's totals, then each iteration's items (a flow: its steps), their tests and responses. */
export function reportHtml(r: Report): string {
  const count = (s: string) => r.items.filter((i) => i.state === s).length;
  const tests = r.items.flatMap((i) => i.tests);
  const iters = [...new Set(r.items.map((i) => i.iteration))];
  const body = iters.map((n) => {
    const its = r.items.filter((i) => i.iteration === n);
    return (iters.length > 1 ? `<h2>Iteration ${n} · ${its.filter((i) => i.state === "ok").length}/${its.length} passed</h2>\n` : "") + its.map((it) =>
      `<section class="item ${it.state}"><div class="head"><span class="dot ${it.state}" title="${STATE[it.state] ?? it.state}"></span><b>${html(it.name)}</b>` +
      `<span class="faint">${it.kind}</span><span class="grow"></span>${it.tests.length ? `<span>${passed(it.tests)} tests</span>` : ""}<span class="faint">${fmtMs(it.ms)}</span></div>` +
      `${it.error ? `<div class="err">${html(it.error)}</div>` : ""}${it.steps.map((s) => stepHtml(s, it.kind === "flow")).join("")}${it.kind === "flow" ? "" : testsHtml(it.tests)}</section>`).join("\n");
  }).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html(r.name)} — run report</title><style>${CSS}</style></head>
<body><h1>${html(r.name)}</h1><div class="faint">${html(iso(r.at) || r.at)} · ${fmtMs(r.ms)} in all</div>
<div class="sum"><span>${count("ok")} passed</span><span>${count("failed")} failed</span>${count("skipped") ? `<span>${count("skipped")} not run</span>` : ""}<span>tests ${tests.filter((t) => t.ok).length}/${tests.length}</span></div>
${body}
</body></html>
`;
}
