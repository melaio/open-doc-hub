// Secret values out of a run's result (US-H1.5/AC7): wherever one appears verbatim — the request sent, the response's
// headers and body (a base64 body too), logs, test messages, outputs — it becomes ••••, for every role. Its URL-encoded
// and JSON-escaped forms too. Values shorter than 3 characters aren't masked (they would mask everything).
export const MASK = "••••";
export const MIN_SECRET = 3;

export function maskSecrets<T>(value: T, secrets: Iterable<string>): T {
  const forms = new Set<string>();
  for (const s of secrets) {
    if (typeof s !== "string" || s.length < MIN_SECRET) continue;
    forms.add(s);
    forms.add(encodeURIComponent(s));
    forms.add(JSON.stringify(s).slice(1, -1));
  }
  const list = [...forms].filter((s) => s.length >= MIN_SECRET).sort((a, b) => b.length - a.length);
  if (!list.length) return value;
  const bytes = list.map((s) => Buffer.from(s));
  const text = (s: string) => list.reduce((t, x) => (t.includes(x) ? t.split(x).join(MASK) : t), s);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return text(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(o)) out[k] = walk(x);
      if (o.base64 === true && typeof o.body === "string") out.body = maskBase64(o.body, bytes);
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

/** A body that isn't text: the secrets' bytes replaced in the decoded bytes. */
function maskBase64(b64: string, secrets: Buffer[]): string {
  let buf = Buffer.from(b64, "base64");
  const mask = Buffer.from(MASK);
  for (const s of secrets) {
    const parts: Buffer[] = [];
    let from = 0;
    for (let i = buf.indexOf(s); i >= 0; i = buf.indexOf(s, from)) {
      parts.push(buf.subarray(from, i), mask);
      from = i + s.length;
    }
    if (parts.length) buf = Buffer.concat([...parts, buf.subarray(from)]);
  }
  return buf.toString("base64");
}
