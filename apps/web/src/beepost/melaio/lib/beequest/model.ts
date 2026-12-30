// Beequest's model: what a request, an environment and a flow hold (the core
// keeps each as opaque JSON), {{variables}}, and turning a request into what
// the core sends.
import type { BeeGRPCReq, BeeItem, BeeResponse, BeeSendReq, BeeSignAuth } from "../types";
import { graphqlEnvelope, graphqlVariables } from "./graphql";
import type { IntruderConfig } from "./intruder";

export interface KV { key: string; value: string; off?: boolean; /** environments: a password or token — hidden on screen, masked in the history */ secret?: boolean }
export type BodyMode = "none" | "json" | "graphql" | "text" | "xml" | "form" | "multipart" | "binary";
/** inherit: the closest folder's or collection's above it; header: an API key (a header, or in: "query"); digest, awsv4: signed by the core;
 *  oauth2: the core gets the token (and keeps it in the Keychain). */
export type AuthType = "none" | "inherit" | "bearer" | "basic" | "header" | "oauth2" | "digest" | "awsv4";
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

export interface ReqAuth {
  type: AuthType; token?: string; user?: string; pass?: string;
  /** an API key: its name and value, as a header or (in: "query") a query parameter */
  header?: string; value?: string; in?: "header" | "query";
  /** AWS SigV4: the key pair, a session token (STS), and what it's signed for */
  accessKey?: string; secretKey?: string; sessionToken?: string; region?: string; service?: string;
  /** OAuth2: the grant (client_credentials unset), where the token comes from, the client (clientAuth "body": its id
   *  and secret in the form, not Basic auth); the password grant's username and password are user and pass */
  grant?: string; tokenUrl?: string; authUrl?: string; refreshUrl?: string; redirectUrl?: string;
  clientId?: string; clientSecret?: string; scopes?: string; audience?: string; clientAuth?: "body";
}
/** A multipart body's part: text, or a file (value: its path; {{variables}} work) — its Content-Type by its extension unless set. */
export interface FormPart extends KV { file?: boolean; type?: string }
/** A stream — a WebSocket (send: its messages, sent once it's open) or Server-Sent Events — listened to until max
 *  messages came, one holds `until` (text), or waitMs passed (5 s): the response's body is what came, a list. */
export interface StreamCfg {
  send?: string[]; max?: number; waitMs?: number; until?: string;
  /** An interactive session (US-P20.3.3): the message being written, the ones kept to send again, and a ping every
   *  everyS seconds while connected (text: sent as a message; unset: a WebSocket ping frame). */
  draft?: string; saved?: SavedMsg[]; ping?: { everyS?: number; text?: string };
}
export interface SavedMsg { name?: string; text: string }
/** "Run a request or flow when…": when the result matches onWhen (JavaScript; last = its status, headers, body), run the saved
 *  request or flow onRun (sign in again…), then — unless onAgain is false — it once more. A request's own; a flow step's wins. */
export interface WhenCfg { onWhen?: string; onRun?: string; onAgain?: boolean }
/** A response kept as an example (US-P20.4.4): its status, headers and body (up to 1 MB) — Compare with… and an
 *  Assert step's "matches example" read it; Postman's examples (an item's response list) come and go as these. */
export interface ResExample { id: string; name: string; status: number; statusText?: string; headers: { name: string; value: string }[]; body: string; base64?: boolean; at: number }
export const MAX_EXAMPLES = 10;
export const MAX_EXAMPLE_BYTES = 1024 * 1024;
export interface ReqData extends WhenCfg {
  method: string;
  url: string;
  /** Added to the URL's query (the URL may hold some too). */
  params: KV[];
  headers: KV[];
  body: { mode: BodyMode; text: string; form: KV[]; /** graphql: JSON variables template and the selected operation; text holds the query */ variables?: string; operationName?: string; /** multipart */ parts?: FormPart[]; /** binary: the file sent as the body (its path) */ file?: string };
  auth: ReqAuth;
  /** Runs before sending: change bee.request, set bee.vars. */
  pre: string;
  /** Runs on the response: tests, transforms, bee.env.set / bee.vars.set for the next requests. */
  post: string;
  timeoutMs?: number;
  noRedirects?: boolean;
  insecure?: boolean;
  /** "Don't send cookies": the jar's cookies don't go with it, and what its response sets isn't kept (US-P20.3.4). */
  noCookies?: boolean;
  /** ws: WebSocket; sse: Server-Sent Events; grpc: protobuf RPC. Unset: plain HTTP. */
  proto?: "ws" | "sse" | "grpc";
  stream?: StreamCfg;
  /** The source choice is local to the editor; switching to reflection keeps imported sources. */
  grpc?: BeeGRPCReq & { source?: "reflection" | "proto" };
  /** Saved responses (Save as example), at most 10. */
  examples?: ResExample[];
  /** The fields Compare with… and "matches example" leave out: a name (id) at any depth, or a path ($.meta.at, items[*].ts). */
  compareIgnore?: string[];
  /** Intruder (US-P35.2.1): the attack saved with the request — positions, mode, payload sets and options — reopened as it was. */
  intruder?: IntruderConfig;
}

