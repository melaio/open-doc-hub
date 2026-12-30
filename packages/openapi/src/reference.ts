// US-H2.3: the API Reference of an OpenAPI document. The overview has the API's description, base URLs (servers),
// authentication, errors and the tree of tag groups, tags and endpoints with their counts (AC2). Each endpoint's page
// has its method and path, authorizations, parameters, request body and responses, their schemas with $refs expanded
// and required fields marked (AC3), and code samples (AC4). Everything comes from the document alone, never from the
// collection's notebooks (AC7). The web UI shows this data; markdown.ts writes the same pages as text for the Markdown
// view (US-H2.4) and the search index (US-H2.5).
import { deref, mediaSample, OPS, operationsOf, pickType, pointer, sampleOf, type Operation } from "./convert";
import { isObj, openApiVersion, str, type ApiDocument, type J } from "./parse";
import { codeSamples, type CodeSamples } from "./samples";

/** A schema as the page shows it: a property, an object's properties, an array's items, a choice's options. */
export interface SchemaNode {
  /** a property's or a field's name */
  name?: string;
  /** "object", "string", "integer | string", "array", "oneOf", "anyOf", "any" */
  type: string;
  /** the type as a reader sees it: "Cart", "array of Item", "string (uuid) or null", "one of Card, BankTransfer" */
  label: string;
  /** the schema it came from: #/components/schemas/Cart → "Cart" */
  ref?: string;
  title?: string;
  description?: string;
  required?: boolean;
  nullable?: boolean;
  format?: string;
  enum?: unknown[];
  default?: unknown;
  example?: unknown;
  /** "≥ 1", "at most 64 characters" */
  constraints?: string[];
  readOnly?: boolean;
  writeOnly?: boolean;
  deprecated?: boolean;
  properties?: SchemaNode[];
  /** additionalProperties: what any other key holds */
  additional?: SchemaNode;
  items?: SchemaNode;
  oneOf?: SchemaNode[];
  anyOf?: SchemaNode[];
  /** a $ref to a schema it is already inside: not expanded again */
  circular?: boolean;
}

export type ParamIn = "path" | "query" | "header" | "cookie";
export interface ParamDoc { name: string; in: string; required: boolean; description?: string; deprecated?: boolean; schema: SchemaNode }
export interface BodyDoc { contentType: string; contentTypes: string[]; required: boolean; description?: string; schema?: SchemaNode; example?: unknown }
export interface ResponseDoc { status: string; description: string; contentType?: string; schema?: SchemaNode; example?: unknown }
/** A security scheme: "Bearer token" in the `Authorization` header, "API key" in the `key` query parameter… */
export interface AuthDoc { scheme: string; type: string; in: string; name: string; description?: string }
/** A scheme an endpoint asks for: required unless the endpoint also takes no auth or another scheme. */
export interface AuthUse extends AuthDoc { required: boolean; scopes?: string[] }
/** A scheme the document defines; default: the endpoints ask for it unless they say otherwise. */
export interface AuthScheme extends AuthDoc { default: boolean }
export interface ServerDoc { url: string; description?: string }
export interface ErrorDoc { status: string; description: string; endpoints: number }

export interface ApiOverview {
  title: string;
  version: string;
  spec: string;
  description?: string;
  servers: ServerDoc[];
  auth: AuthScheme[];
  errors: ErrorDoc[];
  endpoints: number;
}

export interface RefEndpoint { kind: "endpoint"; id: string; method: string; path: string; name: string; deprecated?: boolean }
export interface RefGroup { kind: "group"; name: string; path: string; count: number; children: RefNode[] }
export type RefNode = RefGroup | RefEndpoint;

export interface EndpointPage {
  /** "POST /v1/carts": how the page is asked for */
  id: string;
  /** the operation's key (US-H2.2): how its request notebook is found, for Try it */
  key: string;
  method: string;
  path: string;
  name: string;
  operationId?: string;
  description?: string;
  deprecated?: boolean;
  /** the sidebar groups it sits in: tag group, tag, sub-tag */
  folder: string[];
  /** the base URLs it is called on: its own servers, its path's, else the document's */
  servers: ServerDoc[];
  authorizations: AuthUse[];
  parameters: Record<ParamIn, ParamDoc[]>;
  body?: BodyDoc;
  responses: ResponseDoc[];
  samples: CodeSamples;
}

