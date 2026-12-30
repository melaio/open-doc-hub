// US-H2.3: the API Reference pages as Markdown, the text of what the web page shows: the overview, and each endpoint's
// page with its schemas as nested lists and its code samples. The Markdown view (US-H2.4) and the search index
// (US-H2.5) read this text, so the three say the same.
import {
  choiceName, type ApiOverview, type AuthDoc, type AuthUse, type BodyDoc, type EndpointPage, type ParamIn, type RefNode, type ResponseDoc, type SchemaNode,
} from "./reference";
import type { CodeSamples } from "./samples";

const PARAMS: [ParamIn, string][] = [["path", "Path"], ["query", "Query"], ["header", "Header"], ["cookie", "Cookie"]];
const SAMPLES: [keyof CodeSamples, string, string][] = [["curl", "cURL", "bash"], ["javascript", "JavaScript", "javascript"], ["python", "Python", "python"], ["go", "Go", "go"]];

const oneLine = (s: string): string => s.replace(/\s*\n\s*/g, " ").trim();
/** Inline code, whatever backticks it holds. */
function code(v: unknown): string {
  const s = typeof v === "string" ? v : JSON.stringify(v) ?? "";
  return s.includes("`") ? "`` " + s + " ``" : "`" + s + "`";
}
function fence(lang: string, body: string): string[] {
  const mark = body.includes("```") ? "~~~~" : "```";
  return [mark + lang, body, mark];
}
const where = (a: AuthDoc): string => (a.name ? `, in the ${code(a.name)} ${a.in}` : a.in === "connection" ? "" : ` (${a.in})`);
const cell = (s: string): string => oneLine(s).replace(/\|/g, "\\|");

function details(n: SchemaNode, about?: string): string {
  const bits: string[] = [];
  const d = about ?? n.description;
  if (d) bits.push(oneLine(d));
  if (n.enum?.length) bits.push(`Values: ${n.enum.map(code).join(", ")}.`);
  if (n.default !== undefined) bits.push(`Default: ${code(n.default)}.`);
  if (n.example !== undefined && (n.example === null || typeof n.example !== "object")) bits.push(`Example: ${code(n.example)}.`);
  if (n.constraints?.length) bits.push(`${n.constraints.join(", ")}.`);
  return bits.join(" ");
}

function flags(n: SchemaNode, required?: boolean): string {
  const f = [n.label];
  if (required) f.push("**required**");
  if (n.readOnly) f.push("read-only");
  if (n.writeOnly) f.push("write-only");
  if (n.deprecated) f.push("deprecated");
  return f.join(" · ");
}

function item(pad: string, name: string, n: SchemaNode, required?: boolean, about?: string): string {
  const d = details(n, about);
  return `${pad}- ${code(name)} ${flags(n, required)}${d ? ` — ${d}` : ""}`;
}

/** AC3: what a schema holds, as nested list items: an object's fields, an array's item fields, a choice's options. */
export function schemaLines(n: SchemaNode, depth = 0): string[] {
  if (n.circular) return [];
  const pad = "  ".repeat(depth);
  const out: string[] = [];
  for (const p of n.properties ?? []) out.push(item(pad, p.name ?? "", p, p.required), ...schemaLines(p, depth + 1));
  if (n.additional) out.push(`${pad}- *any other key* ${n.additional.label}`, ...schemaLines(n.additional, depth + 1));
  if (n.items) out.push(...schemaLines(n.items, depth));
  const choices: [string, SchemaNode[] | undefined][] = [["one of", n.oneOf], ["any of", n.anyOf]];
  for (const [word, options] of choices) {
    (options ?? []).forEach((c, i) => {
      const d = details(c);
      out.push(`${pad}- Option ${i + 1} (${word}): **${choiceName(c)}**${d ? ` — ${d}` : ""}`, ...schemaLines(c, depth + 1));
    });
  }
  return out;
}

function exampleLines(example: unknown, contentType?: string): string[] {
  if (example === undefined) return [];
  const json = /json/i.test(contentType ?? "") || typeof example !== "string";
  return ["", "Example:", "", ...fence(json ? "json" : "text", json ? JSON.stringify(example, null, 2) : String(example))];
}