/** An environment: variables, and optionally a Vault env set whose values come from the Keychain. */
export interface EnvData {
  vars: KV[];
  vault?: string;
  /** Accounts (admin, user…) that override some variables — username, password; one is in use, or a flow step picks its own. */
  profiles?: EnvProfile[];
  /** Labelled production (US-P73.2.1/AC4): the active security packs refuse to run on it, with no bypass. */
  production?: boolean;
}
/** login: a Vault login's id — its user fills {{username}} and its password {{password}} (read from the Vault when sent;
 *  the profile's own variables still win). One login serves the browser extension and the API alike. */
export interface EnvProfile { id: string; name: string; vars: KV[]; login?: string }

/** alert: shown as "Visualize" (on the canvas); popup: an "Alert" (a pop-up); extract: "Set variables". */
export type NodeType = "request" | "script" | "delay" | "branch" | "alert" | "popup" | "flow" | "totp" | "save" | "loop" | "extract" | "assert" | "crypto";
/** One way out of a branch step: taken when its condition (JavaScript; input, last, bee.steps) is the first true one. */
export interface BranchCase { id: string; label: string; when: string }
/** Set variables: one value kept as {{name}} — from the step before (its body, a header, its status), what came in,
 *  a text with {{variables}} (path holds it), or a JavaScript expression (path holds it); path: where in it
 *  (data.items[0].id, items[*].id); regex: its first group (or the match); env: kept in the environment, not just the run. */
export interface ExtractRule { id: string; name: string; from: "body" | "header" | "status" | "input" | "value" | "js"; path?: string; regex?: string; env?: boolean; optional?: boolean }
export type AssertOp = "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "contains" | "notContains" | "exists" | "notExists" | "matches" | "type" | "oneOf" | "length" | "schema" | "example";
/** An Assert step's check: a value of the step before (or what came in, or a JavaScript expression), an operator and
 *  what's expected ({{variables}} work; JSON reads as JSON: 200, true, ["a"], a JSON Schema). "example": the same value
 *  in an example of the saved request ref (value: its name; empty: the first), its fields to ignore left out. */
export interface AssertCheck { id: string; target: "status" | "body" | "header" | "time" | "input" | "js"; path?: string; op: AssertOp; value?: string; off?: boolean; ref?: string }
/** A request step tried again: on no answer, 429 or 5xx (unless onError is false), and — polling — while `until`
 *  (JavaScript; last = this step) is false; up to `times` more tries (3), delayMs apart (1 s; × backoff each time;
 *  a Retry-After header wins). */
export interface RetryCfg { times?: number; delayMs?: number; backoff?: number; until?: string; onError?: boolean }
export type CryptoOp = "hmac" | "hash" | "base64" | "unbase64" | "jwtSign" | "jwtDecode";
/** One step of a flow, at x/y on the canvas. name: how later steps reach it (steps.<name>). */
export interface FlowNode {
  id: string; type: NodeType; x: number; y: number; name: string;
  /** request: the saved request it sends (unset: the request it carries in `req`, an import's step) */
  ref?: string;
  /** request: the request itself, for a flow made from a document — it runs without a request file of its own */
  req?: ReqData;
  /** script: the script; request: one more script on the response, for this step only */
  script?: string;
  /** a JavaScript condition: false skips the step (and what only follows it) */
  when?: string;
  /** when is false: unset = skip it and what only follows it; go = pass over it (the next steps get what came in); stop = end the flow */
  onFalse?: "go" | "stop";
  /** delay */
  ms?: number;
  /** branch: its ways, checked in order (none true = "else") */
  cases?: BranchCase[];
  /** request, auth: the environment profile this step uses ("" / unset = the one in use) */
  profile?: string;
  /** alert ("Visualize", on the canvas): how the data shows (a viewer id: json, table, text…; unset = by what came in);
   *  popup ("Alert"): whether it blocks the run until Resume. message: no longer shown */
  message?: string;
  pause?: boolean;
  viewer?: string;
  /** alert (Type: Text), popup: its own text ({{variables}} filled in), plain or Markdown */
  template?: string;
  textFormat?: "md";
  /** flow: the saved flow it runs here (its own steps, this run's variables) */
  flowRef?: string;
  /** totp: what the code is kept as ({{otp}}); crypto: what it made */
  saveAs?: string;
  /** totp: the secret (base32 or an otpauth:// link; {{variables}} work), its settings (unset: from the link, else 6 digits / 30 s / SHA-1),
   *  and how few seconds left make it wait for the next code (3); the code is kept as saveAs ({{otp}}) */
  secret?: string;
  digits?: number;
  period?: number;
  algorithm?: "SHA-1" | "SHA-256" | "SHA-512";
  fresh?: number;
  /** save: the file it writes ({{variables}} work), as CSV / JSON / Excel, added to what's there (append; key: the columns
   *  — JSON: the keys — that make a line the same one, replaced not added again), also for the runs that stopped before
   *  it (always); schema: what one line (one JSON item) holds, {{profile}}, {{data}}, {{item}}… filled in (unset: the
   *  default — profile and data) — it hands on what came in */
  file?: string;
  fileFormat?: "csv" | "json" | "xlsx";
  append?: boolean;
  key?: string;
  always?: boolean;
  schema?: string;
  /** save: the JSON format's own schema (schema is CSV's and Excel's) — switching formats keeps each */
  schemaJson?: string;
  /** request: an HTTP error (4xx, 5xx) its tests didn't expect — unset: the flow goes on (the next steps get the
   *  response); stop: the step fails, the flow stops there */
  onHttpError?: "stop";
  /** request: when its result matches onWhen (JavaScript; last = this step's status, headers, body), run the saved
   *  request or flow onRun (sign in again…), then — unless onAgain is false — this step once more */
  onWhen?: string;
  onRun?: string;
  onAgain?: boolean;
  /** loop: what it runs — a saved flow (flowRef) or request (ref) — once per item of a list (each: items, JavaScript
   *  with input and last, unset: input; each item as {{item}} (itemAs) and {{index}}, `parallel` at once), or again
   *  while whileExpr holds (while: last, output, index; at most maxTimes, 100). onItemFail: go = the other goes still
   *  run. It hands on the list of what each go gave. */
  loopMode?: "each" | "while";
  items?: string;
  itemAs?: string;
  parallel?: number;
  whileExpr?: string;
  maxTimes?: number;
  onItemFail?: "go";
  /** extract ("Set variables"): the values it keeps — it hands on what came in */
  rules?: ExtractRule[];
  /** assert: its checks, each a test; soft: a failed one doesn't fail the step — it hands on what came in */
  checks?: AssertCheck[];
  soft?: boolean;
  /** request: tried again — on errors, or polling until a condition holds */
  retry?: RetryCfg;
  /** crypto: what it does, to what (cryptoIn — {{variables}} work; empty: what came in), with which key (HMAC, a
   *  JWT's secret), the result's encoding (hex), a signed JWT's lifetime (expSec); algorithm as TOTP's; kept as saveAs */
  cryptoOp?: CryptoOp;
  cryptoIn?: string;
  cryptoKey?: string;
  encoding?: "hex" | "base64" | "base64url";
  expSec?: number;
  /** flow: its size on the canvas, dragged by its corner (unset: the default) */
  w?: number;
  h?: number;
  /** ⚡ opened: where what it runs is drawn, from the step's top-left (unset: above it) — and its size when it's a flow */
  whenAt?: { x: number; y: number; w?: number; h?: number };
}
export interface FlowEdge { from: string; to: string; /** from a branch step: the way it leaves by (a case id, or "else") */ port?: string }
export interface FlowData {
  nodes: FlowNode[]; edges: FlowEdge[];
  /** the profile its steps use (unset = the one in use); a step can pick its own, a flow step running this flow can override it */
  profile?: string;
  /** where the Data node of a run with data sits (unset: under the flow) */
  dataAt?: { x: number; y: number };
  /** each run (each row of a run with data) gets a cookie jar of its own, empty to start with and cleared when it
   *  ends — not the environment's (US-P20.3.4) */
  ownJar?: boolean;
}