export interface Reference {
  overview: ApiOverview;
  tree: RefNode[];
  /** the page of "METHOD /path"; undefined when the document has no such endpoint */
  endpoint(id: string): EndpointPage | undefined;
}

const list = (v: unknown): J[] => (Array.isArray(v) ? v : []);
const textOf = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// ---------- schemas ----------

/** How deep a schema is expanded (a $ref loop stops sooner, where it loops). */
const MAX_SCHEMA_DEPTH = 12;

function refName(ref: string): string {
  const last = ref.split("/").pop() || ref;
  let name = last;
  try { name = decodeURIComponent(last); } catch { /* as it is */ }
  return name.replace(/~1/g, "/").replace(/~0/g, "~");
}

function typeOf(s: J): { type: string; nullable: boolean } {
  const declared: string[] = Array.isArray(s.type) ? s.type.map(String) : typeof s.type === "string" ? [s.type] : [];
  const nullable = s.nullable === true || declared.includes("null");
  let types = declared.filter((t) => t !== "null");
  if (!types.length && declared.length) return { type: "null", nullable: false };
  if (!types.length) {
    if (isObj(s.properties) || isObj(s.additionalProperties)) types = ["object"];
    else if (s.items !== undefined) types = ["array"];
    else if (Array.isArray(s.oneOf)) types = ["oneOf"];
    else if (Array.isArray(s.anyOf)) types = ["anyOf"];
  }
  return { type: types.join(" | ") || "any", nullable };
}

function constraintsOf(s: J): string[] | undefined {
  const num = (v: unknown): v is number => typeof v === "number";
  const out: string[] = [];
  if (num(s.minimum)) out.push(s.exclusiveMinimum === true ? `> ${s.minimum}` : `≥ ${s.minimum}`);
  else if (num(s.exclusiveMinimum)) out.push(`> ${s.exclusiveMinimum}`);
  if (num(s.maximum)) out.push(s.exclusiveMaximum === true ? `< ${s.maximum}` : `≤ ${s.maximum}`);
  else if (num(s.exclusiveMaximum)) out.push(`< ${s.exclusiveMaximum}`);
  if (num(s.minLength)) out.push(`at least ${s.minLength} characters`);
  if (num(s.maxLength)) out.push(`at most ${s.maxLength} characters`);
  if (typeof s.pattern === "string") out.push(`pattern ${s.pattern}`);
  if (num(s.minItems)) out.push(`at least ${s.minItems} items`);
  if (num(s.maxItems)) out.push(`at most ${s.maxItems} items`);
  if (s.uniqueItems === true) out.push("unique items");
  return out.length ? out : undefined;
}

/** A choice's name in a label: its title, else its schema's name, else its type. */
export const choiceName = (n: SchemaNode): string => n.title ?? n.ref ?? typeLabel(n);

function typeLabel(n: SchemaNode): string {
  const choices = n.oneOf ?? n.anyOf;
  let t = n.type === "array" ? `array of ${n.items ? typeLabel(n.items) : "any"}`
    : choices && (n.type === "oneOf" || n.type === "anyOf") ? `${n.oneOf ? "one of" : "any of"} ${choices.map(choiceName).join(", ")}`
    : n.ref && n.type === "object" ? n.ref
    : n.type;
  if (n.format) t += ` (${n.format})`;
  if (n.nullable) t += " or null";
  return t;
}

function labelled(n: SchemaNode): SchemaNode {
  n.label = typeLabel(n);
  for (const c of [...(n.properties ?? []), ...(n.oneOf ?? []), ...(n.anyOf ?? [])]) labelled(c);
  if (n.items) labelled(n.items);
  if (n.additional) labelled(n.additional);
  return n;
}

