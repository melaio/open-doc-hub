// Code that sends a request (US-P20.2.4): curl, fetch, axios, Python requests, Go net/http and HTTPie, made from
// what the request sends — its {{variables}} written in, or each a constant read from the environment. A secret is
// never written in: it's always read from the environment.
import { lookup, stripJsonComments, type KV, type ReqData, type Scope } from "./model";
import { graphqlOperation, graphqlVariables } from "./graphql";

export type CodeLang = "curl" | "fetch" | "axios" | "python" | "go" | "httpie";
export const CODE_LANGS: { v: CodeLang; label: string }[] = [
  { v: "curl", label: "curl" },
  { v: "fetch", label: "JavaScript fetch" },
  { v: "axios", label: "JavaScript axios" },
  { v: "python", label: "Python requests" },
  { v: "go", label: "Go net/http" },
  { v: "httpie", label: "HTTPie" },
];
export const isCodeLang = (v: unknown): v is CodeLang => CODE_LANGS.some((l) => l.v === v);
export const codeLabel = (l: CodeLang) => CODE_LANGS.find((x) => x.v === l)?.label ?? l;

/** The "Copy as…" menu: one entry per language. */
export const copyAsMenu = (pick: (l: CodeLang) => void) => CODE_LANGS.map((l) => ({ label: l.label, run: () => pick(l.v) }));

/** curl's own settings (the Code panel's ⚙). timeout: seconds, 0 = the request's own. */
export interface CurlOpts { multiline: boolean; long: boolean; cont: "\\" | "^" | "`"; quote: "single" | "double"; timeout: number; follow: boolean; followMethod: boolean; trim: boolean; silent: boolean }
export const CURL_DEFAULTS: CurlOpts = { multiline: true, long: false, cont: "\\", quote: "single", timeout: 0, follow: true, followMethod: false, trim: false, silent: false };

/** What the Code panel and Copy as… use: the language, the variables' choice and curl's settings picked last. */
export interface CodePrefs { lang: CodeLang; fill: boolean; curl: CurlOpts }
const PREFS_KEY = "melaio:beepost-code";
type Store = Pick<Storage, "getItem" | "setItem">;
const store = (): Store | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };
export function codePrefs(s = store()): CodePrefs {
  try {
    const j = JSON.parse(s?.getItem(PREFS_KEY) ?? "{}");
    return { lang: isCodeLang(j?.lang) ? j.lang : "curl", fill: j?.fill !== false, curl: { ...CURL_DEFAULTS, ...(j?.curl && typeof j.curl === "object" ? j.curl : {}) } };
  } catch { return { lang: "curl", fill: true, curl: CURL_DEFAULTS }; }
}
export function keepCodePrefs(p: CodePrefs, s = store()) { try { s?.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* private mode */ } }

export interface CodeOpts {
  /** true: the variables' values are written in; false: each is a constant read from the environment, its value now the default */
  fill: boolean;
  scope: Scope;
  /** A variable that is a secret (the values in scope.secrets are too): always read from the environment, with no default. */
  secret?(name: string): boolean;
  /** curl's settings (unset: the defaults) */
  curl?: CurlOpts;
}

/** Text with variables in it: literal pieces and environment variables (by the name the code gives them; enc: in a query, encoded). */
type Part = string | { v: string; enc?: boolean; /** escape the runtime value inside a JSON string */ json?: boolean };
type T = Part[];
/** A variable the code reads from the environment: its value now is the default, unless it's a secret or has none. */
interface Var { id: string; def?: string; secret?: boolean }
interface FilePart { name: T; value?: T; file?: T; type?: string }
type Body = { mode: "none" } | { mode: "raw"; text: T } | { mode: "form"; fields: [T, T][] } | { mode: "multipart"; parts: FilePart[] } | { mode: "binary"; file: T };
interface Code {
  method: string; url: T; headers: [T, T][]; basic?: [T, T]; body: Body;
  timeoutMs?: number; noRedirects?: boolean; insecure?: boolean; stream?: "ws" | "sse"; vars: Var[];
}