export const newReq = (p: Partial<ReqData> = {}): ReqData => ({ method: "GET", url: "", params: [], headers: [], body: { mode: "none", text: "", form: [] }, auth: { type: "none" }, pre: "", post: "", ...p });

export function reqOf(it?: BeeItem): ReqData {
  const d = (it?.data ?? {}) as Partial<ReqData>;
  const base = newReq();
  return { ...base, ...d, params: d.params ?? [], headers: d.headers ?? [], body: { ...base.body, ...(d.body ?? {}) }, auth: { ...base.auth, ...(d.auth ?? {}) }, pre: d.pre ?? "", post: d.post ?? "" };
}
export const envOf = (it?: BeeItem): EnvData => { const d = (it?.data ?? {}) as Partial<EnvData>; return { ...d, vars: d.vars ?? [], profiles: d.profiles ?? [] }; };
// Authenticator steps (gone): one signing in with a flow is now a flow step, one with a request a request step.
const upgrade = (n: FlowNode): FlowNode => ((n.type as string) === "auth" ? { ...n, type: n.flowRef ? "flow" : "request" } : n);
export const flowOf = (it?: BeeItem): FlowData => { const d = (it?.data ?? {}) as Partial<FlowData>; return { nodes: (d.nodes ?? []).map(upgrade), edges: d.edges ?? [], ...(d.profile ? { profile: d.profile } : {}), ...(d.dataAt ? { dataAt: d.dataAt } : {}), ...(d.ownJar ? { ownJar: true } : {}) }; };

// ---------- what collections and folders hand down ----------

/** What a collection or folder sets for everything in it (its Settings: data.inherit): auth, headers, variables and
 *  the scripts around each request. Collection → folder → request: the closer one wins. */
export interface InheritCfg { auth?: ReqAuth; headers?: KV[]; vars?: KV[]; pre?: string; post?: string }
export const inheritOf = (it?: BeeItem): InheritCfg => ((it?.data ?? {}) as { inherit?: InheritCfg }).inherit ?? {};

/** The collection and folders an item sits in, the outermost first. */
export function ancestors(items: BeeItem[], it?: BeeItem): BeeItem[] {
  const out: BeeItem[] = [], seen = new Set<string>();
  for (let p = it?.parent; p && !seen.has(p);) {
    seen.add(p);
    const f = items.find((i) => i.id === p && (i.kind === "folder" || i.kind === "collection"));
    if (!f) break;
    out.unshift(f);
    p = f.parent;
  }
  return out;
}

/** The auth a request (or folder) uses: its own, or — set to inherit — the closest folder's or collection's above
 *  it that sets one (from: which; "none" there stops it). None set anywhere: no auth. */