/** allOf: the parts' properties as one object (a later part's wins), required where any part requires it. */
function mergeAll(own: SchemaNode, parts: SchemaNode[], required: Set<string>): SchemaNode {
  const props = new Map<string, SchemaNode>();
  for (const part of [...parts, own]) for (const p of part.properties ?? []) props.set(p.name ?? "", p);
  if (!props.size) {
    const first = parts.find((p) => p.type !== "any") ?? parts[0];
    return first ? { ...first, ...(own.description ? { description: own.description } : {}) } : own;
  }
  const choices: SchemaNode | undefined = own.oneOf || own.anyOf ? undefined : parts.find((p) => p.oneOf || p.anyOf);
  return {
    ...own,
    ...(choices?.oneOf ? { oneOf: choices.oneOf } : {}),
    ...(choices?.anyOf ? { anyOf: choices.anyOf } : {}),
    type: own.type === "any" ? "object" : own.type,
    properties: [...props.values()].map((p) => (required.has(p.name ?? "") ? { ...p, required: true } : p)),
  };
}

/** AC3: a schema with its $refs expanded. use: "request" leaves readOnly properties out, "response" writeOnly ones. */
export function schemaNode(root: J, schema: J, use?: "request" | "response"): SchemaNode {
  const flag = use === "request" ? "readOnly" : use === "response" ? "writeOnly" : undefined;
  const hidden = (p: J): boolean => !!flag && (p?.[flag] === true || deref(root, p)?.[flag] === true);
  const walk = (s: J, refs: string[], depth: number): SchemaNode => {
    if (!isObj(s)) return { type: "any", label: "" };
    if (typeof s.$ref === "string") {
      const ref: string = s.$ref;
      const target = pointer(root, ref);
      if (refs.includes(ref)) return { type: isObj(target) ? typeOf(target).type : "any", label: "", ref: refName(ref), circular: true };
      const rest: J = { ...s };
      delete rest.$ref;
      // 3.1: keywords next to a $ref (a description…) apply to it
      return { ...walk(isObj(target) ? { ...target, ...rest } : rest, [...refs, ref], depth), ref: refName(ref) };
    }
    const { type, nullable } = typeOf(s);
    const n: SchemaNode = { type, label: "" };
    if (nullable) n.nullable = true;
    const title = textOf(s.title), description = textOf(s.description);
    if (title) n.title = title;
    if (description) n.description = description;
    if (typeof s.format === "string") n.format = s.format;
    const values = s.const !== undefined ? [s.const] : list(s.enum).filter((v) => v !== null);
    if (values.length) n.enum = values;
    if (s.default !== undefined) n.default = s.default;
    const example = s.example !== undefined ? s.example : list(s.examples)[0];
    if (example !== undefined) n.example = example;
    const constraints = constraintsOf(s);
    if (constraints) n.constraints = constraints;
    if (s.readOnly === true) n.readOnly = true;
    if (s.writeOnly === true) n.writeOnly = true;
    if (s.deprecated === true) n.deprecated = true;
    if (depth >= MAX_SCHEMA_DEPTH) return n;
    if (isObj(s.properties)) {
      const required = new Set(list(s.required).map(String));
      n.properties = Object.entries(s.properties)
        .filter(([, p]) => !hidden(p))
        .map(([name, p]) => ({ name, ...walk(p, refs, depth + 1), ...(required.has(name) ? { required: true } : {}) }));
    }
    if (isObj(s.additionalProperties)) n.additional = walk(s.additionalProperties, refs, depth + 1);
    if (type === "array" || s.items !== undefined) n.items = walk(s.items, refs, depth + 1);
    if (Array.isArray(s.oneOf)) n.oneOf = s.oneOf.map((v: J) => walk(v, refs, depth + 1));
    if (Array.isArray(s.anyOf)) n.anyOf = s.anyOf.map((v: J) => walk(v, refs, depth + 1));
    if (Array.isArray(s.allOf)) {
      const required = new Set([...list(s.required), ...s.allOf.flatMap((p: J) => list(deref(root, p)?.required))].map(String));
      return mergeAll(n, s.allOf.map((p: J) => walk(p, refs, depth)), required);
    }
    return n;
  };
  return labelled(walk(schema, [], 0));
}

// ---------- parameters, bodies, responses ----------

function paramSchema(p: J): J {
  if (isObj(p.schema)) return p.schema;
  if (isObj(p.content)) return (Object.values(p.content)[0] as J)?.schema;
  // Swagger 2.0 keeps a parameter's type, format, items, enum and default on the parameter itself.
  const { name: _name, in: _in, required: _required, description: _description, allowEmptyValue: _empty, collectionFormat: _format, ...rest } = p;
  return rest;
}