const VAR = /\{\{\s*([^{}]+?)\s*\}\}/g;
const CT = { json: "application/json", text: "text/plain; charset=utf-8", xml: "application/xml" };
// Names a shell already uses: a variable called so gets another one.
const TAKEN = new Set(["PATH", "HOME", "USER", "SHELL", "PWD", "OLDPWD", "TERM", "LANG", "LOGNAME", "TMPDIR", "HOST", "HOSTNAME", "IFS", "UID", "EUID", "PPID", "RANDOM", "SECONDS", "LINENO", "OPTARG", "OPTIND", "PS1", "PS2", "PS4", "MAIL", "EDITOR", "DISPLAY"]);
/** {{baseUrl}} → BASE_URL. */
function envName(name: string): string {
  const s = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").toUpperCase() || "VAR";
  const id = /^\d/.test(s) ? "V_" + s : s;
  return TAKEN.has(id) ? id + "_VALUE" : id;
}

const merge = (t: T): T => t.reduce<T>((o, p) => {
  const last = o[o.length - 1];
  if (p === "") return o;
  if (typeof p === "string" && typeof last === "string") o[o.length - 1] = last + p; else o.push(p);
  return o;
}, []);
const cat = (...ts: T[]): T => merge(ts.flat());
const isLit = (t: T) => t.every((p) => typeof p === "string");
const text = (t: T) => t.map((p) => (typeof p === "string" ? p : `{{${p.v}}}`)).join("");
const lits = (t: T) => t.filter((p): p is string => typeof p === "string").join("");
const enc = (t: T): T => t.map((p) => (typeof p === "string" ? encodeURIComponent(p) : { ...p, enc: true }));
const one = (t: T) => (t.length === 1 && typeof t[0] !== "string" ? t[0] : undefined);
const on = <X extends KV>(l: X[]) => l.filter((x) => !x.off && x.key.trim());

/** The variables met, by name: filled in or kept. */
class Vars {
  private byName = new Map<string, Var>();
  constructor(private o: CodeOpts) {}
  list = () => [...this.byName.values()];
  private secret(name: string, v: unknown) { return !!this.o.secret?.(name) || (typeof v === "string" && v !== "" && !!this.o.scope.secrets?.includes(v)); }
  /** A text's {{variables}}: written in (filling, not a secret, with a value; its own variables too) or kept. */
  t(s: string, depth = 0): T {
    const out: T = [];
    let at = 0;
    for (const m of s.matchAll(VAR)) {
      const i = m.index ?? 0;
      out.push(s.slice(at, i));
      at = i + m[0].length;
      const name = m[1].trim(), v = lookup(name, this.o.scope), secret = this.secret(name, v);
      if (this.o.fill && v !== undefined && !secret && depth < 8) out.push(...(typeof v === "string" ? this.t(v, depth + 1) : [JSON.stringify(v)]));
      // Filling, with no value now (no environment, a step that hasn't run): left as written, not an environment variable.
      else if (this.o.fill && v === undefined && !secret) out.push(m[0]);
      else out.push({ v: this.keep(name, secret ? undefined : this.flat(v), secret) });
    }
    out.push(s.slice(at));
    return merge(out);
  }
  /** A value with its variables filled in — none when one of them is a secret or has no value. */
  private flat(v: unknown, depth = 0): string | undefined {
    if (v === undefined || depth >= 8) return undefined;
    if (typeof v !== "string") return JSON.stringify(v);
    let ok = true;
    const s = v.replace(VAR, (m: string, n: string) => {
      const x = lookup(n.trim(), this.o.scope);
      const f = this.secret(n.trim(), x) ? undefined : this.flat(x, depth + 1);
      if (f === undefined) ok = false;
      return f ?? m;
    });
    return ok ? s : undefined;
  }
  private keep(name: string, def: string | undefined, secret: boolean): string {
    const had = this.byName.get(name);
    if (had) return had.id;
    const base = envName(name), used = new Set(this.list().map((x) => x.id));
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
    this.byName.set(name, { id, ...(def !== undefined ? { def } : {}), ...(secret ? { secret } : {}) });
    return id;
  }
}

/** Quote literal pieces now, and runtime pieces in the generated language. */
const jsonText = (parts: T): T => cat(['"'], parts.map((p) => typeof p === "string" ? JSON.stringify(p).slice(1, -1) : { ...p, json: true }), ['"']);

