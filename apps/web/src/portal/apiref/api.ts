// US-H2.3: the API Reference endpoints as the portal calls them. The pages are built on the server from the stored
// OpenAPI document (packages/openapi/src/reference.ts); these types are what it answers. Each function names its endpoint.
import { colUrl, enc, send } from "../../api";
import type { Audience } from "../api";

export interface SchemaNode {
  name?: string;
  type: string;
  /** the type as a reader sees it: "Cart", "array of Item", "one of Card, BankTransfer" */
  label: string;
  ref?: string;
  title?: string;
  description?: string;
  required?: boolean;
  nullable?: boolean;
  format?: string;
  enum?: unknown[];
  default?: unknown;
  example?: unknown;
  constraints?: string[];
  readOnly?: boolean;
  writeOnly?: boolean;
  deprecated?: boolean;
  properties?: SchemaNode[];
  additional?: SchemaNode;
  items?: SchemaNode;
  oneOf?: SchemaNode[];
  anyOf?: SchemaNode[];
  circular?: boolean;
}
export type ParamIn = "path" | "query" | "header" | "cookie";
export interface ParamDoc { name: string; in: string; required: boolean; description?: string; deprecated?: boolean; schema: SchemaNode }
export interface BodyDoc { contentType: string; contentTypes: string[]; required: boolean; description?: string; schema?: SchemaNode; example?: unknown }
export interface ResponseDoc { status: string; description: string; contentType?: string; schema?: SchemaNode; example?: unknown }
export interface AuthDoc { scheme: string; type: string; in: string; name: string; description?: string }
export interface AuthUse extends AuthDoc { required: boolean; scopes?: string[] }
export interface AuthScheme extends AuthDoc { default: boolean }
export interface CodeSamples { curl: string; javascript: string; python: string; go: string }
export interface ApiOverview {
  title: string;
  version: string;
  spec: string;
  description?: string;
  servers: { url: string; description?: string }[];
  auth: AuthScheme[];
  errors: { status: string; description: string; endpoints: number }[];
  endpoints: number;
}
export interface EndpointPage {
  id: string;
  key: string;
  method: string;
  path: string;
  name: string;
  operationId?: string;
  description?: string;
  deprecated?: boolean;
  folder: string[];
  /** the base URLs it is called on: its own servers, its path's, else the document's */
  servers: { url: string; description?: string }[];
  authorizations: AuthUse[];
  parameters: Record<ParamIn, ParamDoc[]>;
  body?: BodyDoc;
  responses: ResponseDoc[];
  samples: CodeSamples;
}
export interface RefEndpoint { kind: "endpoint"; id: string; method: string; path: string; name: string; deprecated?: boolean }
export interface RefGroup { kind: "group"; name: string; path: string; count: number; children: RefNode[] }
export type RefNode = RefGroup | RefEndpoint;

/** An API of the picker: a collection with an OpenAPI document. category null: none set. */
export interface ApiListed { workspace: string; collection: string; title: string; version: string; spec: string; category: string | null; syncedAt: string }
export interface ApiInfo extends ApiListed { document: string; source: string | null }
export type ApiPageContent = ({ kind: "overview" } & ApiOverview) | ({ kind: "endpoint"; notebook: string | null } & EndpointPage);
/** US-H5.2/AC5: the API's effective audience, then the tag folders (by path) and endpoints (by id) not read by members. */
export interface RefMarks { api: Audience; tags: Record<string, Audience>; ops: Record<string, Audience> }
export interface ApiPage { api: ApiInfo; tree: RefNode[]; page: ApiPageContent; markdown: string; audiences?: RefMarks }

// API-APIREF-LIST — the APIs of the caller's workspaces, by category (none last), then title
export async function listApis(): Promise<ApiListed[]> {
  return ((await (await send("GET", "/api/apiref")).json()) as { apis: ApiListed[] }).apis;
}

// API-APIREF-GET — endpoint "METHOD /path": that endpoint's page; none: the API's overview
export async function getApiPage(ws: string, col: string, endpoint?: string): Promise<ApiPage> {
  const q = endpoint ? `?endpoint=${enc(endpoint)}` : "";
  return (await send("GET", `${colUrl(ws, col)}/apiref${q}`)).json() as Promise<ApiPage>;
}

// API-APIREF-SPEC — the stored OpenAPI document, as it was imported (a download link)
export const specUrl = (ws: string, col: string): string => `${colUrl(ws, col)}/apiref/openapi`;

/** SCR-APIREF-OVERVIEW of a collection's API. */
export const apiUrl = (ws: string, col: string): string => `/w/${enc(ws)}/c/${enc(col)}/api`;
/** SCR-APIREF-ENDPOINT: `/w/<ws>/c/<col>/api/<METHOD>/<path>`, each path segment encoded. */
export const endpointUrl = (ws: string, col: string, method: string, path: string): string =>
  `${apiUrl(ws, col)}/${method.toUpperCase()}${path.split("/").map(enc).join("/")}`;

/** The route's `*` ("POST/v1/carts") as a method and a path; undefined when it is empty. */
export function endpointOfRest(rest: string): { method: string; path: string } | undefined {
  const r = rest.replace(/^\/+/, "");
  if (!r) return undefined;
  const slash = r.indexOf("/");
  const method = (slash < 0 ? r : r.slice(0, slash)).toUpperCase();
  return { method, path: slash < 0 ? "/" : r.slice(slash) };
}

/** A notebook URL's path as the OpenAPI document writes it: /v1/carts/{{cartId}} → /v1/carts/{cartId}. */
export const openApiPath = (path: string): string => path.replace(/\{\{\s*([^}]+?)\s*\}\}/g, "{$1}");

/** A category as the picker shows it: "Payments/Cards" → "Payments › Cards" (categories nest: spec Decisions). */
export const categoryLabel = (category: string | null): string =>
  category ? category.split("/").map((s) => s.trim()).filter(Boolean).join(" › ") : "Other";

/** The picker's groups, in the order the hub sorted the APIs (by category, none last). */
export function byCategory<T extends { category: string | null }>(apis: T[]): { category: string | null; label: string; apis: T[] }[] {
  const out: { category: string | null; label: string; apis: T[] }[] = [];
  for (const a of apis) {
    const last = out[out.length - 1];
    if (last && last.category === a.category) last.apis.push(a);
    else out.push({ category: a.category, label: categoryLabel(a.category), apis: [a] });
  }
  return out;
}

/** Whether the group holds the endpoint `id`, at any depth. */
export const holds = (g: RefGroup, id: string): boolean =>
  g.children.some((c) => (c.kind === "endpoint" ? c.id === id : holds(c, id)));