function authLine(a: AuthUse): string {
  const scopes = a.scopes?.length ? ` · scopes ${a.scopes.map(code).join(", ")}` : "";
  return `- **${a.scheme}** — ${a.type}${where(a)} · ${a.required ? "**required**" : "optional"}${scopes}${a.description ? `. ${oneLine(a.description)}` : ""}`;
}

function bodyLines(b: BodyDoc): string[] {
  const out = [[code(b.contentType), b.required ? "**required**" : "optional", ...(b.schema ? [b.schema.label] : [])].join(" · ")];
  if (b.description) out.push("", b.description);
  const fields = b.schema ? schemaLines(b.schema) : [];
  if (fields.length) out.push("", ...fields);
  return [...out, ...exampleLines(b.example, b.contentType)];
}

function responseLines(r: ResponseDoc): string[] {
  const out = [r.description || "No description."];
  if (r.contentType) out.push("", [code(r.contentType), ...(r.schema ? [r.schema.label] : [])].join(" · "));
  const fields = r.schema ? schemaLines(r.schema) : [];
  if (fields.length) out.push("", ...fields);
  return [...out, ...exampleLines(r.example, r.contentType)];
}

function treeLines(nodes: RefNode[], depth: number): string[] {
  const pad = "  ".repeat(depth);
  return nodes.flatMap((n) => (n.kind === "group"
    ? [`${pad}- **${n.name}** (${n.count})`, ...treeLines(n.children, depth + 1)]
    : [`${pad}- ${code(`${n.method} ${n.path}`)} ${n.name}${n.deprecated ? " (deprecated)" : ""}`]));
}

/** AC2: SCR-APIREF-OVERVIEW as Markdown. */
export function overviewMarkdown(o: ApiOverview, tree: RefNode[]): string {
  const about = [o.version ? `Version ${code(o.version)}` : "", o.spec, `${o.endpoints} endpoint${o.endpoints === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
  const out = [`# ${o.title}`, "", about];
  if (o.description) out.push("", o.description);
  out.push("", "## Base URLs", "");
  if (o.servers.length) {
    out.push(...o.servers.map((s) => `- ${code(s.url)}${s.description ? ` — ${oneLine(s.description)}` : ""}`));
    out.push("", "Choose one with the `{{baseUrl}}` variable of your environment.");
  } else out.push("The document declares no server: set `{{baseUrl}}` in your environment.");
  out.push("", "## Authentication", "");
  if (o.auth.length) {
    out.push(...o.auth.map((a) => `- **${a.scheme}** — ${a.type}${where(a)}${a.default ? " · used by default" : ""}${a.description ? `. ${oneLine(a.description)}` : ""}`));
  } else out.push("The document declares no authentication.");
  out.push("", "## Errors", "");
  if (o.errors.length) {
    out.push("| Status | Description | Endpoints |", "| --- | --- | --- |", ...o.errors.map((e) => `| ${e.status} | ${cell(e.description) || "—"} | ${e.endpoints} |`));
  } else out.push("The document declares no error responses.");
  out.push("", "## Endpoints", "", ...treeLines(tree, 0));
  return out.join("\n") + "\n";
}

/** AC3, AC4: SCR-APIREF-ENDPOINT as Markdown: Parameters › Path / Query / Header / Cookie / Body, then Responses. */
export function endpointMarkdown(p: EndpointPage): string {
  const out = [`# ${p.name}`, "", code(`${p.method} ${p.path}`)];
  if (p.deprecated) out.push("", "**Deprecated.**");
  if (p.description) out.push("", p.description);
  out.push("", "## Authorizations", "", ...(p.authorizations.length ? p.authorizations.map(authLine) : ["None."]));
  const params = PARAMS.filter(([k]) => p.parameters[k].length);
  if (params.length || p.body) {
    out.push("", "## Parameters");
    for (const [k, title] of params) {
      out.push("", `### ${title}`, "");
      for (const q of p.parameters[k]) out.push(item("", q.name, q.schema, q.required, q.description), ...schemaLines(q.schema, 1));
    }
    if (p.body) out.push("", "### Body", "", ...bodyLines(p.body));
  }
  out.push("", "## Responses");
  for (const r of p.responses) out.push("", `### ${r.status}`, "", ...responseLines(r));
  out.push("", "## Code samples");
  for (const [k, title, lang] of SAMPLES) out.push("", `### ${title}`, "", ...fence(lang, p.samples[k]));
  return out.join("\n") + "\n";
}
