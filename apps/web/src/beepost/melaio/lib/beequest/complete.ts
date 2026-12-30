// Autocomplete in Beequest's scripts: bee.* and, from the last run, the fields of
// what came back and what was sent — bee.response.json().data.token,
// bee.response.headers["content-type"]… read off a sample of them.
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import type { BeeResponse, BeeSendReq } from "../types";
import { bodyValue, headerMap } from "./model";

/** Expressions a script starts from → a value standing for each (functions stand for methods). */
export type Sample = Record<string, unknown>;

const fn = () => undefined;
const ident = (k: string) => /^[A-Za-z_$][\w$]*$/.test(k);
export const preview = (v: unknown) => { const s = v === undefined ? "undefined" : JSON.stringify(v) ?? String(v); return s.length > 40 ? s.slice(0, 39) + "…" : s; };

/** A value's leaves as paths (arrays: their first item), at most `max`. */
export function leaves(v: unknown, path: string[] = [], out: { path: string[]; value: unknown }[] = [], max = 80): { path: string[]; value: unknown }[] {
  if (out.length >= max) return out;
  if (Array.isArray(v)) { if (v.length && path.length < 8) leaves(v[0], [...path, "0"], out, max); else out.push({ path, value: v }); }
  else if (v && typeof v === "object" && path.length < 8) for (const [k, x] of Object.entries(v)) leaves(x, [...path, k], out, max);
  else out.push({ path, value: v });
  return out;
}
/** A path as JavaScript after an expression: .data.items[0]["x-id"]. */
export const jsPath = (p: string[]) => p.map((s) => (/^\d+$/.test(s) ? `[${s}]` : ident(s) ? "." + s : `[${JSON.stringify(s)}]`)).join("");

/** What a request's scripts reach, filled from its last run where there is one. */
export function scriptSample(res?: BeeResponse, req?: BeeSendReq): Sample {
  const rh = res ? headerMap(res.headers) : {};
  const body = res && !res.error && !res.base64 ? bodyValue(res.body, rh["content-type"]) : undefined;
  const kv = { get: fn, set: fn };
  const response = { status: res?.status ?? 200, statusText: res?.statusText ?? "", grpc: res?.grpc, headers: rh, trailers: headerMap(res?.trailers), body: "", timeMs: res?.timeMs ?? 0, size: res?.size ?? 0, json: fn, text: fn };
  const request = { method: req?.method ?? "GET", url: req?.url ?? "", headers: req ? headerMap(req.headers) : {}, body: req?.body ?? "", grpc: req?.grpc ? { method: req.grpc.method } : undefined };
  return {
    bee: { request, response, input: null, steps: {}, vars: kv, env: kv, test: fn, expect: fn, output: null },
    "bee.response.json()": body,
  };
}

const EXPR = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*|\(\)|\[\d+\]|\["[^"]*"\])*)\.([\w$]*)$/;
const PART = /\.([A-Za-z_$][\w$]*)|\[(\d+)\]|\["([^"]*)"\]|(\(\))/g;

/** A completion source: after `expr.`, the keys of what `expr` is in the sample. */
export function sampleSource(get: () => Sample | undefined) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const s = get();
    if (!s) return null;
    const line = ctx.state.doc.lineAt(ctx.pos);
    const m = EXPR.exec(line.text.slice(0, ctx.pos - line.from));
    if (!m) return null;
    const expr = m[1];
    // The longest root it starts with (bee.response.json() before bee).
    const root = Object.keys(s).filter((r) => expr === r || expr.startsWith(r + ".") || expr.startsWith(r + "[")).sort((a, b) => b.length - a.length)[0];
    if (!root) return null;
    let v: unknown = s[root];
    for (const p of expr.slice(root.length).matchAll(PART)) {
      if (p[4] || v == null || typeof v !== "object") { v = undefined; break; }
      v = (v as Record<string, unknown>)[p[1] ?? p[2] ?? p[3]];
    }
    if (v == null || typeof v !== "object") return null;
    const entries: [string, unknown][] = Array.isArray(v) ? [["length", v.length], ...v.slice(0, 1).map((x): [string, unknown] => ["0", x])] : Object.entries(v);
    const options: Completion[] = entries.slice(0, 300).map(([k, x]) => {
      const method = typeof x === "function";
      const o: Completion = { label: k, type: method ? "method" : "property", detail: method ? "()" : preview(x), boost: method ? -1 : 0 };
      if (method) o.apply = k + "()";
      // Not a name: o["content-type"], o[0] — the dot goes.
      else if (!ident(k)) o.apply = (view: EditorView, _c: Completion, from: number, to: number) => view.dispatch({ changes: { from: from - 1, to, insert: `[${/^\d+$/.test(k) ? k : JSON.stringify(k)}]` } });
      return o;
    });
    return { from: ctx.pos - m[2].length, options, validFor: /^[\w$]*$/ };
  };
}