export function effectiveAuth(items: BeeItem[], it: BeeItem | undefined, own: ReqAuth): { auth: ReqAuth; from?: BeeItem } {
  if (own.type !== "inherit") return { auth: own };
  const up = ancestors(items, it);
  for (let i = up.length - 1; i >= 0; i--) {
    const a = inheritOf(up[i]).auth;
    if (a && a.type !== "inherit") return { auth: a, from: up[i] };
  }
  return { auth: { type: "none" } };
}

/** Where an inherited auth comes from, as the Auth tab says it. */
export const authSource = (from?: BeeItem) => (from ? `from ${from.kind} ${from.name}` : "not set in any folder or collection above");

/** A new request in parent: set to inherit when the folder or collection it lands in (or one around it) has Settings
 *  (the spec's decision 2); else no auth, as before. */
export function newReqIn(items: BeeItem[], parent?: string): ReqData {
  const up = parent ? ancestors(items, { id: "", kind: "request", name: "", parent } as BeeItem) : [];
  return newReq(up.some((f) => Object.keys(inheritOf(f)).length) ? { auth: { type: "inherit" } } : {});
}

/** A saved request as it's sent, with what the collection and folders above it set: its auth when it's "inherit",
 *  headers by name (the closer wins), the scripts run outer first; vars: their variables (the closer wins), which go
 *  under the environment's. */
export function withInherited(r: ReqData, items: BeeItem[], it?: BeeItem): { req: ReqData; vars: Record<string, string>; from?: BeeItem } {
  const up = ancestors(items, it).map(inheritOf);
  const { auth, from } = effectiveAuth(items, it, r.auth);
  if (!up.length) return { req: { ...r, auth }, vars: {}, from };
  let headers: KV[] = [];
  for (const l of [...up.map((c) => on(c.headers ?? [])), r.headers]) {
    const names = new Set(on(l).map((h) => h.key.trim().toLowerCase()));
    headers = [...headers.filter((h) => !names.has(h.key.trim().toLowerCase())), ...l];
  }
  const vars: Record<string, string> = {};
  for (const c of up) for (const v of on(c.vars ?? [])) vars[v.key.trim()] = v.value;
  // Each level's script in its own block: their const/let don't clash.
  const chain = (own: string, k: "pre" | "post") => {
    const l = [...up.map((c) => c[k] ?? ""), own].filter((s) => s.trim());
    return l.length > 1 ? l.map((s) => `{\n${s}\n}`).join("\n") : l[0] ?? "";
  };
  return { req: { ...r, auth, headers, pre: chain(r.pre, "pre"), post: chain(r.post, "post") }, vars, from };
}

// ---------- variables ----------

/** What a finished step leaves for later ones (steps.<name>). */
export interface StepResult { status?: number; grpc?: BeeResponse["grpc"]; headers?: Record<string, string>; trailers?: Record<string, string>; body?: unknown; output?: unknown; timeMs?: number }
/** What {{…}} and scripts see: the run's variables, the environment's, and earlier steps. */
export interface Scope {
  vars: Record<string, unknown>; env: Record<string, string>; steps: Record<string, StepResult>;
  /** secret values in env (masked in the history) */ secrets?: string[];
  /** whose OAuth2 token it is: the environment and profile in use */ who?: string;
  /** the cookie jar its requests keep and send cookies with (lib/beequest/cookies.ts; unset: none) */ jar?: string;
  /** the project it runs in, whose Target scope each send is judged by (US-P35.4.1/AC3; unset: no scope) */ repoId?: string;
}

const DYNAMIC: Record<string, () => string> = {
  $uuid: () => crypto.randomUUID(),
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $isoTimestamp: () => new Date().toISOString(),
  $randomInt: () => String(Math.floor(Math.random() * 1000)),
};

