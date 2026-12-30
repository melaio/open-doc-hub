// US-H2.2/AC3: a document's operations as Melaio request notebooks. The request an operation becomes is ported from
// Melaio's frontend/src/lib/beequest/openapi.ts (US-P20.2.1), so the hub and Melaio make the same request
// ({{baseUrl}}/pets/{{petId}}, a sample body from its examples or its schema, the security scheme's auth). Swagger 2.0's
// body and formData parameters, consumes and securityDefinitions are read there as their OpenAPI 3 equivalents. Hub
// additions: the folders (x-tagGroups → tags → sub-tags, Other for an untagged operation) and the operation's key.
import { notebookOf, slugify, type NotebookFile } from "@beepost-hub/format";
import { isObj, openApiVersion, str, type J } from "./parse";

export interface KV { key: string; value: string; off?: boolean }
export interface FormPart extends KV { file?: boolean }
/** A request notebook's beepost cell data: Melaio's ReqData without `post` (a notebook keeps it in its test cell). */
export interface ReqData {
  method: string;
  url: string;
  params: KV[];
  headers: KV[];
  body: { mode: string; text: string; form: KV[]; parts?: FormPart[]; file?: string };
  auth: { type: string; [key: string]: unknown };
  pre: string;
}

const newReq = (p: Partial<ReqData> = {}): ReqData => ({ method: "GET", url: "", params: [], headers: [], body: { mode: "none", text: "", form: [] }, auth: { type: "none" }, pre: "", ...p });
const list = (v: unknown): J[] => (Array.isArray(v) ? v : []);
const off = (x: boolean) => (x ? { off: true } : {});

export const OPS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
/** How deep a sample body goes into nested schemas (a $ref loop stops sooner, where it loops). */
const MAX_DEPTH = 8;

/** A $ref inside the document (#/components/schemas/Pet); another file's isn't followed. */
export function pointer(root: J, ref: string): J {
  if (!ref.startsWith("#")) return undefined;
  let cur = root;
  for (const raw of ref.slice(1).split("/").slice(1)) {
    let k = raw;
    try { k = decodeURIComponent(raw); } catch { /* as it is */ }
    k = k.replace(/~1/g, "/").replace(/~0/g, "~");
    cur = isObj(cur) || Array.isArray(cur) ? (cur as J)[k] : undefined;
    if (cur === undefined) return undefined;
  }
  return cur;
}
/** A parameter, request body, example or security scheme behind its $ref (a few hops). */
export const deref = (root: J, x: J, n = 0): J => (isObj(x) && typeof x.$ref === "string" && n < 20 ? deref(root, pointer(root, x.$ref), n + 1) : x);

const FORMATS: Record<string, string> = {
  "date-time": "2024-01-01T00:00:00Z", date: "2024-01-01", time: "12:00:00", email: "user@example.com", uuid: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  uri: "https://example.com", url: "https://example.com", hostname: "example.com", ipv4: "192.0.2.1", ipv6: "2001:db8::1", byte: "", binary: "", password: "",
};

/** A value like the schema says: its example, default or first enum value, else made from its type — following $ref
 *  (a loop ends where it loops) up to MAX_DEPTH levels. write: a request's body (readOnly properties left out). */
export function sampleOf(root: J, schema: J, write = false): unknown {
  const walk = (s: J, depth: number, refs: string[]): unknown => {
    if (!isObj(s)) return undefined;
    if (typeof s.$ref === "string") {
      if (refs.includes(s.$ref)) return undefined;
      const t = pointer(root, s.$ref);
      const rest = { ...s };
      delete rest.$ref;
      return walk(Object.keys(rest).length && isObj(t) ? { ...t, ...rest } : t, depth, [...refs, s.$ref]); // 3.1: keywords next to $ref
    }
    if (depth > MAX_DEPTH) return undefined;
    if (s.example !== undefined) return s.example;
    if (Array.isArray(s.examples) && s.examples.length) return s.examples[0];
    if (s.const !== undefined) return s.const;
    if (s.default !== undefined) return s.default;
    if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
    const of = Array.isArray(s.allOf) ? s.allOf : Array.isArray(s.oneOf) ? s.oneOf.slice(0, 1) : Array.isArray(s.anyOf) ? s.anyOf.slice(0, 1) : undefined;
    if (of) {
      const rest = { ...s };
      delete rest.allOf; delete rest.oneOf; delete rest.anyOf;
      const parts = [...of, ...(rest.properties || rest.type || rest.items ? [rest] : [])].map((p) => walk(p, depth, refs)).filter((v) => v !== undefined);
      return parts.length && parts.every(isObj) ? Object.assign({}, ...parts) : parts[0];
    }
    let type = Array.isArray(s.type) ? (s.type.find((t: J) => t !== "null") ?? "null") : s.type;
    if (!type) type = s.properties || s.additionalProperties ? "object" : s.items ? "array" : undefined;
    switch (type) {
      case "object": {
        const out: Record<string, unknown> = {};
        for (const [k, p] of Object.entries(isObj(s.properties) ? s.properties : {})) {
          if (write && ((p as J)?.readOnly || deref(root, p)?.readOnly)) continue;
          const v = walk(p, depth + 1, refs);
          if (v !== undefined) out[k] = v;
        }
        return out;
      }
      case "array": { const v = walk(s.items, depth + 1, refs); return v === undefined ? [] : [v]; }
      case "string": return FORMATS[str(s.format)] ?? "string";
      case "integer": case "number": return typeof s.minimum === "number" ? s.minimum : 0;
      case "boolean": return true;
      case "null": return null;
      default: return undefined;
    }
  };
  return walk(schema, 0, []);
}