function paramDoc(root: J, p: J): ParamDoc {
  const description = textOf(p.description);
  return {
    name: str(p.name),
    in: str(p.in),
    required: p.required === true || p.in === "path",
    ...(description ? { description } : {}),
    ...(p.deprecated === true ? { deprecated: true } : {}),
    schema: schemaNode(root, paramSchema(p), "request"),
  };
}

function described(b: BodyDoc, description: unknown, schema: SchemaNode | undefined, example: unknown): BodyDoc {
  const d = textOf(description);
  return { ...b, ...(d ? { description: d } : {}), ...(schema ? { schema } : {}), ...(example !== undefined ? { example } : {}) };
}

/** The request body: OpenAPI 3's requestBody, or Swagger 2.0's body parameter or formData parameters. */
function bodyOf(root: J, v2: boolean, raw: J, bodyParam: J, form: J[]): BodyDoc | undefined {
  if (!v2) {
    const b = deref(root, raw.requestBody);
    if (!isObj(b) || !isObj(b.content)) return undefined;
    const types = Object.keys(b.content);
    const ct = pickType(types);
    if (!ct) return undefined;
    const m = b.content[ct];
    const schema = isObj(m) && m.schema !== undefined ? schemaNode(root, m.schema, "request") : undefined;
    return described({ contentType: ct, contentTypes: types, required: b.required === true }, b.description, schema, mediaSample(root, m, true));
  }
  const consumes = list(raw.consumes ?? root.consumes).map(str);
  if (bodyParam) {
    const types = consumes.length ? consumes : ["application/json"];
    const example = bodyParam["x-example"] !== undefined ? bodyParam["x-example"] : sampleOf(root, bodyParam.schema, true);
    const required = bodyParam.required === true;
    return described({ contentType: pickType(types) ?? "application/json", contentTypes: types, required }, bodyParam.description, schemaNode(root, bodyParam.schema, "request"), example);
  }
  if (!form.length) return undefined;
  const multi = form.some((p) => p.type === "file") || (consumes.some((c) => /multipart/i.test(c)) && !consumes.some((c) => /urlencoded/i.test(c)));
  const schema = {
    type: "object",
    required: form.filter((p) => p.required === true).map((p) => str(p.name)),
    properties: Object.fromEntries(form.map((p) => [str(p.name), { ...paramSchema(p), ...(textOf(p.description) ? { description: p.description } : {}) }])),
  };
  const ct = multi ? "multipart/form-data" : "application/x-www-form-urlencoded";
  return described({ contentType: ct, contentTypes: [ct], required: form.some((p) => p.required === true) }, undefined, schemaNode(root, schema, "request"), undefined);
}

function responsesOf(root: J, v2: boolean, raw: J): ResponseDoc[] {
  const out: ResponseDoc[] = [];
  for (const [status, value] of Object.entries(isObj(raw.responses) ? raw.responses : {})) {
    const r = deref(root, value);
    if (!isObj(r)) continue;
    const doc: ResponseDoc = { status, description: textOf(r.description) ?? "" };
    if (v2) {
      if (r.schema !== undefined) {
        const ct = pickType(list(raw.produces ?? root.produces).map(str)) ?? "application/json";
        doc.contentType = ct;
        doc.schema = schemaNode(root, r.schema, "response");
        const example = isObj(r.examples) && r.examples[ct] !== undefined ? r.examples[ct] : sampleOf(root, r.schema);
        if (example !== undefined) doc.example = example;
      }
    } else if (isObj(r.content)) {
      const ct = pickType(Object.keys(r.content));
      if (ct) {
        const m = r.content[ct];
        doc.contentType = ct;
        if (isObj(m) && m.schema !== undefined) doc.schema = schemaNode(root, m.schema, "response");
        const example = mediaSample(root, m, false);
        if (example !== undefined) doc.example = example;
      }
    }
    out.push(doc);
  }
  return out;
}

// ---------- authentication, servers ----------

