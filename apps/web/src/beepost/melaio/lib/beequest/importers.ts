// Getting requests into Beequest and out again: a curl command (Chrome's and
// Firefox's "Copy as cURL" included), a Postman collection (v2.0 / v2.1) or
// environment in; a curl command out.
import type { BeeSendReq } from "../types";
import { MAX_EXAMPLE_BYTES, MAX_EXAMPLES, nameFor, newReq, prettyJSON, type BodyMode, type InheritCfg, type KV, type ReqData, type ResExample } from "./model";

/** A folder, request or environment to create, with what's in it. */
export interface ImportNode { kind: "collection" | "folder" | "request" | "env"; name: string; data?: unknown; children?: ImportNode[] }

/** Splits a command line like sh would: quotes, backslash escapes, line continuations, $'…'. */
export function shellWords(s: string): string[] {
  const out: string[] = [];
  let cur = "", word = false, q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q === "'") { if (c === "'") q = ""; else cur += c; continue; }
    if (q === '"') {
      if (c === '"') q = "";
      else if (c === "\\" && i + 1 < s.length && '"\\$`\n'.includes(s[i + 1])) { if (s[i + 1] !== "\n") cur += s[i + 1]; i++; }
      else cur += c;
      continue;
    }
    if (c === "\\") {
      if (s[i + 1] === "\n") { i++; continue; }
      if (s[i + 1] === "\r" && s[i + 2] === "\n") { i += 2; continue; }
      if (i + 1 < s.length) { cur += s[++i]; word = true; }
      continue;
    }
    if (c === "$" && s[i + 1] === "'") {
      let j = i + 2;
      for (; j < s.length && s[j] !== "'"; j++) {
        if (s[j] === "\\" && j + 1 < s.length) { const n = s[++j]; cur += n === "n" ? "\n" : n === "t" ? "\t" : n === "r" ? "\r" : n; }
        else cur += s[j];
      }
      i = j; word = true; continue;
    }
    if (c === "'" || c === '"') { q = c; word = true; continue; }
    if (/\s/.test(c)) { if (word) { out.push(cur); cur = ""; word = false; } continue; }
    cur += c; word = true;
  }
  if (word) out.push(cur);
  return out;
}

// Flags that take a value (the ones we use and the ones we skip with theirs).
const TAKES = new Set(["-X", "--request", "-H", "--header", "-d", "--data", "--data-raw", "--data-binary", "--data-ascii", "--data-urlencode", "--json", "-u", "--user", "-A", "--user-agent", "-b", "--cookie", "-e", "--referer", "--url", "-F", "--form", "-m", "--max-time", "--connect-timeout", "-o", "--output", "-x", "--proxy", "-w", "--write-out", "--retry", "-c", "--cookie-jar", "--cacert", "--cert", "--key", "-T", "--upload-file", "--resolve", "--interface"]);
const dec = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };
/** a=1&b=2 as rows, decoded. */
const pairs = (s: string): KV[] => s.split("&").filter(Boolean).map((p) => { const k = p.indexOf("="); return k < 0 ? { key: dec(p), value: "" } : { key: dec(p.slice(0, k)), value: dec(p.slice(k + 1)) }; });