/** A media type's sample: its example, its first example, else its schema's. */
export function mediaSample(root: J, m: J, write: boolean): unknown {
  if (!isObj(m)) return undefined;
  if (m.example !== undefined) return m.example;
  if (isObj(m.examples)) {
    const e = deref(root, Object.values(m.examples)[0]);
    if (isObj(e) && e.value !== undefined) return e.value;
  }
  return sampleOf(root, m.schema, write);
}

/** A value as a query, header or form field's text. */
const scalar = (v: unknown): string => (v == null ? "" : typeof v === "string" ? v : Array.isArray(v) ? v.map(scalar).join(",") : typeof v === "object" ? JSON.stringify(v) : String(v));

function paramValue(root: J, p: J): string {
  if (p.example !== undefined) return scalar(p.example);
  if (p["x-example"] !== undefined) return scalar(p["x-example"]);
  if (isObj(p.examples)) {
    const e = deref(root, Object.values(p.examples)[0]);
    if (isObj(e) && e.value !== undefined) return scalar(e.value);
  }
  if (isObj(p.content)) return scalar(mediaSample(root, Object.values(p.content)[0], false));
  // Swagger 2 keeps a parameter's type, format, enum, default and items on the parameter itself.
  return scalar(sampleOf(root, p.schema ?? (p.type ? p : undefined)));
}