function schemeDoc(scheme: string, s: J): AuthDoc {
  const t = str(s.type), http = str(s.scheme).toLowerCase();
  const description = textOf(s.description);
  const doc = (type: string, where: string, name: string): AuthDoc => ({ scheme, type, in: where, name, ...(description ? { description } : {}) });
  if (t === "basic" || (t === "http" && http === "basic")) return doc("Basic auth", "header", "Authorization");
  if (t === "http" && http === "bearer") return doc(textOf(s.bearerFormat) ? `Bearer token (${textOf(s.bearerFormat)})` : "Bearer token", "header", "Authorization");
  if (t === "http") return doc(`HTTP ${str(s.scheme)}`, "header", "Authorization");
  if (t === "apiKey") return doc("API key", str(s.in) || "header", str(s.name));
  if (t === "oauth2") return doc("OAuth 2.0", "header", "Authorization");
  if (t === "openIdConnect") return doc("OpenID Connect", "header", "Authorization");
  if (t === "mutualTLS") return doc("Mutual TLS", "connection", "");
  return doc(t || "unknown", "header", "");
}

/** AC3: the schemes an endpoint asks for. Several requirement objects are alternatives; `{}` means none is needed. */
function authOf(root: J, defs: Record<string, J>, security: J): AuthUse[] {
  const reqs = list(security).filter(isObj);
  const choice = reqs.some((r) => !Object.keys(r).length) || reqs.length > 1;
  const out: AuthUse[] = [];
  for (const r of reqs) {
    for (const [name, scopes] of Object.entries(r)) {
      const s = deref(root, defs[name]);
      if (!isObj(s) || out.some((a) => a.scheme === name)) continue;
      const sc = list(scopes).map(String);
      out.push({ ...schemeDoc(name, s), required: !choice, ...(sc.length ? { scopes: sc } : {}) });
    }
  }
  return out;
}

/** AC2: the base URLs, a server's variables at their defaults; Swagger 2.0: one per scheme of its host. */
function serversOf(doc: J, v2: boolean): ServerDoc[] {
  if (v2) {
    if (!doc.host) return textOf(doc.basePath) ? [{ url: str(doc.basePath) }] : [];
    const schemes = list(doc.schemes).map(String);
    return (schemes.length ? schemes : ["https"]).map((s) => ({ url: `${s}://${str(doc.host)}${str(doc.basePath)}` }));
  }
  return list(doc.servers).filter(isObj).map((s) => {
    const vars = isObj(s.variables) ? s.variables : {};
    const url = str(s.url).replace(/\{([^}]+)\}/g, (m: string, k: string) => (isObj(vars[k]) && vars[k].default !== undefined ? str(vars[k].default) : m));
    const description = textOf(s.description);
    return description ? { url, description } : { url };
  });
}

// ---------- the reference ----------

interface Entry { op: Operation; item: J; raw: J }

const statusRank = (s: string): number => (/^\d{3}$/.test(s) ? Number(s) : /^\d[xX]{2}$/.test(s) ? Number(s[0]) * 100 + 99.5 : 1000);

function overviewOf(api: ApiDocument, v2: boolean, defs: Record<string, J>, entries: Entry[]): ApiOverview {
  const doc = api.doc;
  const defaults = new Set(list(doc.security).filter(isObj).flatMap((r) => Object.keys(r)));
  const auth: AuthScheme[] = Object.entries(defs).flatMap(([name, s]) => {
    const d = deref(doc, s);
    return isObj(d) ? [{ ...schemeDoc(name, d), default: defaults.has(name) }] : [];
  });
  // The error responses the endpoints declare: each status once, with how many endpoints answer it.
  const errors = new Map<string, ErrorDoc>();
  for (const { raw } of entries) {
    for (const [status, r] of Object.entries(isObj(raw.responses) ? raw.responses : {})) {
      if (!/^[45]/.test(status) && status !== "default") continue;
      const had = errors.get(status);
      if (had) had.endpoints++;
      else errors.set(status, { status, description: textOf(deref(doc, r)?.description) ?? "", endpoints: 1 });
    }
  }
  const description = textOf(doc.info?.description);
  return {
    title: api.title,
    version: api.version,
    spec: api.spec,
    ...(description ? { description } : {}),
    servers: serversOf(doc, v2),
    auth,
    errors: [...errors.values()].sort((a, b) => statusRank(a.status) - statusRank(b.status)),
    endpoints: entries.length,
  };
}