/** A request from a curl command. */
export function parseCurl(text: string): { name: string; data: ReqData } {
  const w = shellWords(text.trim());
  if (!w.length || !/^curl(\.exe)?$/i.test(w[0].split(/[\\/]/).pop() ?? "")) throw new Error("that isn't a curl command — it should start with curl");
  const r = newReq();
  const data: string[] = [];
  let method = "", url = "", get = false, json = false;
  for (let i = 1; i < w.length; i++) {
    let a = w[i];
    let v: string | undefined;
    if (a.startsWith("--") && a.includes("=")) { v = a.slice(a.indexOf("=") + 1); a = a.slice(0, a.indexOf("=")); }
    else if (/^-[A-Za-z]./.test(a) && TAKES.has(a.slice(0, 2))) { v = a.slice(2); a = a.slice(0, 2); }
    const val = () => v ?? w[++i] ?? "";
    switch (a) {
      case "-X": case "--request": method = val().toUpperCase(); break;
      case "-H": case "--header": { const h = val(); const k = h.indexOf(":"); if (k > 0) r.headers.push({ key: h.slice(0, k).trim(), value: h.slice(k + 1).trim() }); break; }
      case "-d": case "--data": case "--data-raw": case "--data-binary": case "--data-ascii": data.push(val()); break;
      case "--data-urlencode": { const x = val(); const k = x.indexOf("="); data.push(k > 0 ? x.slice(0, k) + "=" + encodeURIComponent(x.slice(k + 1)) : encodeURIComponent(x)); break; }
      case "--json": json = true; data.push(val()); break;
      case "-u": case "--user": { const x = val(); const k = x.indexOf(":"); r.auth = { type: "basic", user: k >= 0 ? x.slice(0, k) : x, pass: k >= 0 ? x.slice(k + 1) : "" }; break; }
      case "-A": case "--user-agent": r.headers.push({ key: "User-Agent", value: val() }); break;
      case "-b": case "--cookie": r.headers.push({ key: "Cookie", value: val() }); break;
      case "-e": case "--referer": r.headers.push({ key: "Referer", value: val() }); break;
      case "-k": case "--insecure": r.insecure = true; break;
      case "-G": case "--get": get = true; break;
      case "-I": case "--head": method = "HEAD"; break;
      case "-m": case "--max-time": r.timeoutMs = Math.round(parseFloat(val()) * 1000) || undefined; break;
      case "--url": url = val(); break;
      case "-F": case "--form": throw new Error("multipart forms (-F) aren't supported yet — send the fields with -d or as a JSON body");
      default:
        if (TAKES.has(a)) val(); // a flag we skip, with its value
        else if (/^-[A-Za-z]+$/.test(a)) { if (a.includes("k")) r.insecure = true; if (a.includes("G")) get = true; if (a.includes("I")) method = "HEAD"; } // -sSLk…
        else if (!a.startsWith("-") && !url) url = a;
    }
  }
  if (!url) throw new Error("the curl command has no URL");
  let body = data.join("&");
  if (get && body) { url += (url.includes("?") ? "&" : "?") + body; body = ""; }
  // The query goes to the Params tab (not with a #fragment: the params would be sent after it).
  const qi = url.indexOf("?");
  if (qi >= 0 && !url.includes("#")) { r.params = pairs(url.slice(qi + 1)); url = url.slice(0, qi); }
  r.url = url;
  r.method = method || (body ? "POST" : "GET");
  if (body) {
    const ct = r.headers.find((h) => h.key.toLowerCase() === "content-type")?.value.toLowerCase() ?? "";
    const pj = prettyJSON(body);
    if (json || ct.includes("json") || (!ct && pj)) r.body = { mode: "json", text: pj || body, form: [] };
    else if (ct.includes("x-www-form-urlencoded") || (!ct && /^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(body))) {
      r.body = { mode: "form", text: "", form: pairs(body) };
    } else r.body = { mode: ct.includes("xml") ? "xml" : "text", text: body, form: [] };
    if (json && !r.headers.some((h) => h.key.toLowerCase() === "accept")) r.headers.push({ key: "Accept", value: "application/json" });
  }
  // A bearer token becomes the request's auth (so {{token}} can replace it later).
  const ai = r.headers.findIndex((h) => h.key.toLowerCase() === "authorization" && /^bearer\s+/i.test(h.value));
  if (ai >= 0 && r.auth.type === "none") { r.auth = { type: "bearer", token: r.headers[ai].value.replace(/^bearer\s+/i, "") }; r.headers.splice(ai, 1); }
  return { name: nameFor(r.method, url), data: r };
}

const sq = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'");

/** A curl command that sends the same request. */
export function toCurl(q: BeeSendReq): string {
  if (q.grpc) throw new Error("gRPC requests cannot be exported as curl.");
  const lines = [["curl", ...(q.method && q.method !== "GET" ? ["-X", q.method] : []), sq(q.url)].join(" ")];
  for (const h of q.headers ?? []) lines.push(`-H ${sq(`${h.name}: ${h.value}`)}`);
  if (q.body !== undefined && q.body !== "" && !q.bodyBase64) lines.push(`--data-raw ${sq(q.body)}`);
  for (const p of q.parts ?? []) lines.push(p.file ? `-F ${sq(`${p.name}=@${p.file}${p.type ? ";type=" + p.type : ""}`)}` : `--form-string ${sq(`${p.name}=${p.value ?? ""}`)}`);
  if (q.bodyFile) lines.push(`--data-binary ${sq("@" + q.bodyFile)}`);
  if (q.stream?.kind === "sse") lines.push("-N");
  if (q.insecure) lines.push("-k");
  if (!q.noRedirects) lines.push("-L");
  const cmd = lines.join(" \\\n  ");
  return q.stream?.kind === "ws" ? "# a WebSocket — curl can't send its messages (websocat or wscat can)\n" + cmd : cmd;
}

