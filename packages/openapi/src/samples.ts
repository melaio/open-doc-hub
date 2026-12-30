// US-H2.3/AC4: an endpoint's code samples (cURL, JavaScript fetch, Python requests, Go net/http), made from the request
// its operation becomes (convert.ts, the one its notebook starts with): the method, the `{{baseUrl}}` URL with the
// required query parameters, the required headers, the security scheme's auth and the example body. The {{variables}}
// stay as they are, for the reader's environment to fill.
import type { FormPart, KV, ReqData } from "./convert";

export interface CodeSamples { curl: string; javascript: string; python: string; go: string }

type Body =
  | { kind: "none" }
  | { kind: "raw"; text: string; json?: unknown }
  | { kind: "form"; fields: KV[] }
  | { kind: "multipart"; parts: FormPart[] }
  | { kind: "file" };

interface Shape { method: string; url: string; headers: [string, string][]; basic?: [string, string]; body: Body }

/** Where a sample reads a file it sends. */
const FILE = "path/to/file";
const CONTENT_TYPES: Record<string, string> = { json: "application/json", xml: "application/xml", text: "text/plain" };

const on = (kv: KV): boolean => !kv.off && !!kv.key;
const text = (v: unknown): string => (v == null ? "" : String(v));
/** A query part encoded, its {{variables}} left readable. */
const query = (s: string): string => encodeURIComponent(s).replace(/%7B%7B(.*?)%7D%7D/g, (_m, v: string) => `{{${decodeURIComponent(v)}}}`);
/** A JavaScript, Python or Go string literal (JSON's escapes are valid in all three). */
const q = (s: string): string => JSON.stringify(s);

function shapeOf(r: ReqData): Shape {
  const params = r.params.filter(on).map((p) => `${query(p.key)}=${query(p.value)}`);
  const url = params.length ? `${r.url}${r.url.includes("?") ? "&" : "?"}${params.join("&")}` : r.url;
  const headers: [string, string][] = r.headers.filter(on).map((h) => [h.key, h.value]);
  let basic: [string, string] | undefined;
  if (r.auth.type === "bearer") headers.unshift(["Authorization", `Bearer ${text(r.auth.token)}`]);
  else if (r.auth.type === "header" && r.auth.header) headers.unshift([text(r.auth.header), text(r.auth.value)]);
  else if (r.auth.type === "basic") basic = [text(r.auth.user), text(r.auth.pass)];
  const typed = (type: string) => {
    if (!headers.some(([k]) => k.toLowerCase() === "content-type")) headers.push(["Content-Type", type]);
  };
  const b = r.body;
  let body: Body = { kind: "none" };
  if ((b.mode === "json" || b.mode === "xml" || b.mode === "text") && b.text) {
    typed(CONTENT_TYPES[b.mode]!);
    let json: unknown;
    if (b.mode === "json") {
      try { json = JSON.parse(b.text); } catch { /* sent as it is */ }
    }
    body = json === undefined ? { kind: "raw", text: b.text } : { kind: "raw", text: b.text, json };
  } else if (b.mode === "form") body = { kind: "form", fields: b.form.filter(on) };
  else if (b.mode === "multipart") body = { kind: "multipart", parts: (b.parts ?? []).filter(on) };
  else if (b.mode === "binary") {
    typed("application/octet-stream");
    body = { kind: "file" };
  }
  return { method: r.method.toUpperCase(), url, headers, ...(basic ? { basic } : {}), body };
}

// ---------- cURL ----------

const sh = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;

function curl(x: Shape): string {
  const lines = [`curl${x.method === "GET" ? "" : ` -X ${x.method}`} ${sh(x.url)}`];
  for (const [k, v] of x.headers) lines.push(`-H ${sh(`${k}: ${v}`)}`);
  if (x.basic) lines.push(`-u ${sh(x.basic.join(":"))}`);
  const b = x.body;
  if (b.kind === "raw") {
    const data = b.json === undefined ? b.text : JSON.stringify(b.json);
    lines.push(`${data.startsWith("@") ? "--data-raw" : "-d"} ${sh(data)}`);
  } else if (b.kind === "form") {
    for (const f of b.fields) lines.push(`--data-urlencode ${sh(`${f.key}=${f.value}`)}`);
  } else if (b.kind === "multipart") {
    for (const p of b.parts) lines.push(`-F ${sh(p.file ? `${p.key}=@${FILE}` : `${p.key}=${p.value}`)}`);
  } else if (b.kind === "file") lines.push(`--data-binary @${FILE}`);
  return lines.join(" \\\n  ");
}

// ---------- JavaScript ----------

/** Every line after the first indented by `pad`. */
const hang = (s: string, pad: string): string => s.split("\n").join(`\n${pad}`);

function javascript(x: Shape): string {
  const before: string[] = [];
  const opts = [`  method: ${q(x.method)},`];
  const headers = x.headers.map(([k, v]) => `    ${q(k)}: ${q(v)},`);
  if (x.basic) headers.push(`    "Authorization": "Basic " + btoa(${q(x.basic.join(":"))}),`);
  if (headers.length) opts.push("  headers: {", ...headers, "  },");
  const b = x.body;
  if (b.kind === "raw") opts.push(b.json === undefined ? `  body: ${q(b.text)},` : `  body: JSON.stringify(${hang(JSON.stringify(b.json, null, 2), "  ")}),`);
  else if (b.kind === "form") opts.push("  body: new URLSearchParams({", ...b.fields.map((f) => `    ${q(f.key)}: ${q(f.value)},`), "  }),");
  else if (b.kind === "multipart") {
    before.push(
      "const form = new FormData();",
      ...b.parts.map((p) => (p.file ? `form.append(${q(p.key)}, file); // a File or Blob` : `form.append(${q(p.key)}, ${q(p.value)});`)),
      "",
    );
    opts.push("  body: form,");
  } else if (b.kind === "file") opts.push("  body: file, // a File or Blob");
  return [...before, `const res = await fetch(${q(x.url)}, {`, ...opts, "});", "console.log(res.status, await res.text());"].join("\n");
}