function graphqlBody(r: ReqData, V: Vars): T {
  const query = V.t(r.body.text);
  const document = isLit(query) ? text(query) : r.body.text;
  if (!document.trim()) throw new Error("Write a GraphQL query before sending.");
  const operation = graphqlOperation(document, r.body.operationName);
  const template = stripJsonComments(r.body.variables ?? "{}").trim() || "{}";
  // A whole-object template is checked once its value is known. Other templates
  // must already be objects, with unresolved typed values standing in for JSON values.
  if (!/^\{\{[^{}]+\}\}$/.test(template)) graphqlVariables(template, (s) => s, true);
  const variables: T = [];
  let at = 0;
  for (const match of template.matchAll(/"(?:\\[\s\S]|[^"\\])*"|\{\{[^{}]+\}\}/g)) {
    const token = match[0], index = match.index ?? 0;
    variables.push(template.slice(at, index));
    variables.push(...(token.startsWith('"') ? jsonText(V.t(JSON.parse(token))) : V.t(token)));
    at = index + token.length;
  }
  variables.push(template.slice(at));
  if (isLit(variables)) graphqlVariables(text(variables), (s) => s);
  return cat(['{"query":'], jsonText(query), [',"variables":'], variables,
    operation ? [',"operationName":' + JSON.stringify(operation)] : [], ["}"]);
}

/** The request as it's sent (as toSend makes it: params on the URL, auth and Content-Type headers), its texts with variables. */
function build(r: ReqData, o: CodeOpts): Code {
  if (r.proto === "grpc") throw new Error("gRPC requests cannot be exported as code.");
  const V = new Vars(o), t = (s: string) => V.t(s);
  let url = t(r.url.trim());
  const qs = on(r.params).map((p) => cat(enc(t(p.key.trim())), ["="], enc(t(p.value))));
  if (qs.length) {
    const u = text(url);
    url = cat(url, [!u.includes("?") ? "?" : /[?&]$/.test(u) ? "" : "&"], ...qs.flatMap((q, i) => (i ? [["&"], q] : [q])));
  }
  const headers = on(r.headers).map((h): [T, T] => [t(h.key.trim()), t(h.value)]);
  const has = (n: string) => headers.some(([k]) => text(k).toLowerCase() === n);
  const a = r.auth;
  let basic: [T, T] | undefined;
  if (a.type === "bearer" && a.token && !has("authorization")) headers.push([["Authorization"], cat(["Bearer "], t(a.token))]);
  if (a.type === "basic" && !has("authorization")) basic = [t(a.user ?? ""), t(a.pass ?? "")];
  if (a.type === "header" && a.header?.trim()) headers.push([t(a.header.trim()), t(a.value ?? "")]);
  const type = (ct: string) => { if (!has("content-type")) headers.push([["Content-Type"], [ct]]); };
  const m = r.proto === "ws" ? "none" : r.body.mode; // a WebSocket sends its messages, not a body
  let body: Body = { mode: "none" };
  if (m === "form") {
    body = { mode: "form", fields: on(r.body.form).map((p): [T, T] => [t(p.key.trim()), t(p.value)]) };
    type("application/x-www-form-urlencoded");
  } else if (m === "multipart") {
    body = { mode: "multipart", parts: on(r.body.parts ?? []).map((p) => ({ name: t(p.key.trim()), ...(p.file ? { file: t(p.value.trim()) } : { value: t(p.value) }), ...(p.type?.trim() ? { type: p.type.trim() } : {}) })) };
  } else if (m === "binary") {
    if (r.body.file?.trim()) body = { mode: "binary", file: t(r.body.file.trim()) };
  } else if (m === "graphql") {
    body = { mode: "raw", text: graphqlBody(r, V) };
    type("application/json");
  } else if (m !== "none") {
    const text = t(m === "json" ? stripJsonComments(r.body.text) : r.body.text);
    if (text.length) body = { mode: "raw", text };
    type(CT[m]);
  }
  return {
    method: r.method || "GET", url, headers, basic, body, timeoutMs: r.timeoutMs, noRedirects: r.noRedirects, insecure: r.insecure,
    stream: r.proto === "ws" || r.proto === "sse" ? r.proto : undefined, vars: V.list(),
  };
}