/** A variable by name: the run's, then the environment's; dotted paths walk into values (steps.login.body.token). */
export function lookup(path: string, sc: Scope): unknown {
  let k = path.trim();
  // Written as in a script ({{bee.steps.login.body.token}}, {{bee.vars.id}}): the same without bee. (a variable named so wins).
  if (k.startsWith("bee.") && !Object.hasOwn(sc.vars, k) && !Object.hasOwn(sc.env, k)) k = k.slice(4);
  if (Object.hasOwn(DYNAMIC, k)) return DYNAMIC[k]();
  if (Object.hasOwn(sc.vars, k)) return sc.vars[k];
  if (Object.hasOwn(sc.env, k)) return sc.env[k];
  const [head, ...rest] = k.split(".");
  const roots: Record<string, unknown> = { steps: sc.steps, vars: sc.vars, env: sc.env };
  // An earlier step by its name too ({{login.body.token}} = {{steps.login.body.token}}), after a variable of that name.
  let cur: unknown = Object.hasOwn(roots, head) ? roots[head] : Object.hasOwn(sc.vars, head) ? sc.vars[head] : Object.hasOwn(sc.steps, head) ? sc.steps[head] : undefined;
  for (const p of rest) {
    if (cur == null || typeof cur !== "object" || !Object.hasOwn(cur, p)) return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

/** Why a {{path}} found nothing in this run: the first part of it that isn't there, and what is ("" when it's there). */
export function whyMissing(path: string, sc: Scope): string {
  let k = path.trim();
  if (k.startsWith("bee.")) k = k.slice(4);
  const parts = k.split(".");
  const ran = () => Object.keys(sc.steps).filter((s) => !/^[0-9a-f]{8}$/.test(s)).join(", ") || "none"; // names, not ids
  let cur: unknown, at: string[], rest: string[];
  if (parts[0] === "steps" || (!Object.hasOwn(sc.vars, parts[0]) && Object.hasOwn(sc.steps, parts[0]))) {
    const i = parts[0] === "steps" ? 1 : 0, s = parts[i] ?? "";
    if (!Object.hasOwn(sc.steps, s)) return `no step “${s}” has run before this one (ran so far: ${ran()})`;
    cur = sc.steps[s]; at = parts.slice(0, i + 1); rest = parts.slice(i + 1);
  } else if (parts[0] === "vars" || parts[0] === "env") {
    cur = parts[0] === "vars" ? sc.vars : sc.env; at = [parts[0]]; rest = parts.slice(1);
  } else if (Object.hasOwn(sc.vars, parts[0])) {
    cur = sc.vars[parts[0]]; at = [parts[0]]; rest = parts.slice(1);
  } else return `no variable or step “${parts[0]}” (steps so far: ${ran()})`;
  for (const p of rest) {
    if (cur == null) return `${at.join(".")} is empty`;
    if (typeof cur !== "object") return `${at.join(".")} is ${typeof cur === "string" ? "text" : typeof cur}, not an object — no “${p}” in it`;
    if (!Object.hasOwn(cur, p)) { const keys = Object.keys(cur).slice(0, 10); return `${at.join(".")} has no “${p}”${keys.length ? ` (it has: ${keys.join(", ")})` : " (it's empty)"}`; }
    cur = (cur as Record<string, unknown>)[p]; at.push(p);
  }
  return "";
}

const VAR = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Fills {{name}}s; what isn't defined stays as typed (and goes into `missing`). Objects go in as JSON. */
export function fill(s: string, sc: Scope, missing?: Set<string>, depth = 0): string {
  if (!s.includes("{{")) return s;
  return s.replace(VAR, (m: string, name: string) => {
    const v = lookup(name, sc);
    if (v === undefined) { missing?.add(name.trim()); return m; }
    // A value made of other variables (baseUrl = {{host}}/api) is filled in too — not forever (a = {{a}}).
    if (typeof v === "string") return depth < 8 ? fill(v, sc, missing, depth + 1) : v;
    return JSON.stringify(v);
  });
}

/** {{…}} in a script, filled in before it runs: inside a string literal the value goes in as text (escaped for that quote),
 *  elsewhere as a JavaScript value ("tian123", 42, {…}); comments are left alone, what isn't defined stays as typed. */
export function fillScript(code: string, sc: Scope, missing?: Set<string>): string {
  if (!code.includes("{{")) return code;
  const esc = (s: string, q: string) => {
    let x = JSON.stringify(s).slice(1, -1);
    if (q !== '"') x = x.replace(/\\"/g, '"');
    if (q === "'") x = x.replace(/'/g, "\\'");
    if (q === "`") x = x.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
    return x;
  };
  let out = "", q = "", i = 0;
  while (i < code.length) {
    const c = code[i];
    if (c === "{" && code[i + 1] === "{") {
      const e = code.indexOf("}}", i + 2), name = e > 0 ? code.slice(i + 2, e) : "";
      const named = !!name.trim() && !/[{}\n]/.test(name);
      const v = named ? lookup(name, sc) : undefined;
      if (named && v === undefined) missing?.add(name.trim());
      if (v !== undefined) {
        const val = typeof v === "string" ? fill(v, sc) : v;
        out += q ? esc(typeof val === "string" ? val : JSON.stringify(val) ?? "", q) : JSON.stringify(val) ?? "undefined";
        i = e + 2; continue;
      }
    }
    if (q) {
      if (c === "\\") { out += c + (code[i + 1] ?? ""); i += 2; continue; }
      if (c === q) q = "";
    } else if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "/" && code[i + 1] === "/") { const e = code.indexOf("\n", i); const end = e < 0 ? code.length : e; out += code.slice(i, end); i = end; continue; }
    else if (c === "/" && code[i + 1] === "*") { const e = code.indexOf("*/", i + 2); const end = e < 0 ? code.length : e + 2; out += code.slice(i, end); i = end; continue; }
    out += c; i++;
  }
  return out;
}

const CT = { json: "application/json", text: "text/plain; charset=utf-8", xml: "application/xml" };
const b64 = (s: string) => { let bin = ""; for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b); return btoa(bin); };
const on = <T extends KV>(l: T[]) => l.filter((x) => !x.off && x.key.trim());
const formOf = (l: KV[], f: (s: string) => string) => on(l).map((p) => encodeURIComponent(f(p.key.trim())) + "=" + encodeURIComponent(f(p.value))).join("&");
const withQuery = (url: string, qs: string) => url + (!url.includes("?") ? "?" : /[?&]$/.test(url) ? "" : "&") + qs;

/** The request as the core sends it: variables filled in, params on the URL, auth and Content-Type headers added. */
export function toSend(r: ReqData, sc: Scope, missing?: Set<string>, deferGraphQLVariables = false): BeeSendReq {
  const f = (s: string) => fill(s, sc, missing);
  let url = f(r.url.trim());
  const qs = r.proto === "grpc" ? "" : formOf(r.params, f);
  if (qs) url = withQuery(url, qs);
  const headers = on(r.headers).map((h) => ({ name: f(h.key.trim()), value: f(h.value) }));
  const has = (n: string) => headers.some((h) => h.name.toLowerCase() === n);
  const a = r.auth;
  // The auth's filled-in values (a token, a password, a query's API key): masked in the history wherever they show.
  const secrets: string[] = [];
  const sec = (s?: string) => { const v = f(s ?? ""); if (v.length >= 3 && !secrets.includes(v)) secrets.push(v); return v; };
  if (a.type === "bearer" && a.token && !has("authorization")) headers.push({ name: "Authorization", value: "Bearer " + sec(a.token) });
  if (a.type === "basic" && !has("authorization")) headers.push({ name: "Authorization", value: "Basic " + b64(f(a.user ?? "") + ":" + sec(a.pass)) });
  if (a.type === "header" && a.header?.trim()) {
    const name = f(a.header.trim()), value = sec(a.value);
    if (a.in === "query" && r.proto !== "grpc") url = withQuery(url, encodeURIComponent(name) + "=" + encodeURIComponent(value));
    else headers.push({ name, value });
  }
  // Digest and AWS SigV4: the core signs the request as it goes out (Digest answers the server's 401).
  const auth: BeeSignAuth | undefined = a.type === "digest" ? { type: "digest", user: f(a.user ?? ""), pass: sec(a.pass) }
    : a.type === "awsv4" ? { type: "awsv4", accessKey: f(a.accessKey ?? "").trim(), secretKey: sec(a.secretKey), sessionToken: sec(a.sessionToken) || undefined, region: f(a.region ?? "").trim(), service: f(a.service ?? "").trim() }
    : a.type === "oauth2" ? oauthOf(a, f, sec, sc.who)
    : undefined;
  const signing = { auth, secrets: secrets.length ? secrets : undefined };
  if (r.proto === "grpc") {
    const g = r.grpc ?? { method: "" };
    const protoFiles = g.source === "reflection" ? undefined : g.protoFiles;
    if (g.source === "proto" && !Object.keys(protoFiles ?? {}).length) throw new Error("Import at least one .proto file or choose server reflection.");
    return {
      method: "POST", url, headers, body: f(stripJsonComments(r.body.text)).trim() || "{}",
      grpc: { method: f(g.method.trim()), maxMessages: g.maxMessages, protoFiles },
      timeoutMs: r.timeoutMs, insecure: r.insecure, ...signing,
    };
  }
  let body: string | undefined, parts: BeeSendReq["parts"], bodyFile: string | undefined;
  const m = r.proto === "ws" ? "none" : r.body.mode; // a WebSocket sends its messages, not a body
  if (m === "form") {
    body = formOf(r.body.form, f);
    if (!has("content-type")) headers.push({ name: "Content-Type", value: "application/x-www-form-urlencoded" });
  } else if (m === "multipart") {
    // The core builds it — the files read from disk — and its Content-Type (with the boundary).
    parts = on(r.body.parts ?? []).map((p) => ({ name: f(p.key.trim()), ...(p.file ? { file: f(p.value.trim()) } : { value: f(p.value) }), ...(p.type?.trim() ? { type: p.type.trim() } : {}) }));
  } else if (m === "binary") {
    bodyFile = f(r.body.file?.trim() ?? "") || undefined; // its Content-Type: by its extension, unless one is set
  } else if (m === "graphql") {
    const variables = graphqlVariables(stripJsonComments(r.body.variables ?? "{}"), f, deferGraphQLVariables);
    body = graphqlEnvelope(f(r.body.text), JSON.stringify(variables), r.body.operationName);
    if (!has("content-type")) headers.push({ name: "Content-Type", value: "application/json" });
  } else if (m !== "none") {
    body = f(m === "json" ? stripJsonComments(r.body.text) : r.body.text);
    if (!has("content-type")) headers.push({ name: "Content-Type", value: CT[m] });
  }
  const s = r.stream ?? {};
  const stream = r.proto ? { kind: r.proto, send: r.proto === "ws" ? (s.send ?? []).filter((x) => x.trim()).map(f) : undefined, max: s.max, waitMs: s.waitMs, until: s.until ? f(s.until) : undefined } : undefined;
  const cookies = r.noCookies ? { noCookies: true } : sc.jar ? { jar: sc.jar } : {};
  return { method: r.method || "GET", url, headers, body, parts, bodyFile, stream, timeoutMs: r.timeoutMs, noRedirects: r.noRedirects, insecure: r.insecure, ...cookies, ...signing };
}

/** OAuth2 as the core gets its token: {{variables}} filled in, the client secret and password masked in the history. */
function oauthOf(a: ReqAuth, f: (s: string) => string, sec: (s?: string) => string, who?: string): BeeSignAuth {
  const t = (s?: string) => f(s ?? "").trim() || undefined;
  const grant = a.grant || "client_credentials";
  return {
    type: "oauth2", grant, tokenUrl: t(a.tokenUrl), authUrl: t(a.authUrl), refreshUrl: t(a.refreshUrl), redirectUrl: t(a.redirectUrl),
    clientId: t(a.clientId), clientSecret: sec(a.clientSecret) || undefined, scopes: t(a.scopes), audience: t(a.audience), clientAuth: a.clientAuth,
    ...(grant === "password" ? { user: f(a.user ?? ""), pass: sec(a.pass) } : {}), cache: who,
  };
}

/** JSON with comments (JSONC) as JSON: // and /* *\/ comments go, and the trailing commas a commented-out last item leaves;
 *  what's inside strings stays as it is. */
export function stripJsonComments(s: string): string {
  if (!s.includes("/") && !/,\s*[}\]]/.test(s)) return s;
  let out = "", i = 0, str = false;
  while (i < s.length) {
    const c = s[i];
    if (str) {
      out += c;
      if (c === "\\") { out += s[i + 1] ?? ""; i += 2; continue; }
      if (c === '"') str = false;
      i++; continue;
    }
    if (c === '"') { str = true; out += c; i++; continue; }
    if (c === "/" && s[i + 1] === "/") { while (i < s.length && s[i] !== "\n") i++; continue; }
    if (c === "/" && s[i + 1] === "*") { const e = s.indexOf("*/", i + 2); i = e < 0 ? s.length : e + 2; continue; }
    if (c === "}" || c === "]") out = out.replace(/,(\s*)$/, "$1");
    out += c; i++;
  }
  return out;
}

