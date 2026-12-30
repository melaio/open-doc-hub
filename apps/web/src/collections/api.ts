// US-H2.2: a collection's OpenAPI import, as SCR-COLLECTION-IMPORT-OPENAPI calls it.
import { colUrl, send } from "../api";

export type OpState = "new" | "changed" | "removed" | "unchanged";
/** A URL the hub fetches, or the text of an uploaded file or of pasted text. */
export interface OpenApiSource { url?: string; text?: string }
export interface PreviewOp { key: string; state: OpState; method: string; path: string; name: string; folder: string; file: string; gone?: boolean }
/** category (US-H2.3/AC1): where the API picker lists the API; null or absent: none. */
export interface SyncRecord { document: string; source: string | null; syncedAt: string; title: string; version: string; spec: string; category?: string | null }
export interface OpenApiPreview {
  api: { title: string; version: string; spec: string; operations: number; servers: number };
  operations: PreviewOp[];
  counts: Record<OpState, number>;
  synced: SyncRecord | null;
}
export interface OpenApiApplied { created: number; updated: number; deleted: number; kept: number; unchanged: number; synced: SyncRecord }

// API-OPENAPI-PREVIEW
export async function previewOpenApi(ws: string, col: string, source: OpenApiSource): Promise<OpenApiPreview> {
  return (await send("POST", `${colUrl(ws, col)}/openapi/preview`, { json: source })).json() as Promise<OpenApiPreview>;
}

// API-OPENAPI-APPLY — remove: the keys of the removed operations ticked for deletion; category (US-H2.3/AC1): the API
// picker's category, "" clears it, undefined (not sent) keeps the collection's own
export async function applyOpenApi(ws: string, col: string, source: OpenApiSource, remove: string[], category?: string): Promise<OpenApiApplied> {
  const body = { ...source, remove, ...(category !== undefined ? { category } : {}) };
  return (await send("POST", `${colUrl(ws, col)}/openapi/apply`, { json: body })).json() as Promise<OpenApiApplied>;
}