/** The request as code in that language. */
export function toCode(r: ReqData, lang: CodeLang, o: CodeOpts): string {
  return GEN[lang](build(r, o), o);
}

const sections = (...s: string[][]) => s.filter((x) => x.length).map((x) => x.join("\n")).join("\n\n") + "\n";
const notes = (c: Code, mark: string, more: string[] = []) => [
  ...(c.stream === "ws" ? [`${mark} A WebSocket: this only opens it — sending its messages needs a WebSocket client (websocat, wscat).`] : []),
  ...(c.stream === "sse" ? [`${mark} Server-Sent Events: the response is a stream of events.`] : []),
  ...more,
];
const why = (x: Var) => `${x.secret ? "a secret: " : ""}set ${x.id} in the environment`;

// ---------- shell: curl, HTTPie ----------

const sq = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'");
/** Double-quoted (curl's Quote setting, for cmd.exe); bare when safe. */
const dq = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : '"' + s.replace(/[\\"$`]/g, "\\$&") + '"');
const sh = (t: T, double = false) => (isLit(t) ? (double ? dq : sq)(text(t)) : '"' + t.map((p) => (typeof p === "string" ? p.replace(/[\\"$`]/g, "\\$&") : p.json ? '$(graphql_json "${' + p.v + '}")' : "${" + p.v + "}")).join("") + '"');
const hasJSON = (c: Code) => c.body.mode === "raw" && c.body.text.some((p) => typeof p !== "string" && p.json);
const shJSON = (c: Code) => hasJSON(c) ? [
  "# Requires python3 to encode GraphQL JSON strings.",
  "graphql_json() {",
  "  python3 -c 'import json, sys; sys.stdout.write(json.dumps(sys.argv[1], ensure_ascii=False)[1:-1])' \"$1\"",
  "}",
] : [];
const shVars = (c: Code) => c.vars.map((x) => (x.def !== undefined ? `[ -n "\${${x.id}:-}" ] || ${x.id}=${sq(x.def)}` : `: "\${${x.id}:?${why(x)}}"`));

/** White space at the start and end taken out (curl's Trim setting). */
function trimEnds(t: T): T {
  const x = [...t], l = x.length - 1;
  if (typeof x[0] === "string") x[0] = x[0].trimStart();
  if (typeof x[l] === "string") x[l] = (x[l] as string).trimEnd();
  return merge(x);
}

function curl(c: Code, o?: CodeOpts): string {
  const p = { ...CURL_DEFAULTS, ...o?.curl };
  const f = (short: string, long: string) => (p.long ? long : short);
  const q = (t: T) => sh(t, p.quote === "double");
  const trim = (t: T) => (p.trim ? trimEnds(t) : t);
  const b = c.body;
  const L = [["curl", ...(c.method !== "GET" || b.mode !== "none" ? [f("-X", "--request"), c.method] : []), q(c.url)].join(" ")];
  for (const [k, v] of c.headers) L.push(f("-H", "--header") + " " + q(cat(k, [": "], v)));
  if (c.basic) L.push(f("-u", "--user") + " " + q(cat(c.basic[0], [":"], c.basic[1])));
  if (b.mode === "raw") L.push("--data-raw " + q(trim(b.text)));
  if (b.mode === "form") for (const [k, v] of b.fields) L.push("--data-urlencode " + q(cat(k, ["="], trim(v))));
  if (b.mode === "multipart") for (const x of b.parts) L.push(x.file ? f("-F", "--form") + " " + q(cat(x.name, ["=@"], x.file, x.type ? [";type=" + x.type] : [])) : "--form-string " + q(cat(x.name, ["="], trim(x.value ?? []))));
  if (b.mode === "binary") L.push("--data-binary " + q(cat(["@"], b.file)));
  if (c.stream === "sse") L.push(f("-N", "--no-buffer"));
  const secs = p.timeout > 0 ? p.timeout : (c.timeoutMs ?? 0) / 1000;
  if (secs) L.push(`--max-time ${secs}`);
  if (c.insecure) L.push(f("-k", "--insecure"));
  if (p.follow && !c.noRedirects) L.push(f("-L", "--location"), ...(p.followMethod ? ["--post301 --post302 --post303"] : []));
  if (p.silent) L.push(f("-s", "--silent"));
  return sections(notes(c, "#"), shVars(c), shJSON(c), [L.join(p.multiline ? ` ${p.cont}\n  ` : " ")]);
}

function httpie(c: Code): string {
  const b = c.body, L = ["http"];
  if (b.mode === "form") L.push("--form");
  if (b.mode === "multipart") L.push("--multipart");
  if (b.mode === "raw") L.push("--raw " + sh(b.text));
  if (c.basic) L.push("--auth " + sh(cat(c.basic[0], [":"], c.basic[1])));
  if (!c.noRedirects) L.push("--follow");
  if (c.insecure) L.push("--verify=no");
  if (c.timeoutMs) L.push(`--timeout=${c.timeoutMs / 1000}`);
  if (c.stream === "sse") L.push("--stream");
  L.push(c.method + " " + sh(c.url));
  // Name;  sends an empty header (Name: would leave it out).
  for (const [k, v] of c.headers) L.push(sh(v.length ? cat(k, [":"], v) : cat(k, [";"])));
  if (b.mode === "form") for (const [k, v] of b.fields) L.push(sh(cat(k, ["="], v)));
  if (b.mode === "multipart") for (const p of b.parts) L.push(sh(p.file ? cat(p.name, ["@"], p.file, p.type ? [";type=" + p.type] : []) : cat(p.name, ["="], p.value ?? [])));
  if (b.mode === "binary") L.push("< " + sh(b.file));
  return sections(notes(c, "#"), shVars(c), shJSON(c), [L.join(" \\\n  ")]);
}

// ---------- JavaScript: fetch, axios (Node 18+, an ES module) ----------

const jsVar = (p: { v: string; enc?: boolean; json?: boolean }) => (p.json ? `JSON.stringify(String(${p.v})).slice(1, -1)` : p.enc ? `encodeURIComponent(${p.v})` : p.v);
function js(t: T): string {
  const v = one(t);
  if (v) return jsVar(v);
  if (isLit(t) && !/[\n\r]/.test(text(t))) return JSON.stringify(text(t));
  return "`" + t.map((p) => (typeof p === "string" ? p.replace(/[\\`]/g, "\\$&").replace(/\$\{/g, "\\${").replace(/\r/g, "\\r") : "${" + jsVar(p) + "}")).join("") + "`";
}
const jsKey = (t: T) => (isLit(t) ? (/^[A-Za-z_$][\w$]*$/.test(text(t)) ? text(t) : JSON.stringify(text(t))) : `[${js(t)}]`);
const jsVars = (c: Code) => c.vars.map((x) => (x.def !== undefined ? `const ${x.id} = process.env.${x.id} ?? ${js([x.def])};` : `const ${x.id} = process.env.${x.id}; // ${why(x)}`));
/** Headers as an object — as pairs when a name comes twice. */
function jsHeaders(hs: { k: T; v: string }[]): string {
  const names = hs.map((h) => text(h.k).toLowerCase());
  if (names.some((n, i) => names.indexOf(n) !== i)) return `[\n${hs.map((h) => `    [${js(h.k)}, ${h.v}],`).join("\n")}\n  ]`;
  return `{\n${hs.map((h) => `    ${jsKey(h.k)}: ${h.v},`).join("\n")}\n  }`;
}
const jsPairs = (l: [T, T][]) => `new URLSearchParams([\n${l.map(([k, v]) => `    [${js(k)}, ${js(v)}],`).join("\n")}\n  ])`;
/** What's sent: an option's value (form: a FormData made before). */
function jsBody(b: Body, imp: Set<string>, pre: string[]): string | undefined {
  if (b.mode === "raw") return js(b.text);
  if (b.mode === "form") return jsPairs(b.fields);
  if (b.mode === "binary") { imp.add('import { readFile } from "node:fs/promises";'); return `await readFile(${js(b.file)})`; }
  if (b.mode !== "multipart") return undefined;
  pre.push("const form = new FormData();");
  for (const p of b.parts) {
    if (!p.file) { pre.push(`form.append(${js(p.name)}, ${js(p.value ?? [])});`); continue; }
    imp.add('import { readFile } from "node:fs/promises";').add('import { basename } from "node:path";');
    const f = js(p.file);
    pre.push(`form.append(${js(p.name)}, new Blob([await readFile(${f})]${p.type ? `, { type: ${JSON.stringify(p.type)} }` : ""}), basename(${f}));`);
  }
  return "form";
}
const jsCall = (call: string, opts: string[]) => `${call}${opts.map((o) => `  ${o},`).join("\n")}\n});`;

function fetchJs(c: Code): string {
  const imp = new Set<string>(), pre: string[] = [], opts = [`method: ${JSON.stringify(c.method)}`];
  const hs = c.headers.map(([k, v]) => ({ k, v: js(v) }));
  if (c.basic) hs.push({ k: ["Authorization"], v: `"Basic " + Buffer.from(${js(cat(c.basic[0], [":"], c.basic[1]))}).toString("base64")` });
  if (hs.length) opts.push("headers: " + jsHeaders(hs));
  const body = jsBody(c.body, imp, pre);
  if (body) opts.push("body: " + body);
  if (c.noRedirects) opts.push('redirect: "manual"');
  if (c.timeoutMs) opts.push(`signal: AbortSignal.timeout(${c.timeoutMs})`);
  const more = c.insecure ? ["// Accepts any TLS certificate: run it with NODE_TLS_REJECT_UNAUTHORIZED=0."] : [];
  return sections(notes(c, "//", more), [...imp], jsVars(c), pre, [jsCall(`const res = await fetch(${js(c.url)}, {\n`, opts), "console.log(res.status, await res.text());"]);
}

function axiosJs(c: Code): string {
  const imp = new Set(['import axios from "axios";']), pre: string[] = [];
  const opts = [`method: ${JSON.stringify(c.method)}`, `url: ${js(c.url)}`];
  if (c.headers.length) opts.push("headers: " + jsHeaders(c.headers.map(([k, v]) => ({ k, v: js(v) }))));
  const body = jsBody(c.body, imp, pre);
  if (body) opts.push("data: " + body);
  if (c.basic) opts.push(`auth: { username: ${js(c.basic[0])}, password: ${js(c.basic[1])} }`);
  if (c.timeoutMs) opts.push(`timeout: ${c.timeoutMs}`);
  if (c.noRedirects) opts.push("maxRedirects: 0");
  if (c.insecure) { imp.add('import https from "node:https";'); opts.push("httpsAgent: new https.Agent({ rejectUnauthorized: false })"); }
  if (c.stream === "sse") opts.push('responseType: "stream"');
  opts.push("validateStatus: () => true");
  return sections(notes(c, "//"), [...imp], jsVars(c), pre, [jsCall("const res = await axios({\n", opts), "console.log(res.status, res.data);"]);
}

// ---------- Python requests ----------

const pyVar = (p: { v: string; enc?: boolean; json?: boolean }) => p.json ? `json.dumps(${p.v}, ensure_ascii=False)[1:-1]` : p.enc ? `quote(${p.v}, safe='')` : p.v;
function py(t: T): string {
  const v = one(t);
  if (v) return pyVar(v);
  const f = !isLit(t), l = lits(t), end = t[t.length - 1];
  // Several lines read as they are ("""…"""), unless that can't hold them.
  const triple = l.includes("\n") && !/\\|"""|\r/.test(l) && !(typeof end === "string" && end.endsWith('"'));
  const esc = (s: string) => (triple ? s : JSON.stringify(s).slice(1, -1));
  const q = triple ? '"""' : '"';
  return (f ? "f" : "") + q + t.map((p) => (typeof p === "string" ? (f ? esc(p).replace(/[{}]/g, "$&$&") : esc(p)) : `{${pyVar(p)}}`)).join("") + q;
}
const pyVars = (c: Code) => c.vars.map((x) => (x.def !== undefined ? `${x.id} = os.environ.get(${JSON.stringify(x.id)}, ${py([x.def])})` : `${x.id} = os.environ[${JSON.stringify(x.id)}]  # ${why(x)}`));
/** A dict — a list of pairs when a key comes twice. */
function pyDict(l: [T, string][]): string {
  const names = l.map(([k]) => text(k).toLowerCase());
  if (names.some((n, i) => names.indexOf(n) !== i)) return `[\n${l.map(([k, v]) => `        (${py(k)}, ${v}),`).join("\n")}\n    ]`;
  return `{\n${l.map(([k, v]) => `        ${py(k)}: ${v},`).join("\n")}\n    }`;
}

function python(c: Code): string {
  const b = c.body;
  let os = c.vars.length > 0;
  const quote = c.url.some((p) => typeof p !== "string" && p.enc);
  const args = [JSON.stringify(c.method), py(c.url)];
  if (c.headers.length) args.push("headers=" + pyDict(c.headers.map(([k, v]) => [k, py(v)])));
  if (b.mode === "raw") args.push(`data=${py(b.text)}.encode()`);
  if (b.mode === "form") args.push("data=" + pyDict(b.fields.map(([k, v]) => [k, py(v)])));
  if (b.mode === "binary") args.push(`data=open(${py(b.file)}, "rb")`);
  if (b.mode === "multipart") {
    const part = (p: FilePart) => {
      if (!p.file) return `(None, ${py(p.value ?? [])})`;
      const f = py(p.file);
      if (!p.type) return `open(${f}, "rb")`;
      os = true;
      return `(os.path.basename(${f}), open(${f}, "rb"), ${JSON.stringify(p.type)})`;
    };
    args.push(`files=[\n${b.parts.map((p) => `        (${py(p.name)}, ${part(p)}),`).join("\n")}\n    ]`);
  }
  if (c.basic) args.push(`auth=(${py(c.basic[0])}, ${py(c.basic[1])})`);
  if (c.timeoutMs) args.push(`timeout=${c.timeoutMs / 1000}`);
  if (c.noRedirects) args.push("allow_redirects=False");
  if (c.insecure) args.push("verify=False");
  if (c.stream === "sse") args.push("stream=True");
  const imp = [...(os ? ["import os"] : []), ...(hasJSON(c) ? ["import json"] : []), ...(quote ? ["from urllib.parse import quote"] : []), "", "import requests"];
  return sections(notes(c, "#"), imp[0] ? imp : imp.slice(1), pyVars(c), [`resp = requests.request(\n${args.map((a) => `    ${a},`).join("\n")}\n)`, "print(resp.status_code)", "print(resp.text)"]);
}

// ---------- Go net/http ----------

const goStr = (s: string) => (s.includes("\n") && !/[`\r]/.test(s) ? "`" + s + "`" : JSON.stringify(s));
/** Go text: gofmt writes a + b, and a+b in a list of several arguments (tight). */
const go = (t: T, tight = false) => (t.length ? t.map((p) => (typeof p === "string" ? goStr(p) : p.json ? `graphqlJSON(${p.v})` : p.enc ? `url.QueryEscape(${p.v})` : p.v)).join(tight ? "+" : " + ") : '""');
const PANIC = ["if err != nil {", "\tpanic(err)", "}"];
const goCheck = (call: string) => [`if ${call}; err != nil {`, "\tpanic(err)", "}"];

function golang(c: Code): string {
  const imp = new Set(["fmt", "io", "net/http"]), b = c.body, L: string[] = [];
  if (c.url.some((p) => typeof p !== "string" && p.enc)) imp.add("net/url");
  for (const x of c.vars) {
    imp.add("os");
    if (x.def === undefined) L.push(`// ${x.id}${x.secret ? " is a secret" : ""}: set it in the environment`, `${x.id} := os.Getenv(${JSON.stringify(x.id)})`);
    else L.push(`${x.id} := os.Getenv(${JSON.stringify(x.id)})`, `if ${x.id} == "" {`, `\t${x.id} = ${goStr(x.def)}`, "}");
  }
  if (L.length) L.push("");
  if (hasJSON(c)) {
    imp.add("encoding/json");
    L.push("graphqlJSON := func(value string) string {", "\tencoded, err := json.Marshal(value)", "\tif err != nil {", "\t\tpanic(err)", "\t}", "\treturn string(encoded[1 : len(encoded)-1])", "}", "");
  }
  let body = "nil";
  if (b.mode === "raw") { imp.add("strings"); L.push(`body := strings.NewReader(${go(b.text)})`); body = "body"; }
  if (b.mode === "form") {
    imp.add("net/url").add("strings");
    L.push("form := url.Values{}", ...b.fields.map(([k, v]) => `form.Add(${go(k, true)}, ${go(v, true)})`), "body := strings.NewReader(form.Encode())");
    body = "body";
  }
  if (b.mode === "binary") { imp.add("os"); L.push(`body, err := os.Open(${go(b.file)})`, ...PANIC, "defer body.Close()"); body = "body"; }
  if (b.mode === "multipart") {
    imp.add("bytes").add("mime/multipart");
    L.push("body := &bytes.Buffer{}", "mw := multipart.NewWriter(body)");
    let n = 0;
    for (const p of b.parts) {
      if (!p.file) { L.push(...goCheck(`err := mw.WriteField(${go(p.name, true)}, ${go(p.value ?? [], true)})`)); continue; }
      n++;
      imp.add("os").add("path/filepath");
      const f = go(p.file, true);
      L.push(`f${n}, err := os.Open(${go(p.file)})`, ...PANIC, `defer f${n}.Close()`);
      if (p.type) {
        imp.add("net/textproto");
        L.push(`h${n} := make(textproto.MIMEHeader)`, `h${n}.Set("Content-Disposition", fmt.Sprintf("form-data; name=%q; filename=%q", ${go(p.name, true)}, filepath.Base(${f})))`,
          `h${n}.Set("Content-Type", ${JSON.stringify(p.type)})`, `p${n}, err := mw.CreatePart(h${n})`);
      } else L.push(`p${n}, err := mw.CreateFormFile(${go(p.name, true)}, filepath.Base(${f}))`);
      L.push(...PANIC, ...goCheck(`_, err := io.Copy(p${n}, f${n})`));
    }
    L.push(...goCheck("err := mw.Close()"));
    body = "body";
  }
  if (body !== "nil") L.push("");
  L.push(`req, err := http.NewRequest(${JSON.stringify(c.method)}, ${go(c.url, true)}, ${body})`, ...PANIC);
  for (const [k, v] of c.headers) L.push(`req.Header.Add(${go(k, true)}, ${go(v, true)})`);
  if (b.mode === "multipart") L.push('req.Header.Set("Content-Type", mw.FormDataContentType())');
  if (c.basic) L.push(`req.SetBasicAuth(${go(c.basic[0], true)}, ${go(c.basic[1], true)})`);
  L.push("");
  const cl: [string, string][] = [];
  if (c.timeoutMs) { imp.add("time"); cl.push(["Timeout", `${c.timeoutMs} * time.Millisecond`]); }
  if (c.noRedirects) cl.push(["CheckRedirect", "func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }"]);
  if (c.insecure) { imp.add("crypto/tls"); cl.push(["Transport", "&http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}"]); }
  const w = Math.max(0, ...cl.map(([k]) => k.length)) + 1; // gofmt lines the values up
  L.push(cl.length ? ["client := &http.Client{", ...cl.map(([k, v]) => `\t${(k + ":").padEnd(w)} ${v},`), "}"].join("\n") : "client := &http.Client{}");
  L.push("resp, err := client.Do(req)", ...PANIC, "defer resp.Body.Close()", "out, err := io.ReadAll(resp.Body)", ...PANIC, "fmt.Println(resp.Status)", "fmt.Println(string(out))");
  const main = L.join("\n").split("\n").map((l) => (l ? "\t" + l : ""));
  return sections(notes(c, "//"), ["package main", "", "import (", ...[...imp].sort().map((i) => `\t"${i}"`), ")"], ["func main() {", ...main, "}"]);
}

const GEN: Record<CodeLang, (c: Code, o: CodeOpts) => string> = { curl, fetch: fetchJs, axios: axiosJs, python, go: golang, httpie };
