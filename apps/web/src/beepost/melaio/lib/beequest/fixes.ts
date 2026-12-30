// Quick fixes for the script errors people hit most: reading a field of
// something that isn't there — `bee.response.json().data.token` when an error
// response has no `data`. The fix reads that chain with ?., so the script goes
// on with undefined instead of failing the step.

export type FixTarget = "pre" | "post" | "step";

/** Which script a step's error came from (run.ts prefixes them), and the engine's message. */
export function scriptOf(error: string): { target: FixTarget; message: string } | undefined {
  const pick: [string, FixTarget][] = [["Before-sending script: ", "pre"], ["After-response script: ", "post"], ["Step script: ", "step"]];
  for (const [p, target] of pick) if (error.startsWith(p)) return { target, message: error.slice(p.length) };
  return undefined;
}

/** The expression (WebKit) or the property (V8) an error says couldn't be read. */
function failedRead(error: string): { expr?: string; prop?: string } | undefined {
  let m = /evaluating '([^']+)'/.exec(error); // WebKit: undefined is not an object (evaluating 'a.b.c')
  if (m) return { expr: m[1] };
  m = /Cannot read propert(?:y|ies) of (?:undefined|null) \(reading '([^']+)'\)|Cannot read property '([^']+)' of (?:undefined|null)/.exec(error); // V8
  if (m) return { prop: m[1] ?? m[2] };
  return undefined;
}

/** a.b().c.d → a.b()?.c?.d · bee.steps.x.body.y → bee.steps.x?.body?.y · r.items[0].id → r?.items?.[0]?.id:
 *  ?. after the last call (what it returned may lack the rest), or after bee.<root>.<name>. */
export function optional(expr: string): string {
  const call = expr.lastIndexOf(")");
  let head: string, tail: string;
  if (call >= 0) { head = expr.slice(0, call + 1); tail = expr.slice(call + 1); }
  else {
    const parts = expr.split(".");
    const keep = parts[0] === "bee" ? Math.min(3, parts.length) : 1;
    head = parts.slice(0, keep).join(".");
    tail = parts.length > keep ? "." + parts.slice(keep).join(".") : "";
  }
  return head + tail.replace(/\?\./g, ".").replace(/\.(?=[\w$])/g, "?.").replace(/\[/g, "?.[");
}

/** The script with the failing chain made optional; undefined when the error isn't that kind, or the chain isn't found. */
export function quickFix(error: string, code: string): { code: string; from: string; to: string } | undefined {
  const f = failedRead(error);
  if (!f) return undefined;
  let from = f.expr;
  if (!from && f.prop) {
    const prop = f.prop.replace(/[$]/g, "\\$");
    from = new RegExp(`[\\w$][\\w$.()\\[\\]'"?]*\\.${prop}(?![\\w$])`).exec(code)?.[0];
  }
  if (!from || !code.includes(from)) return undefined;
  const to = optional(from);
  if (to === from) return undefined;
  return { code: code.split(from).join(to), from, to };
}