/** The content type a body is made for: JSON first, then forms, XML, text, whatever's first. */
export function pickType(types: string[]): string | undefined {
  const by = (re: RegExp) => types.find((t) => re.test(t.toLowerCase()));
  return by(/^application\/json/) ?? by(/[/+]json/) ?? by(/x-www-form-urlencoded/) ?? by(/^multipart\/form-data/) ?? by(/xml/) ?? by(/^text\//) ?? types[0];
}

const DEFAULT_CT: Record<string, string> = { json: "application/json", xml: "application/xml", text: "text/plain" };

function setBody(root: J, r: ReqData, ct: string, m: J) {
  const low = ct.toLowerCase(), v = mediaSample(root, m, true);
  if (/json/.test(low)) r.body = { mode: "json", text: v === undefined ? "" : JSON.stringify(v, null, 2), form: [] };
  else if (/x-www-form-urlencoded/.test(low)) r.body = { mode: "form", text: "", form: isObj(v) ? Object.entries(v).map(([key, x]) => ({ key, value: scalar(x) })) : [] };
  else if (/^multipart\//.test(low)) {
    const sch = deref(root, m?.schema), props = isObj(sch?.properties) ? sch.properties : {};
    const parts: FormPart[] = Object.entries(props).map(([key, p]) => {
      const d = deref(root, p);
      const file = d?.format === "binary" || d?.format === "base64" || d?.type === "file" || (d?.type === "array" && deref(root, d.items)?.format === "binary");
      return file ? { key, value: "", file: true } : { key, value: scalar(isObj(v) ? v[key] : undefined) };
    });
    r.body = { mode: "multipart", text: "", form: [], parts };
  } else if (/xml/.test(low)) r.body = { mode: "xml", text: typeof v === "string" ? v : "", form: [] };
  else if (/^text\//.test(low)) r.body = { mode: "text", text: v === undefined ? "" : scalar(v), form: [] };
  else { r.body = { mode: "binary", text: "", form: [], file: "" }; return; }
  // A JSON type of its own (application/merge-patch+json…), text/xml…: said, since the default would be another.
  const def = DEFAULT_CT[r.body.mode];
  if (def && !low.startsWith(def)) r.headers.push({ key: "Content-Type", value: ct });
}

// ---------- security ----------

/** How a request sends a security scheme (Melaio's working copy, until auth is inherited from the collection). */
type Apply = (r: ReqData) => void;

function schemeOf(s: J): Apply | undefined {
  if (!isObj(s)) return undefined;
  const bearer: Apply = (r) => { r.auth = { type: "bearer", token: "{{token}}" }; };
  const basic: Apply = (r) => { r.auth = { type: "basic", user: "{{username}}", pass: "{{password}}" }; };
  const t = str(s.type);
  if (t === "basic") return basic; // Swagger 2
  if (t === "http") {
    const sc = str(s.scheme).toLowerCase();
    return sc === "bearer" ? bearer : sc === "basic" ? basic : undefined;
  }
  if (t === "apiKey") {
    const where = str(s.in) || "header", key = str(s.name);
    return (r) => {
      if (where === "query") r.params.push({ key, value: "{{apiKey}}" });
      else if (where === "cookie") r.headers.push({ key: "Cookie", value: `${key}={{apiKey}}` });
      else r.auth = { type: "header", header: key, value: "{{apiKey}}" };
    };
  }
  if (t === "oauth2" || t === "openIdConnect") return bearer;
  return undefined;
}

/** The scheme a security requirement list asks for first ({} — none needed — passed over). */
const firstScheme = (sec: J) => list(sec).flatMap((req) => (isObj(req) ? Object.keys(req) : []))[0];

// ---------- operations ----------

function requestOf(root: J, v2: boolean, path: string, method: string, item: J, op: J, schemes: Map<string, Apply>): ReqData {
  const r = newReq({ method: method.toUpperCase(), url: "{{baseUrl}}" + path.replace(/\{([^}]+)\}/g, "{{$1}}") });
  // The path's parameters, then the operation's (the same name and place: the operation's wins).
  const ps = new Map<string, J>();
  for (const p of [...list(item.parameters), ...list(op.parameters)]) { const d = deref(root, p); if (isObj(d) && d.name != null) ps.set(`${str(d.in)}:${str(d.name)}`, d); }
  const cookies: string[] = [], form: J[] = [];
  let cookieOn = false, bodyParam: J;
  for (const p of ps.values()) {
    const key = str(p.name), need = !!p.required;
    if (p.in === "query") r.params.push({ key, value: paramValue(root, p), ...off(!need) });
    else if (p.in === "header" && !/^(accept|content-type|authorization)$/i.test(key)) r.headers.push({ key, value: paramValue(root, p), ...off(!need) });
    else if (p.in === "cookie") { cookies.push(`${key}=${paramValue(root, p)}`); cookieOn ||= need; }
    else if (p.in === "body") bodyParam = p;
    else if (p.in === "formData") form.push(p);
  }
  if (cookies.length) r.headers.push({ key: "Cookie", value: cookies.join("; "), ...off(!cookieOn) });
  if (v2) {
    const consumes = list(op.consumes ?? root.consumes).map(str);
    if (bodyParam) setBody(root, r, pickType(consumes.length ? consumes : ["application/json"]) ?? "application/json", { schema: bodyParam.schema, ...(bodyParam["x-example"] !== undefined ? { example: bodyParam["x-example"] } : {}) });
    else if (form.length) {
      const multi = form.some((p) => p.type === "file") || (consumes.some((c) => /multipart/i.test(c)) && !consumes.some((c) => /urlencoded/i.test(c)));
      const kv = (p: J): KV => ({ key: str(p.name), value: paramValue(root, p) });
      r.body = multi ? { mode: "multipart", text: "", form: [], parts: form.map((p): FormPart => (p.type === "file" ? { key: str(p.name), value: "", file: true } : kv(p))) } : { mode: "form", text: "", form: form.map(kv) };
    }
  } else {
    const b = deref(root, op.requestBody);
    const ct = isObj(b?.content) ? pickType(Object.keys(b.content)) : undefined;
    if (ct) setBody(root, r, ct, b.content[ct]);
  }
  schemes.get(firstScheme(op.security ?? root.security) ?? "")?.(r);
  return r;
}

/** Keys in order, undefined left out: the same data gives the same text whatever order it was written in. */
const stable = (v: unknown): string => (Array.isArray(v) ? `[${v.map(stable).join(",")}]`
  : isObj(v) ? `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + stable(v[k])).join(",")}}`
  : JSON.stringify(v) ?? "null");

/** A request's fingerprint: an operation whose fingerprint isn't the one its notebook was made with has changed (AC4). */
export function sigOf(r: ReqData): string {
  const s = stable(r);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// ---------- folders ----------

/** The folder of an operation without a tag (AC3). */
export const OTHER = "Other";

/** A tag or group name as a folder's name: no path separator, reserved or control character, no leading dot, at most 64. */
export function folderName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").trim().replace(/^\.+/, "").replace(/[. ]+$/, "").slice(0, 64).trim();
  return clean || OTHER;
}

/** Each tag's x-tagGroups group: the first group that lists it. */
function groupsOf(doc: J): Map<string, string> {
  const out = new Map<string, string>();
  for (const g of list(doc["x-tagGroups"])) {
    const name = isObj(g) ? str(g.name).trim() : "";
    if (!name) continue;
    for (const t of list(g.tags)) if (!out.has(str(t).trim())) out.set(str(t).trim(), name);
  }
  return out;
}

/** AC3: the folders of an operation whose first tag is `tag`: its x-tagGroups group, then the tag split on `/`
 *  (`Payments/Refunds` nests Refunds under Payments); no tag: Other. */
export function folderOf(tag: string, groups: Map<string, string>): string[] {
  const t = tag.trim();
  const segments = t.split("/").map((s) => s.trim()).filter(Boolean).map(folderName);
  if (!segments.length) return [OTHER];
  const group = groups.get(t) ?? groups.get(t.split("/")[0]!.trim());
  return group ? [folderName(group), ...segments] : segments;
}

// ---------- notebooks ----------

export interface Operation {
  /** How a re-import finds its notebook (implementation note): the operationId, else "METHOD path". */
  key: string;
  method: string;
  path: string;
  name: string;
  folder: string[];
  /** the Markdown a new notebook starts with */
  doc: string;
  request: ReqData;
  sig: string;
}

/** What an imported request keeps in its beepost cell (data.openapi). gone: its operation left the API (AC5). */
export interface OpMark { op: string; sig: string; gone?: boolean }

function docOf(name: string, method: string, path: string, op: J): string {
  const parts = [`# ${name}`, `\`${method} ${path}\``];
  if (op.deprecated === true) parts.push("**Deprecated.**");
  const about = str(op.description).trim();
  if (about) parts.push(about);
  return parts.join("\n\n") + "\n";
}

/** AC3: every operation of the document in its order (paths, then get, put, post…), named by its summary, else its
 *  operationId, else "METHOD path". */
export function operationsOf(doc: J): Operation[] {
  const version = openApiVersion(doc);
  if (!version) throw new Error("not an OpenAPI 3 or Swagger 2 document");
  const v2 = version === "2.0";
  const defs = (v2 ? doc.securityDefinitions : doc.components?.securitySchemes) ?? {};
  const schemes = new Map<string, Apply>();
  for (const [name, s] of Object.entries(isObj(defs) ? defs : {})) { const x = schemeOf(deref(doc, s)); if (x) schemes.set(name, x); }
  const groups = groupsOf(doc);
  const keys = new Set<string>();
  const out: Operation[] = [];
  for (const [path, raw] of Object.entries(isObj(doc.paths) ? doc.paths : {})) {
    const item = deref(doc, raw);
    if (!isObj(item)) continue;
    for (const m of OPS) {
      const op = item[m];
      if (!isObj(op)) continue;
      const method = m.toUpperCase();
      const id = str(op.operationId).trim();
      const key = id && !keys.has(id) ? id : `${method} ${path}`;
      keys.add(key);
      const name = str(op.summary).trim() || id || `${method} ${path}`;
      const request = requestOf(doc, v2, path, m, item, op, schemes);
      out.push({ key, method, path, name, folder: folderOf(str(list(op.tags)[0]), groups), doc: docOf(name, method, path, op), request, sig: sigOf(request) });
    }
  }
  return out;
}

/** AC2: how many servers the document declares (Swagger 2.0: one per scheme of its host). */
export function serverCount(doc: J): number {
  if (openApiVersion(doc) === "2.0") return doc.host ? Math.max(1, list(doc.schemes).length) : 0;
  return list(doc.servers).filter(isObj).length;
}

/** AC3: a new operation's notebook: its doc, then its request with its mark; no test cell yet. */
export function notebookFor(op: Operation): NotebookFile {
  const mark: OpMark = { op: op.key, sig: op.sig };
  return notebookOf({ id: "", kind: "request", name: op.name, data: { ...op.request, openapi: mark, doc: op.doc } });
}

/** A new notebook's file name in its folder, without `.json`. */
export const fileStem = (op: Operation): string => (slugify(op.name) || slugify(op.key) || "operation").slice(0, 60).replace(/-+$/, "");