// ---------- Postman ----------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;
const str = (v: unknown) => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));
const kvs = (l: J): KV[] => (Array.isArray(l) ? l : []).filter((x: J) => x && x.key != null && x.type !== "file")
  .map((x: J) => ({ key: String(x.key), value: str(x.value), ...(x.disabled || x.enabled === false ? { off: true } : {}) }));
/** Postman's pm.* calls that bee.* has an equal for, as bee.* (the pm shim in script.worker.ts still runs the rest). */
const PM_TO_BEE: [RegExp, string][] = [
  [/(?<![\w$.])pm\.response\.to\.have\.status\(([^()]*)\)/g, "bee.expect(bee.response.status).toBe($1)"],
  [/(?<![\w$.])pm\.environment\.(get|set)\b/g, "bee.env.$1"],
  [/(?<![\w$.])pm\.(?:collectionVariables|globals)\.(get|set|unset)\b/g, "bee.vars.$1"],
  [/(?<![\w$.])pm\.variables\.(set|unset)\b/g, "bee.vars.$1"],
  [/(?<![\w$.])pm\.test\(/g, "bee.test("],
  [/(?<![\w$.])pm\.response\.(json|text)\(/g, "bee.response.$1("],
  [/(?<![\w$.])pm\.response\.code\b/g, "bee.response.status"],
  [/(?<![\w$.])pm\.response\.responseTime\b/g, "bee.response.timeMs"],
  [/(?<![\w$.])pm\.response\.headers\.get\(/g, "bee.response.header("],
];
export const pmToBee = (code: string) => PM_TO_BEE.reduce((s, [re, to]) => s.replace(re, to), code);
const script = (events: J, listen: string) => {
  const e = (Array.isArray(events) ? events : []).find((x: J) => x?.listen === listen);
  const ex = e?.script?.exec;
  return pmToBee(Array.isArray(ex) ? ex.join("\n") : str(ex));
};

// Postman's OAuth2 grants as ours (PKCE is how ours does the authorization code).
const PM_GRANTS: Record<string, string> = { authorization_code: "authorization_code", authorization_code_with_pkce: "authorization_code", client_credentials: "client_credentials", password_credentials: "password", implicit: "implicit" };
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost):\d+(\/|$)/;
/** Only the fields that have a value. */
const given = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined && x !== "")) as T;

function authOf(a: J): ReqData["auth"] {
  if (!a || a.type === "noauth") return { type: "none" };
  if (a.type === "inherit") return { type: "inherit" };
  // v2.1 keeps [{key, value}], v2.0 an object.
  const v = (k: string): string => { const p = a[a.type]; return str(Array.isArray(p) ? p.find((x: J) => x?.key === k)?.value : p?.[k]); };
  switch (a.type) {
    case "bearer": return { type: "bearer", token: v("token") };
    case "basic": return { type: "basic", user: v("username"), pass: v("password") };
    case "apikey": return given({ type: "header", header: v("key"), value: v("value"), in: v("in") === "query" ? "query" : undefined });
    case "digest": return { type: "digest", user: v("username"), pass: v("password") };
    case "awsv4": return given({ type: "awsv4", accessKey: v("accessKey"), secretKey: v("secretKey"), sessionToken: v("sessionToken"), region: v("region"), service: v("service") });
    case "oauth2": {
      // Postman's own callback (oauth.pstmn.io) can't come back to Melaio: only a loopback one is kept.
      const cb = v("redirect_uri");
      return given({
        type: "oauth2", grant: PM_GRANTS[v("grant_type")] ?? "authorization_code", authUrl: v("authUrl"), tokenUrl: v("accessTokenUrl"),
        redirectUrl: LOOPBACK.test(cb) ? cb : undefined, clientId: v("clientId"), clientSecret: v("clientSecret"), scopes: v("scope"),
        user: v("username"), pass: v("password"), clientAuth: v("client_authentication") === "body" ? "body" : undefined,
      } as ReqData["auth"]);
    }
  }
  return { type: "none" };
}