/** Fills what's still {{…}} in a request a script changed. */
export function fillSend(q: BeeSendReq, sc: Scope, missing?: Set<string>): BeeSendReq {
  const f = (s: string) => fill(s, sc, missing);
  return { ...q, url: f(q.url), headers: (q.headers ?? []).map((h) => ({ name: f(h.name), value: f(h.value) })), body: q.body === undefined || q.bodyBase64 ? q.body : f(q.body), grpc: q.grpc ? { ...q.grpc, method: f(q.grpc.method) } : undefined };
}

// ---------- what scripts get ----------

export interface ScriptReq { method: string; url: string; headers: Record<string, string>; body: string; grpc?: { method: string } }
export interface ScriptRes { status: number; statusText: string; grpc?: BeeResponse["grpc"]; headers: Record<string, string>; trailers?: Record<string, string>; body: string; timeMs: number; size: number }

/** Headers by lower-case name (repeated ones joined with ", "). */
export function headerMap(hs: { name: string; value: string }[] = []): Record<string, string> {
  const o: Record<string, string> = {};
  for (const h of hs) { const k = h.name.toLowerCase(); o[k] = Object.hasOwn(o, k) ? o[k] + ", " + h.value : h.value; }
  return o;
}
export const toScriptReq = (q: BeeSendReq): ScriptReq => ({ method: q.method, url: q.url, headers: Object.fromEntries((q.headers ?? []).map((h) => [h.name, h.value])), body: q.body ?? "", grpc: q.grpc ? { method: q.grpc.method } : undefined });
export const fromScriptReq = (s: ScriptReq, base: BeeSendReq): BeeSendReq => ({ ...base, method: s.method || base.method, url: String(s.url ?? base.url), headers: Object.entries(s.headers ?? {}).map(([name, value]) => ({ name, value: String(value) })), body: s.body ? String(s.body) : undefined, grpc: base.grpc ? { ...base.grpc, method: String(s.grpc?.method ?? base.grpc.method) } : undefined });
export const toScriptRes = (r: BeeResponse): ScriptRes => ({ status: r.status, statusText: r.statusText ?? "", grpc: r.grpc ? { ...r.grpc } : undefined, headers: headerMap(r.headers), trailers: headerMap(r.trailers), body: r.base64 ? "" : r.body, timeMs: r.timeMs, size: r.size });

