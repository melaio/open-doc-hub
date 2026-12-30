// OpenAPI import endpoints (US-H2.2). Only workspace editors and owners preview or apply (auth/roles.ts, AC7). The body
// is JSON: { url } (the hub fetches it through the SSRF guard) or { text } (an uploaded file's text or pasted text).
import type { FastifyPluginAsync } from "fastify";
import { MAX_DOCUMENT_BYTES } from "@beepost-hub/openapi";
import { principalOf } from "../auth/hook";
import type { SearchService } from "../search";
import type { OpenApiSync } from "../storage/openapi";

type At = { ws: string; col: string };

/** A 10 MB document sent as a JSON string, with room for its escaping. */
const BODY_LIMIT = 2 * MAX_DOCUMENT_BYTES + 64 * 1024;
const bodyOf = (body: unknown): Record<string, unknown> => (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;

export const openapiRoutes: FastifyPluginAsync<{ sync: OpenApiSync; search: SearchService }> = async (app, { sync, search }) => {
  const base = "/api/workspaces/:ws/collections/:col/openapi";

  // API-OPENAPI-PREVIEW — { url } or { text }: the API's name, version, operation and server counts, and each operation
  // as new, changed, removed or unchanged compared with the collection; nothing is written (AC2)
  app.post<{ Params: At }>(`${base}/preview`, { bodyLimit: BODY_LIMIT, config: { apiId: "API-OPENAPI-PREVIEW" } }, async (req) =>
    sync.preview(req.params.ws, req.params.col, bodyOf(req.body)));

  // API-OPENAPI-APPLY — { url } or { text }, remove?: [operation keys ticked in the preview]: writes the notebooks, the
  // document and the collection's sync record (AC3-AC6)
  app.post<{ Params: At }>(`${base}/apply`, { bodyLimit: BODY_LIMIT, config: { apiId: "API-OPENAPI-APPLY" } }, async (req) => {
    const applied = await sync.apply(req.params.ws, req.params.col, bodyOf(req.body), principalOf(req).user.id);
    // US-H2.5/AC8: the document's endpoints and the notebooks it wrote are searchable at once.
    await search.collection(req.params.ws, req.params.col).catch(() => undefined);
    return applied;
  });
};