/** What a Postman collection or folder sets for what's in it (US-P20.3.1/AC6): its auth and scripts, kept there as
 *  its Settings (data.inherit) rather than copied into every request. */
function pmInherit(it: J): { inherit: InheritCfg } | undefined {
  const inherit: InheritCfg = {};
  if (it.auth) inherit.auth = authOf(it.auth);
  const pre = script(it.event, "prerequest"), post = script(it.event, "test");
  if (pre.trim()) inherit.pre = pre;
  if (post.trim()) inherit.post = post;
  return Object.keys(inherit).length ? { inherit } : undefined;
}

/** A Postman item's saved responses (its examples) as ours: the first 10, those up to 1 MB. */
function pmExamples(list: J): ResExample[] {
  return (Array.isArray(list) ? list : []).filter((x: J) => x && typeof x === "object" && new TextEncoder().encode(str(x.body)).length <= MAX_EXAMPLE_BYTES).slice(0, MAX_EXAMPLES).map((x: J) => ({
    id: crypto.randomUUID(), name: str(x.name) || String(x.code ?? "Example"), status: Number(x.code) || 0, ...(str(x.status) ? { statusText: str(x.status) } : {}),
    headers: (Array.isArray(x.header) ? x.header : []).filter((h: J) => h?.key != null).map((h: J) => ({ name: String(h.key), value: str(h.value) })),
    body: str(x.body), at: Date.now(),
  }));
}

/** above: a collection or folder around it sets an auth — one of its own or none, it inherits that. */
function pmRequest(it: J, above: boolean): ReqData {
  const q = typeof it.request === "string" ? { url: it.request } : it.request ?? {};
  const url = typeof q.url === "string" ? q.url : str(q.url?.raw);
  const auth: ReqData["auth"] = q.auth ? authOf(q.auth) : { type: above ? "inherit" : "none" };
  const r = newReq({ method: str(q.method || "GET").toUpperCase(), url, headers: kvs(q.header), auth, pre: script(it.event, "prerequest"), post: script(it.event, "test") });
  const b = q.body;
  if (b?.mode === "raw" && b.raw) {
    const lang = b.options?.raw?.language;
    const mode: BodyMode = lang === "json" || (!lang && prettyJSON(str(b.raw))) ? "json" : lang === "xml" ? "xml" : "text";
    r.body = { mode, text: str(b.raw), form: [] };
  } else if (b?.mode === "urlencoded" || b?.mode === "formdata") r.body = { mode: "form", text: "", form: kvs(b[b.mode]) };
  else if (b?.mode === "graphql" && b.graphql) {
    r.body = {
      mode: "graphql", text: str(b.graphql.query), form: [],
      variables: str(b.graphql.variables) || "{}",
      operationName: str(b.graphql.operationName) || undefined,
    };
  }
  const examples = pmExamples(it.response);
  if (examples.length) r.examples = examples;
  return r;
}

/** A Postman collection (folders and requests, its variables as an environment) or a Postman environment. */
export function importPostman(j: J): ImportNode[] {
  if (j && Array.isArray(j.values) && !j.info) return [{ kind: "env", name: str(j.name) || "Postman environment", data: { vars: kvs(j.values) } }];
  if (!j?.info || !Array.isArray(j.item)) throw new Error("that JSON isn't a Postman collection (v2.0 / v2.1) or environment");
  const walk = (list: J[], above: boolean): ImportNode[] => list.map((it): ImportNode => {
    if (!Array.isArray(it.item)) return { kind: "request", name: str(it.name) || "Request", data: pmRequest(it, above) };
    const data = pmInherit(it);
    return { kind: "folder", name: str(it.name) || "Folder", ...(data ? { data } : {}), children: walk(it.item, above || !!it.auth) };
  });
  const name = str(j.info.name) || "Postman collection";
  const top = pmInherit(j);
  const out: ImportNode[] = [{ kind: "collection", name, ...(top ? { data: top } : {}), children: walk(j.item, !!j.auth) }];
  const vars = kvs(j.variable);
  if (vars.length) out.push({ kind: "env", name: `${name} variables`, data: { vars } });
  return out;
}
