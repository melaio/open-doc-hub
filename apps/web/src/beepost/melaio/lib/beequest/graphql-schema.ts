// GraphQL schema tooling shared by the request editor and its regression tests.
import {
  buildClientSchema, getIntrospectionQuery, getNamedType, GraphQLError,
  isEnumType, isInputObjectType, isInterfaceType, isListType, isNonNullType,
  isObjectType, isUnionType, Kind, Lexer, parse, Source, TokenKind,
  TypeInfo, validate, visit, visitWithTypeInfo,
  type DocumentNode, type GraphQLInputType, type GraphQLSchema, type IntrospectionQuery,
} from "graphql";
import type { BeeResponse, BeeSendReq } from "../types";
import { toSend, type ReqData, type Scope } from "./model";

/** Replace the document, not the request's auth, parameters or transport settings.
 * Introspection never depends on whether the user's current query is valid. */
export function graphqlSchemaRequest(request: ReqData, scope: Scope): BeeSendReq {
  const missing = new Set<string>();
  const q = toSend({
    ...request, method: "POST", proto: undefined, stream: undefined, grpc: undefined,
    headers: request.headers.filter((h) => h.key.trim().toLowerCase() !== "content-type"),
    body: {
      mode: "json", form: [],
      text: JSON.stringify({ query: getIntrospectionQuery(), operationName: "IntrospectionQuery" }),
    },
  }, scope, missing);
  if (missing.size) throw new Error("Resolve the request's URL, header and auth variables before fetching its schema.");
  let url: URL;
  try { url = new URL(q.url); } catch { throw new Error("Enter an absolute GraphQL endpoint URL."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("GraphQL introspection needs an HTTP or HTTPS URL.");
  return {
    ...q, noHistory: true,
    // A templated header name may become Content-Type only after variable resolution.
    headers: [...(q.headers ?? []).filter((h) => h.name.trim().toLowerCase() !== "content-type"), { name: "Content-Type", value: "application/json" }],
    secrets: [...new Set([...(scope.secrets ?? []), ...(q.secrets ?? [])])],
  };
}

type Send = (request: BeeSendReq, signal?: AbortSignal) => Promise<BeeResponse>;

/** Bounded session cache. Only schemas are retained; credentials and response bodies are not.
 * A failed refresh keeps the previous schema, and an older response cannot replace a newer one. */
export class GraphQLSchemaCache {
  private entries = new Map<string, GraphQLSchema>();
  private pending = new Map<string, symbol>();

  get(url: string): GraphQLSchema | undefined {
    const schema = this.entries.get(url);
    if (schema) { this.entries.delete(url); this.entries.set(url, schema); }
    return schema;
  }

  async fetch(request: BeeSendReq, send: Send, signal?: AbortSignal, refresh = false): Promise<GraphQLSchema> {
    const cancelled = () => { if (signal?.aborted) throw new Error("Schema fetch cancelled."); };
    cancelled();
    const cached = this.get(request.url);
    if (cached && !refresh) return cached;
    const ticket = Symbol();
    this.pending.set(request.url, ticket);
    try {
      const response = await send({ ...request, noHistory: true }, signal);
      cancelled();
      if (response.error) throw new Error(response.error);
      if (response.status < 200 || response.status >= 300) throw new Error(`Schema fetch failed (HTTP ${response.status}).`);
      if (response.base64 || response.truncated) throw new Error("Schema response is binary or truncated.");
      let result: { data?: IntrospectionQuery; errors?: { message?: string }[] };
      try { result = JSON.parse(response.body); } catch { throw new Error("Schema response is not valid JSON."); }
      if (result?.errors?.length) throw new Error(result.errors.map((e) => e.message || "Introspection failed").join("\n"));
      let schema: GraphQLSchema;
      try { schema = buildClientSchema(result?.data as IntrospectionQuery); }
      catch { throw new Error("Schema response does not contain a valid introspection result."); }
      if (this.pending.get(request.url) === ticket) {
        this.entries.delete(request.url);
        this.entries.set(request.url, schema);
        while (this.entries.size > 24) this.entries.delete(this.entries.keys().next().value!);
      }
      return schema;
    } finally {
      if (this.pending.get(request.url) === ticket) this.pending.delete(request.url);
    }
  }
}

export const graphqlSchemas = new GraphQLSchemaCache();

export interface GraphQLDiagnostic {
  from: number; to: number; line: number; column: number; message: string;
}

/** Use name locations for invalid fields and arguments, rather than marking a whole selection. */
export function graphqlDiagnostics(schema: GraphQLSchema, text: string): GraphQLDiagnostic[] {
  let errors: readonly GraphQLError[];
  try { errors = validate(schema, parse(text)); }
  catch (e) {
    if (!(e instanceof GraphQLError)) throw e;
    errors = [e];
  }
  return errors.map((error) => {
    const node = error.nodes?.[0];
    const loc = node?.kind === Kind.FIELD || node?.kind === Kind.ARGUMENT || node?.kind === Kind.OBJECT_FIELD ? node.name.loc : node?.loc;
    const from = Math.min(text.length, loc?.start ?? error.positions?.[0] ?? 0);
    const to = Math.min(text.length, Math.max(from + 1, loc?.end ?? from + 1));
    const lines = text.slice(0, from).split("\n");
    return { from, to, line: lines.length, column: lines[lines.length - 1].length + 1, message: error.message };
  });
}

export interface GraphQLHint { name: string; detail: string; description?: string; insert: string }

function inputExample(type: GraphQLInputType, depth = 0): string {
  if (depth > 6) return "null";
  if (isNonNullType(type)) return inputExample(type.ofType, depth + 1);
  if (isListType(type)) return "[]";
  const named = getNamedType(type);
  if (isEnumType(named)) return named.getValues()[0]?.name ?? "null";
  if (isInputObjectType(named)) {
    const fields = Object.values(named.getFields());
    const required = fields.filter((f) => isNonNullType(f.type) && f.defaultValue === undefined);
    // GraphQL input-object literals need at least one field, even if all fields are optional.
    const example = required.length ? required : fields.slice(0, 1);
    return `{ ${example.map((f) => `${f.name}: ${inputExample(f.type, depth + 1)}`).join(", ")} }`;
  }
  if (named.name === "Int" || named.name === "Float") return "0";
  if (named.name === "Boolean") return "false";
  return '""';
}

/** The explorer includes output types, inputs, enums and scalars, without introspection internals. */
export function graphqlTypes(schema: GraphQLSchema, search = "") {
  const q = search.trim().toLowerCase();
  return Object.values(schema.getTypeMap()).filter((t) => !t.name.startsWith("__") && (!q || `${t.name} ${t.description ?? ""}`.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Insertion supplies required arguments and a minimal selection for composite results. */
export function graphqlFields(schema: GraphQLSchema, typeName: string): GraphQLHint[] {
  const type = schema.getType(typeName);
  const typename: GraphQLHint = { name: "__typename", detail: "String!", insert: "__typename" };
  if (isUnionType(type)) return [typename];
  if (isObjectType(type) || isInterfaceType(type)) {
    return [...Object.values(type.getFields()).map((field): GraphQLHint => {
      const required = field.args.filter((a) => isNonNullType(a.type) && a.defaultValue === undefined);
      const args = required.length ? `(${required.map((a) => `${a.name}: ${inputExample(a.type)}`).join(", ")})` : "";
      const named = getNamedType(field.type);
      const selection = isObjectType(named) || isInterfaceType(named) || isUnionType(named) ? " { __typename }" : "";
      return {
        name: field.name, description: field.description ?? undefined,
        detail: `${field.args.length ? `(${field.args.map((a) => `${a.name}: ${a.type}`).join(", ")}) ` : ""}${field.type}`,
        insert: field.name + args + selection,
      };
    }), typename];
  }
  if (isInputObjectType(type)) return Object.values(type.getFields()).map((field) => ({
    name: field.name, description: field.description ?? undefined, detail: String(field.type), insert: `${field.name}: ${inputExample(field.type)}`,
  }));
  if (isEnumType(type)) return type.getValues().map((v) => ({ name: v.name, description: v.description ?? undefined, detail: "enum value", insert: v.name }));
  return [];
}

export interface GraphQLCompletion {
  from: number; parent: string; kind: "field" | "argument" | "input"; options: GraphQLHint[];
}

/** Parse only the prefix at the caret, replacing the partial name and closing open delimiters.
 * The real document stays untouched. Lexer tokens keep strings and comments out of this recovery. */
export function graphqlCompletion(schema: GraphQLSchema, text: string, pos: number): GraphQLCompletion | null {
  const before = text.slice(0, pos);
  const word = /[_A-Za-z][_0-9A-Za-z]*$/.exec(before)?.[0] ?? "";
  const from = pos - word.length;
  const empty = !before.trim();
  if (empty && text.trim()) return null;
  const marker = "__melaioCompletion";
  const probe = (empty ? "{ " : before.slice(0, from)) + marker;
  const close: Record<string, string> = { "{": "}", "(": ")", "[": "]" };
  const stack: string[] = [];
  try {
    const lexer = new Lexer(new Source(probe));
    for (let token = lexer.advance(); token.kind !== TokenKind.EOF; token = lexer.advance()) {
      if (close[token.kind]) stack.push(close[token.kind]);
      else if (["}", ")", "]"].includes(token.kind) && stack.pop() !== token.kind) return null;
    }
  } catch { return null; }
  const suffix = stack.reverse().join("");
  let doc: DocumentNode | undefined;
  for (const extra of ["", ": null"]) {
    try { doc = parse(probe + extra + suffix); break; } catch { /* try an argument or input-field name */ }
  }
  if (!doc) return null;
  const info = new TypeInfo(schema);
  let result: GraphQLCompletion | null = null;
  visit(doc, visitWithTypeInfo(info, {
    Field(node) {
      if (node.name.value !== marker) return;
      const parent = info.getParentType();
      if (!parent) return;
      const options = graphqlFields(schema, parent.name).map((h) => empty ? { ...h, insert: `{ ${h.insert} }` } : h);
      result = { from, parent: parent.name, kind: "field", options };
    },
    Argument(node) {
      if (node.name.value !== marker) return;
      const field = info.getFieldDef();
      if (!field) return;
      result = { from, parent: field.name, kind: "argument", options: field.args.map((arg) => ({
        name: arg.name, detail: String(arg.type), description: arg.description ?? undefined,
        insert: `${arg.name}: ${inputExample(arg.type)}`,
      })) };
    },
    ObjectField(node) {
      if (node.name.value !== marker) return;
      const input = info.getParentInputType();
      const parent = input && getNamedType(input);
      if (parent && isInputObjectType(parent)) result = { from, parent: parent.name, kind: "input", options: graphqlFields(schema, parent.name) };
    },
  }));
  return result;
}