/** AC2: the sidebar's groups (x-tagGroups → tags → sub-tags, Other: US-H2.2/AC3) with their endpoint counts. */
function treeOf(entries: Entry[]): RefNode[] {
  const top: RefGroup = { kind: "group", name: "", path: "", count: 0, children: [] };
  for (const { op, raw } of entries) {
    let at = top;
    for (const name of op.folder) {
      let next = at.children.find((c): c is RefGroup => c.kind === "group" && c.name === name);
      if (!next) {
        next = { kind: "group", name, path: at.path ? `${at.path}/${name}` : name, count: 0, children: [] };
        at.children.push(next);
      }
      next.count++;
      at = next;
    }
    at.children.push({ kind: "endpoint", id: `${op.method} ${op.path}`, method: op.method, path: op.path, name: op.name, ...(raw.deprecated === true ? { deprecated: true } : {}) });
  }
  return top.children;
}

function endpointOf(root: J, v2: boolean, defs: Record<string, J>, { op, item, raw }: Entry): EndpointPage {
  // The path's parameters, then the operation's (the same name and place: the operation's wins), as convert.ts reads them.
  const ps = new Map<string, J>();
  for (const p of [...list(item.parameters), ...list(raw.parameters)]) {
    const d = deref(root, p);
    if (isObj(d) && d.name != null) ps.set(`${str(d.in)}:${str(d.name)}`, d);
  }
  const parameters: Record<ParamIn, ParamDoc[]> = { path: [], query: [], header: [], cookie: [] };
  const form: J[] = [];
  let bodyParam: J;
  for (const p of ps.values()) {
    if (p.in === "body") bodyParam = p;
    else if (p.in === "formData") form.push(p);
    else if (Object.hasOwn(parameters, str(p.in))) parameters[str(p.in) as ParamIn].push(paramDoc(root, p));
  }
  const operationId = textOf(raw.operationId), description = textOf(raw.description);
  const body = bodyOf(root, v2, raw, bodyParam, form);
  // OpenAPI 3: an operation's servers override its path's, which override the document's.
  const own = v2 ? undefined : [raw.servers, item.servers].find((s) => list(s).some(isObj));
  return {
    id: `${op.method} ${op.path}`,
    key: op.key,
    method: op.method,
    path: op.path,
    name: op.name,
    ...(operationId ? { operationId } : {}),
    ...(description ? { description } : {}),
    ...(raw.deprecated === true ? { deprecated: true } : {}),
    folder: op.folder,
    servers: serversOf(own ? { servers: own } : root, v2),
    authorizations: authOf(root, defs, raw.security ?? root.security),
    parameters,
    ...(body ? { body } : {}),
    responses: responsesOf(root, v2, raw),
    // AC4: from the request the operation becomes (convert.ts), the one its notebook starts with
    samples: codeSamples(op.request),
  };
}

/** The reference of a parsed document: its overview and tree, and each endpoint's page, built when first asked for. */
export function referenceOf(api: ApiDocument): Reference {
  const doc = api.doc;
  const v2 = openApiVersion(doc) === "2.0";
  const ops = operationsOf(doc);
  // operationsOf walks the paths in this same order: the same walk gives each operation its object in the document.
  const raws: { item: J; raw: J }[] = [];
  for (const value of Object.values(isObj(doc.paths) ? doc.paths : {})) {
    const item = deref(doc, value);
    if (!isObj(item)) continue;
    for (const m of OPS) if (isObj(item[m])) raws.push({ item, raw: item[m] });
  }
  const entries: Entry[] = ops.map((op, i) => ({ op, item: raws[i]?.item ?? {}, raw: raws[i]?.raw ?? {} }));
  const found = (v2 ? doc.securityDefinitions : doc.components?.securitySchemes) ?? {};
  const defs: Record<string, J> = isObj(found) ? found : {};
  const byId = new Map(entries.map((e) => [`${e.op.method} ${e.op.path}`, e]));
  const pages = new Map<string, EndpointPage>();
  return {
    overview: overviewOf(api, v2, defs, entries),
    tree: treeOf(entries),
    endpoint(id: string): EndpointPage | undefined {
      const e = byId.get(id);
      if (!e) return undefined;
      let page = pages.get(id);
      if (!page) {
        page = endpointOf(doc, v2, defs, e);
        pages.set(id, page);
      }
      return page;
    },
  };
}