/** Apply a GraphQL script's explicit edits over the newly resolved request.
 * Unchanged fields retain fresh variables and auth; edited JSON strings are filled before encoding. */
export function afterGraphQLScript(r: ReqData, before: ScriptReq, edited: ScriptReq | undefined, sc: Scope, missing?: Set<string>): BeeSendReq {
  const script = edited ?? before;
  const bodyChanged = script.body !== before.body;
  let fresh: BeeSendReq;
  let originalResolved = true;
  let pending = new Set<string>();
  try { fresh = toSend(r, sc, pending); }
  catch (e) {
    if (!bodyChanged) throw e;
    // A script may replace the body completely, including invalid or unresolved variables.
    pending = new Set<string>();
    fresh = toSend({ ...r, body: { mode: "json", text: "{}", form: [] } }, sc, pending);
    originalResolved = false;
  }
  for (const name of pending) missing?.add(name);
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const filled = (v: unknown): unknown => {
    if (typeof v === "string") return fill(v, sc, missing);
    if (Array.isArray(v)) return v.map(filled);
    if (object(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, filled(x)]));
    return v;
  };
  const rebase = (old: unknown, value: unknown, current: unknown): unknown => {
    if (JSON.stringify(old) === JSON.stringify(value)) return current;
    if (Array.isArray(old) && Array.isArray(value) && Array.isArray(current) && old.length === value.length && value.length === current.length) {
      return value.map((x, i) => rebase(old[i], x, current[i]));
    }
    if (object(old) && object(value) && object(current)) {
      return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, Object.hasOwn(old, k) ? rebase(old[k], x, current[k]) : filled(x)]));
    }
    return filled(value);
  };
  const current = toScriptReq(fresh);
  const merged = rebase({ ...before, body: "" }, { ...script, body: "" }, { ...current, body: "" }) as ScriptReq;
  merged.body = current.body;
  if (bodyChanged) {
    if (!script.body) merged.body = "";
    else {
      let value: Record<string, unknown>;
      try { value = graphqlVariables(script.body, (s) => s); }
      catch { throw new Error("Before-sending script must leave a JSON object as the GraphQL body."); }
      const old = JSON.parse(before.body);
      const latest = originalResolved ? JSON.parse(current.body) : old;
      merged.body = JSON.stringify(rebase(old, value, latest));
    }
  }
  return fromScriptReq(merged, fresh);
}

