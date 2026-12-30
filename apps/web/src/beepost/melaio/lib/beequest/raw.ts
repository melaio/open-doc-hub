// A request as one text, and a change to that text back as its fields
// (US-P97.5.2). Beepost's Raw tab and a notebook's preview both use this, so
// editing either one means the same thing.
import { parseRaw } from "./intruder";
import type { KV, ReqData } from "./model";

export type Filler = (s: string) => string;

export const rawPairs = (l: KV[], f: Filler = (s) => s) =>
  l.filter((x) => !x.off && x.key.trim()).map((x) => `${f(x.key.trim())}=${f(x.value)}`).join("&");

export const pairsOf = (s: string): KV[] => s.split("&").filter((x) => x.trim()).map((x) => {
  const i = x.indexOf("=");
  return { key: (i < 0 ? x : x.slice(0, i)).trim(), value: i < 0 ? "" : x.slice(i + 1) };
});

/** The body as text: a form's rows joined; nothing for a body that isn't text (a file, multipart's parts). */
export const rawBody = (r: ReqData, f: Filler = (s) => s) => r.body.mode === "form" ? rawPairs(r.body.form, f)
  : r.body.mode === "json" || r.body.mode === "text" || r.body.mode === "xml" || r.body.mode === "graphql" ? f(r.body.text) : "";

/** The request as saved, as one text: the request line (params on the URL), its headers, a blank line, its body.
 *  f fills its {{variables}} in: the Raw tab shows the values they have now. */
export function rawText(r: ReqData, f: Filler = (s) => s): string {
  const url = f(r.url.trim()), qs = rawPairs(r.params, f);
  const line = `${r.method || "GET"} ${qs ? url + (!url.includes("?") ? "?" : /[?&]$/.test(url) ? "" : "&") + qs : url} HTTP/1.1`;
  return [line, ...r.headers.filter((h) => !h.off && h.key.trim()).map((h) => `${f(h.key.trim())}: ${f(h.value)}`)].join("\n") + "\n\n" + rawBody(r, f);
}

/** A change to that text, as the request's fields: the method, the URL (its query split back into params) and the
 *  headers; the body too, but only when the body is what changed — editing a header leaves a file or multipart body be.
 *  shown: the text as it was displayed, so a field still as shown keeps its {{variables}} — only what changed is written back. */
export function applyRaw(r: ReqData, text: string, shown?: string): Partial<ReqData> {
  const p = parseRaw(text), s = shown === undefined ? undefined : parseRaw(shown);
  const at = p.url.indexOf("?");
  const query = at < 0 ? "" : p.url.slice(at + 1);
  const hash = query.indexOf("#");
  const out: Partial<ReqData> = {};
  if (!s || p.url !== s.url) {
    out.url = (at < 0 ? p.url : p.url.slice(0, at)) + (hash < 0 ? "" : query.slice(hash));
    out.params = [...pairsOf(hash < 0 ? query : query.slice(0, hash)), ...r.params.filter((x) => x.off)];
  }
  if (!s || p.method !== s.method) out.method = p.method ? p.method.toUpperCase() : r.method;
  const same = (a: { name: string; value: string }[], b: { name: string; value: string }[]) =>
    a.length === b.length && a.every((h, i) => h.name === b[i].name && h.value === b[i].value);
  if (!s || !same(p.headers, s.headers)) {
    out.headers = [...p.headers.map((h) => ({ key: h.name, value: h.value })), ...r.headers.filter((x) => x.off)];
  }
  if (s && p.body === s.body) return out;
  if (!p.body.trim()) return { ...out, body: { ...r.body, mode: "none", text: "" } };
  const ct = p.headers.find((h) => h.name.toLowerCase() === "content-type")?.value.toLowerCase() ?? "";
  if (r.body.mode === "form" || ct.includes("application/x-www-form-urlencoded")) return { ...out, body: { ...r.body, mode: "form", form: pairsOf(p.body) } };
  const t = p.body.trimStart();
  const mode = r.body.mode === "json" || r.body.mode === "text" || r.body.mode === "xml" || r.body.mode === "graphql" ? r.body.mode
    : ct.includes("json") || t.startsWith("{") || t.startsWith("[") ? "json" : "text";
  return { ...out, body: { ...r.body, mode, text: p.body } };
}
