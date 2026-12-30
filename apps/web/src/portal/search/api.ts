// SCR-DOC-SEARCH's endpoints as the docs portal calls them (US-H2.5). Each function names the endpoint it calls.
import { send } from "../../api";

export type SearchScope = "all" | "guides" | "api" | "collections";
export type SearchKind = "guide" | "endpoint" | "notebook";

export interface SearchPreview {
  text?: string;
  method?: string;
  path?: string;
  parameters?: { name: string; in: string; required: boolean }[];
  responses?: { status: string; description: string }[];
}

export interface SearchHit {
  id: string;
  kind: SearchKind;
  workspace: string;
  title: string;
  titleHtml: string;
  snippet: string;
  snippetHtml: string;
  breadcrumb: string;
  breadcrumbHtml: string;
  url: string;
  collection?: string;
  file?: string;
  section?: string;
  method?: string;
  path?: string;
  preview?: SearchPreview;
}

export interface SearchGroup { kind: SearchKind; label: string; count: number; hits: SearchHit[] }

export interface SearchAnswer {
  query: string;
  scope: SearchScope;
  terms: string[];
  total: number;
  groups: SearchGroup[];
  suggestion?: string;
  tookMs: number;
}

// API-SEARCH-QUERY — ?q=&scope=all|guides|api|collections&ws=<workspace>
export async function searchDocs(q: string, opts: { scope?: SearchScope; ws?: string } = {}): Promise<SearchAnswer> {
  const params = new URLSearchParams({ q });
  if (opts.scope && opts.scope !== "all") params.set("scope", opts.scope);
  if (opts.ws) params.set("ws", opts.ws);
  return (await send("GET", `/api/search?${params.toString()}`)).json() as Promise<SearchAnswer>;
}
