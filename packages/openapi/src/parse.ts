// US-H2.2/AC1, AC6: an OpenAPI 3.0 / 3.1 or Swagger 2.0 document, as JSON or YAML, parsed and validated. A failure is an
// OpenApiError that says where (a JSON pointer into the document, or the line of a syntax error) and what the parser found.
import SwaggerParser from "@apidevtools/swagger-parser";
import { parse as parseYaml } from "yaml";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type J = any;

/** The largest document the hub reads (spec H2, NFR "Safety"). */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/** A document that can't be imported: `path` is where (`/` for the whole document), the message what is wrong. */
export class OpenApiError extends Error {
  override name = "OpenApiError";
  constructor(readonly path: string, message: string) {
    super(message);
  }
}

export interface ApiDocument {
  /** the document as parsed, its $refs kept */
  doc: J;
  /** the text it was read from, unchanged */
  text: string;
  format: "json" | "yaml";
  /** "OpenAPI 3.1.0", "Swagger 2.0" */
  spec: string;
  title: string;
  version: string;
}

export const isObj = (v: unknown): v is Record<string, J> => !!v && typeof v === "object" && !Array.isArray(v);
export const str = (v: unknown): string => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** "3.0.3", "3.1.0", "2.0"; undefined when it's neither OpenAPI 3 nor Swagger 2. */
export function openApiVersion(j: J): string | undefined {
  if (!isObj(j)) return undefined;
  if (j.openapi != null && /^3(\.|$)/.test(String(j.openapi))) return String(j.openapi);
  if (j.swagger != null && /^2(\.0)?$/.test(String(j.swagger))) return "2.0";
  return undefined;
}

/**
 * No $ref outside the document is followed: parsing reads no file and fetches no URL, so a document a user sends can't
 * reach the hub's disk or network (spec H2, NFR "Safety").
 */
const PARSER_OPTIONS = { resolve: { external: false, file: false, http: false }, dereference: { circular: true } };

function yamlOf(body: string): J {
  try {
    return parseYaml(body, { maxAliasCount: 100 }) as J;
  } catch (e) {
    const at = (e as { linePos?: { line: number; col: number }[] }).linePos?.[0];
    throw new OpenApiError(at ? `line ${at.line}, column ${at.col}` : "/", `not valid YAML: ${messageOf(e)}`);
  }
}

/** JSON when it starts like JSON (YAML when only YAML reads it: `{a: 1}`), else YAML. */
function syntax(text: string): { doc: J; format: "json" | "yaml" } {
  const body = text.replace(/^\uFEFF/, "");
  if (/^\s*[{[]/.test(body)) {
    try {
      return { doc: JSON.parse(body) as J, format: "json" };
    } catch (e) {
      try {
        return { doc: parseYaml(body, { maxAliasCount: 100 }) as J, format: "yaml" };
      } catch {
        throw new OpenApiError("/", `not valid JSON: ${messageOf(e)}`);
      }
    }
  }
  return { doc: yamlOf(body), format: "yaml" };
}

interface Detail { instancePath?: string; message?: string; params?: { additionalProperty?: string; missingProperty?: string } }

/** The validator's finding: its deepest schema error, else the path its message names. */
function invalid(e: unknown): OpenApiError {
  const err = (typeof e === "object" && e ? e : {}) as { message?: unknown; details?: unknown };
  const text = String(err.message ?? e).split("\n").map((l) => l.trim()).filter(Boolean).join(" ");
  const details = (Array.isArray(err.details) ? err.details : []) as Detail[];
  const deepest = details
    .filter((d) => isObj(d) && typeof d.message === "string")
    .sort((a, b) => (b.instancePath ?? "").length - (a.instancePath ?? "").length)[0];
  if (deepest?.message) {
    const extra = deepest.params?.additionalProperty ?? deepest.params?.missingProperty;
    return new OpenApiError(deepest.instancePath || "/", extra && !deepest.message.includes(extra) ? `${deepest.message} (${extra})` : deepest.message);
  }
  const at = /#(\/\S*)/.exec(text) ?? /(?:^|\s)(\/(?:paths|components|definitions|parameters|responses|info|servers|tags|webhooks|security)\S*)/.exec(text);
  return new OpenApiError(at?.[1]?.replace(/[.,:;]+$/, "") || "/", text || "not a valid OpenAPI document");
}

/** AC1, AC6: the document in `text` (JSON or YAML), validated against its version's schema; else an OpenApiError. */
export async function parseDocument(text: string): Promise<ApiDocument> {
  if (Buffer.byteLength(text, "utf8") > MAX_DOCUMENT_BYTES) throw new OpenApiError("/", "an OpenAPI document is at most 10 MB");
  const { doc, format } = syntax(text);
  const version = openApiVersion(doc);
  if (!version) {
    const path = isObj(doc) && doc.openapi != null ? "/openapi" : isObj(doc) && doc.swagger != null ? "/swagger" : "/";
    throw new OpenApiError(path, "not an OpenAPI 3.0, 3.1 or Swagger 2.0 document: it needs openapi: 3.x or swagger: \"2.0\"");
  }
  try {
    await SwaggerParser.validate(structuredClone(doc), PARSER_OPTIONS as never);
  } catch (e) {
    throw invalid(e);
  }
  return {
    doc,
    text,
    format,
    spec: version === "2.0" ? "Swagger 2.0" : `OpenAPI ${version}`,
    title: str(doc.info?.title).trim() || "API",
    version: str(doc.info?.version).trim(),
  };
}