/** A body as a value: parsed JSON when it is JSON, else the text. */
export function bodyValue(text: string, ct = ""): unknown {
  if (ct.includes("json") || /^\s*[[{]/.test(text)) { try { return JSON.parse(text); } catch { /* not JSON after all */ } }
  return text;
}

export function stepOf(res: BeeResponse): StepResult {
  const headers = headerMap(res.headers);
  const body = res.base64 || (res.error && !res.grpc) ? undefined : bodyValue(res.body, res.grpc ? "application/json" : headers["content-type"]);
  return { status: res.status, grpc: res.grpc, headers, trailers: headerMap(res.trailers), body, output: body, timeMs: res.timeMs };
}

// ---------- small helpers ----------

export const prettyJSON = (text: string): string => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return ""; } };

/** .env text (a Vault env set) as variables. */
export function envLines(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const l = raw.trim().replace(/^export\s+/, "");
    if (!l || l.startsWith("#")) continue;
    const i = l.indexOf("=");
    if (i <= 0) continue;
    let v = l.slice(i + 1).trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.endsWith(v[0])) v = v.slice(1, -1);
    out[l.slice(0, i).trim()] = v;
  }
  return out;
}

/** A step name later steps can write as steps.<name> (letters, digits, _). */
export const stepName = (s: string) => s.replace(/[^\w$]+/g, "_");
export function uniqueStep(base: string, nodes: FlowNode[]): string {
  const b = stepName(base).replace(/^_+|_+$/g, "") || "step";
  const head = /^\d/.test(b) ? "_" + b : b;
  let n = head;
  for (let i = 2; nodes.some((x) => x.name === n); i++) n = `${head}_${i}`;
  return n;
}

/** "POST /auth/login" for a request made from a URL. */
export function nameFor(method: string, url: string): string {
  const path = url.replace(/^[a-z][\w+.-]*:\/\/[^/?#]*/i, "").split(/[?#]/)[0].replace(/\/+$/, "");
  const tail = path.split("/").filter(Boolean).slice(-2).join("/");
  return `${method} ${tail ? "/" + tail : url.replace(/^[a-z]+:\/\//i, "")}`.slice(0, 60);
}

export const fmtMs = (ms?: number) => (ms === undefined ? "" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`);
/** A status's colour: ok (2xx), info (3xx), warn (4xx), bad (5xx, none). */
export const tone = (status?: number, grpcCode?: number) => (grpcCode !== undefined ? grpcCode === 0 ? "ok" : "bad" : !status ? "bad" : status < 300 ? "ok" : status < 400 ? "info" : status < 500 ? "warn" : "bad");

// ---------- env values typed in as is ----------

/** Environment values found typed into a request (URL, params, headers, body, auth — not its scripts),
 *  longest first: candidates for {{name}} (an imported curl command carries the real values). */
export function literalVars(r: ReqData, env: Record<string, string>): { key: string; value: string }[] {
  const text = JSON.stringify({ ...r, pre: "", post: "", grpc: r.grpc ? { ...r.grpc, protoFiles: undefined } : undefined });
  const seen = new Set<string>();
  return Object.entries(env)
    .filter(([, v]) => {
      if (typeof v !== "string" || v.length < 4 || /^\d{1,5}$/.test(v) || seen.has(v)) return false; // none, or too short to mean anything
      seen.add(v);
      return text.includes(JSON.stringify(v).slice(1, -1));
    })
    .sort((a, b) => b[1].length - a[1].length)
    .map(([key, value]) => ({ key, value }));
}

/** The request with those values replaced by {{name}} (longest first, so a value inside another isn't split). */
export function withVars(r: ReqData, found: { key: string; value: string }[]): ReqData {
  const rep = (s: string) => found.reduce((acc, f) => acc.split(f.value).join(`{{${f.key}}}`), s);
  const opt = (s?: string) => (s === undefined ? s : rep(s));
  const kv = (l: KV[]) => l.map((x) => ({ ...x, key: rep(x.key), value: rep(x.value) }));
  return {
    ...r, url: rep(r.url), params: kv(r.params), headers: kv(r.headers),
    grpc: r.grpc ? { ...r.grpc, method: rep(r.grpc.method) } : undefined,
    body: { ...r.body, text: rep(r.body.text), form: kv(r.body.form) },
    auth: { ...r.auth, token: opt(r.auth.token), user: opt(r.auth.user), pass: opt(r.auth.pass), header: opt(r.auth.header), value: opt(r.auth.value), accessKey: opt(r.auth.accessKey), secretKey: opt(r.auth.secretKey), sessionToken: opt(r.auth.sessionToken), clientId: opt(r.auth.clientId), clientSecret: opt(r.auth.clientSecret) },
  };
}