// ---------- Python ----------

const PY_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);

/** A JSON value as a Python literal. */
function py(v: unknown, pad = ""): string {
  if (v === null || v === undefined) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "None";
  if (typeof v === "string") return q(v);
  const inner = `${pad}    `;
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => `${inner}${py(x, inner)},`).join("\n")}\n${pad}]` : "[]";
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.length ? `{\n${entries.map(([k, x]) => `${inner}${q(k)}: ${py(x, inner)},`).join("\n")}\n${pad}}` : "{}";
}

function python(x: Shape): string {
  const m = x.method.toLowerCase();
  const args: string[] = PY_METHODS.has(m) ? [] : [q(x.method)];
  args.push(q(x.url));
  const pairs = (kv: KV[]) => Object.fromEntries(kv.map((f) => [f.key, f.value]));
  if (x.headers.length) args.push(`headers=${py(Object.fromEntries(x.headers), "    ")}`);
  if (x.basic) args.push(`auth=(${q(x.basic[0])}, ${q(x.basic[1])})`);
  const b = x.body;
  if (b.kind === "raw") args.push(b.json === undefined ? `data=${q(b.text)}` : `json=${py(b.json, "    ")}`);
  else if (b.kind === "form") args.push(`data=${py(pairs(b.fields), "    ")}`);
  else if (b.kind === "multipart") {
    const fields = b.parts.filter((p) => !p.file), files = b.parts.filter((p) => p.file);
    if (fields.length) args.push(`data=${py(pairs(fields), "    ")}`);
    if (files.length) args.push(`files={${files.map((p) => `${q(p.key)}: open(${q(FILE)}, "rb")`).join(", ")}}`);
  } else if (b.kind === "file") args.push(`data=open(${q(FILE)}, "rb")`);
  return ["import requests", "", `res = requests.${PY_METHODS.has(m) ? m : "request"}(`, ...args.map((a) => `    ${a},`), ")", "print(res.status_code, res.text)"].join("\n");
}

// ---------- Go ----------

/** A Go string literal: a raw one when it can be. */
const goString = (s: string): string => (/[`\r]/.test(s) ? q(s) : `\`${s}\``);

function go(x: Shape): string {
  const imports = new Set(["fmt", "io", "net/http"]);
  const before: string[] = [];
  const after: string[] = [];
  let body = "nil";
  const b = x.body;
  const typed = x.headers.some(([k]) => k.toLowerCase() === "content-type");
  if (b.kind === "raw") {
    imports.add("strings");
    before.push(`body := strings.NewReader(${goString(b.json === undefined ? b.text : JSON.stringify(b.json, null, 2))})`);
    body = "body";
  } else if (b.kind === "form") {
    imports.add("net/url");
    imports.add("strings");
    before.push("form := url.Values{}", ...b.fields.map((f) => `form.Set(${q(f.key)}, ${q(f.value)})`));
    body = "strings.NewReader(form.Encode())";
    if (!typed) after.push(`req.Header.Set("Content-Type", "application/x-www-form-urlencoded")`);
  } else if (b.kind === "multipart") {
    imports.add("bytes");
    imports.add("mime/multipart");
    before.push("var body bytes.Buffer", "form := multipart.NewWriter(&body)");
    b.parts.forEach((p, i) => {
      if (!p.file) {
        before.push(`form.WriteField(${q(p.key)}, ${q(p.value)})`);
        return;
      }
      imports.add("os");
      before.push(
        `file${i}, err := os.ReadFile(${q(FILE)})`, "if err != nil {", "\tpanic(err)", "}",
        `part${i}, _ := form.CreateFormFile(${q(p.key)}, "file")`, `part${i}.Write(file${i})`,
      );
    });
    before.push("form.Close()");
    body = "&body";
    after.push("req.Header.Set(\"Content-Type\", form.FormDataContentType())");
  } else if (b.kind === "file") {
    imports.add("os");
    before.push(`body, err := os.Open(${q(FILE)})`, "if err != nil {", "\tpanic(err)", "}", "defer body.Close()");
    body = "body";
  }
  const lines = [
    ...before,
    `req, err := http.NewRequest(${q(x.method)}, ${q(x.url)}, ${body})`,
    "if err != nil {", "\tpanic(err)", "}",
    ...x.headers.map(([k, v]) => `req.Header.Set(${q(k)}, ${q(v)})`),
    ...(x.basic ? [`req.SetBasicAuth(${q(x.basic[0])}, ${q(x.basic[1])})`] : []),
    ...after,
    "res, err := http.DefaultClient.Do(req)",
    "if err != nil {", "\tpanic(err)", "}",
    "defer res.Body.Close()",
    "out, _ := io.ReadAll(res.Body)",
    "fmt.Println(res.Status, string(out))",
  ];
  const sorted = [...imports].sort().map((i) => `\t"${i}"`);
  return ["package main", "", "import (", ...sorted, ")", "", "func main() {", ...lines.map((l) => (l ? `\t${l}` : "")), "}"].join("\n");
}

/** AC4: the four samples of a request. */
export function codeSamples(r: ReqData): CodeSamples {
  const x = shapeOf(r);
  return { curl: curl(x), javascript: javascript(x), python: python(x), go: go(x) };
}
