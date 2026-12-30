// Ported from melaio-one/frontend/src/lib/beequest/docdoc.ts (US-H1.1): the parts writeCase needs, bodies as
// Melaio writes them.
//
// A notebook's doc as the reader shows it: prose, and the response cases written in it. A case is a fence
//
//   ```response 200
//   Content-Type: application/json
//
//   {"ok": true}
//   ```
//
// headers until the first blank line, then the body. Cases one after another are one picker.
import type { BeeResponse } from "./types";

export interface DocCase {
  status: number;
  statusText?: string;
  headers: { name: string; value: string }[];
  body: string;
  /** the example of the request it came from (unset: written in the doc) */
  example?: string;
  /** that example's name */
  exampleName?: string;
  /** the fence's opening line, as a line number in the Markdown */
  from: number;
  /** after its closing fence */
  to: number;
}

export type DocBlock =
  | { kind: "md"; text: string; /** its lines in the cell (0-based, `to` exclusive) */ from: number; to: number }
  | { kind: "cases"; cases: DocCase[] }
  | { kind: "badCase"; text: string; reason: string };

const FENCE = /^ {0,3}(`{3,})(.*)$/;
const CLOSE = /^ {0,3}`{3,}\s*$/;
const HEADER = /^([A-Za-z0-9!#$%&'*+.^_`|~-]+)\s*:\s*(.*)$/;
const STATUS_LINE = /^HTTP\/[\d.]+\s+(\d{3})(?:\s+(.*))?$/;

/** A valid HTTP status, or 0. */
export const caseStatus = (s: string): number => {
  const n = Number(s.trim());
  return Number.isInteger(n) && n >= 100 && n <= 599 ? n : 0;
};

/** A fence's info as a case: "response 200" → 200; not a case → 0. */
export function caseInfo(info: string): { status: number; statusText?: string } {
  const m = /^response\b\s*(.*)$/i.exec(info.trim());
  if (!m) return { status: 0 };
  const [head = "", ...rest] = m[1].trim().split(/\s+/);
  return { status: caseStatus(head), statusText: rest.join(" ") || undefined };
}

export const caseStatusOf = (info: string): number => caseInfo(info).status;

/** A case's text as its parts: headers until the first blank line (or a line that isn't one), then the body. */
export function parseCaseContent(text: string): { statusText?: string; headers: { name: string; value: string }[]; body: string } {
  const lines = text.split("\n");
  let i = 0;
  let statusText: string | undefined;
  const first = lines[0] === undefined ? undefined : STATUS_LINE.exec(lines[0].trim());
  if (first) {
    statusText = first[2]?.trim() || undefined;
    i = 1;
  }
  const headers: { name: string; value: string }[] = [];
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { i++; break; }
    const m = HEADER.exec(line);
    if (!m) break;
    headers.push({ name: m[1], value: m[2] });
  }
  return { statusText, headers, body: lines.slice(i).join("\n") };
}

/** A Markdown text as prose and response cases, in the order they read. */
export function parseDoc(markdown: string): DocBlock[] {
  const lines = markdown.split("\n");
  const out: DocBlock[] = [];
  let prose = 0;
  const flush = (to: number) => {
    if (to <= prose) return;
    const text = lines.slice(prose, to).join("\n");
    if (text.trim()) out.push({ kind: "md", text, from: prose, to });
    prose = to;
  };
  let i = 0;
  while (i < lines.length) {
    const open = FENCE.exec(lines[i]);
    if (!open || open[2].trim().startsWith("`")) { i++; continue; }
    const info = open[2].trim();
    let end = i + 1;
    while (end < lines.length && !CLOSE.test(lines[end])) end++;
    if (end >= lines.length) { i++; continue; } // an unclosed fence reads as text
    flush(i);
    if (!/^response\b/i.test(info)) { i = end + 1; continue; }
    const head = caseInfo(info);
    if (!head.status) {
      out.push({ kind: "badCase", text: lines.slice(i, end + 1).join("\n"), reason: `“${info}” is not a response case: write “response” and a status from 100 to 599` });
      prose = end + 1;
      i = end + 1;
      continue;
    }
    const cases: DocCase[] = [];
    let j = i;
    for (;;) {
      const content = lines.slice(j + 1, end).join("\n").replace(/\s+$/, "");
      const c = parseCaseContent(content);
      const info = caseInfo(lines[j].trim().replace(/^ {0,3}`{3,}/, ""));
      cases.push({ status: info.status, statusText: c.statusText ?? info.statusText, headers: c.headers, body: c.body, from: j, to: end + 1 });
      // A blank line or two, then another response fence: the same picker.
      let k = end + 1;
      while (k < lines.length && !lines[k].trim()) k++;
      const next = k < lines.length ? FENCE.exec(lines[k]) : null;
      if (!next || next[2].trim().startsWith("`") || caseStatusOf(next[2].trim()) === 0) break;
      let nend = k + 1;
      while (nend < lines.length && !CLOSE.test(lines[nend])) nend++;
      if (nend >= lines.length) break;
      j = k;
      end = nend;
    }
    out.push({ kind: "cases", cases });
    prose = end + 1;
    i = end + 1;
  }
  flush(lines.length);
  return out;
}

/** The cases a doc writes, in order. */
export const docCases = (markdown: string): DocCase[] =>
  parseDoc(markdown).flatMap((b) => (b.kind === "cases" ? b.cases : []));

/** A body larger than this is not written into a doc. */
export const MAX_CASE_BYTES = 1024 * 1024;

/** A response as the case it writes: its status, its headers, its body (a binary, or a very large one, left out). */
export function caseFromResponse(res: BeeResponse): { status: number; statusText?: string; headers: { name: string; value: string }[]; body: string } {
  const body = res.base64 ? "" : res.body ?? "";
  return { status: res.status, statusText: res.statusText, headers: res.headers ?? [], body: body.length > MAX_CASE_BYTES ? "" : body };
}

export interface CaseWrite {
  status: number;
  statusText?: string;
  headers: { name: string; value: string }[];
  body: string;
}

function renderCase(c: CaseWrite): string[] {
  const out = [`\`\`\`response ${c.status}${c.statusText ? " " + c.statusText : ""}`];
  for (const h of c.headers) out.push(`${h.name}: ${h.value}`);
  out.push("");
  if (c.body) out.push(...c.body.split("\n"));
  out.push("```");
  return out;
}

/**
 * The Markdown with a case's content replaced: the case of that status when the doc has one, else a new one
 * after the last case, else a new picker at the end. Every other byte stays as it was.
 */
export function writeCase(markdown: string, res: BeeResponse | CaseWrite): string {
  const c: CaseWrite = "timeMs" in res ? caseFromResponse(res as BeeResponse) : (res as CaseWrite);
  const lines = markdown.split("\n");
  const cases = docCases(markdown);
  const body = renderCase(c);
  const same = cases.find((x) => x.status === c.status);
  if (same) return [...lines.slice(0, same.from), ...body, ...lines.slice(same.to)].join("\n");
  const last = cases[cases.length - 1];
  if (last) return [...lines.slice(0, last.to), "", ...body, ...lines.slice(last.to)].join("\n");
  const gap = markdown.trim() ? [""] : [];
  const tail = markdown && !markdown.endsWith("\n") ? [""] : [];
  return [...lines, ...gap, ...tail, ...body].join("\n") + "\n";
}
