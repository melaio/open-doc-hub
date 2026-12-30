// The MCP tools that import an OpenAPI document into a collection and re-sync it (US-H4.7), through the service of the
// HTTP routes: the same SSRF guard and 10 MB limit for a URL (AC4), the same merge with the notebooks' docs and tests (AC3).
import { z } from "zod";
import type { SearchService } from "../../search";
import type { OpenApiSync } from "../../storage/openapi";
import { tool, type Tool } from "../tools";

export interface OpenApiDeps { sync: OpenApiSync; search: SearchService }

const DOCUMENT = {
  collection: z.string().describe("The collection's name, from list_collections; create_collection makes a new one"),
  url: z.string().optional().describe("The document's http or https URL, which the hub fetches, 10 MB at most; send url or text, not both"),
  text: z.string().optional().describe("The document itself, as JSON or YAML; send one over about 2 MB by url"),
};
const FORMATS = "OpenAPI 3.0, 3.1 or Swagger 2.0";
const BLOCKED = "An error with \"blocked:\" means the hub's administrator doesn't allow that address: trying again doesn't change it.";

export function openapiTools({ sync, search }: OpenApiDeps): Tool[] {
  return [
    tool({
      name: "openapi_preview",
      description: `Compares an API document (${FORMATS}) with a collection and writes nothing (API-OPENAPI-PREVIEW). Returns the API's name and version, and the operations openapi_apply would add (state new), change (changed) or find gone from the document (removed), each with its key and notebook file; unchanged ones are only counted. synced is the last import, with its source URL. ${BLOCKED}`,
      apiId: "API-OPENAPI-PREVIEW",
      input: DOCUMENT,
      target: (a) => a.collection,
      handler: async ({ collection, ...body }, { ws }) => {
        const { operations, ...preview } = await sync.preview(ws, collection, body);
        return { ...preview, operations: operations.filter((o) => o.state !== "unchanged") };
      },
    }),
    tool({
      name: "openapi_apply",
      description: `Imports an API document (${FORMATS}) into a collection, or re-syncs it (API-OPENAPI-APPLY): one request notebook per operation, and the API Reference. Call openapi_preview with the same document first. The docs and tests written in the notebooks are kept. Nothing is removed unless its key is in remove: a notebook whose operation left the document is kept and marked as not in the API. ${BLOCKED}`,
      apiId: "API-OPENAPI-APPLY",
      input: {
        ...DOCUMENT,
        remove: z.array(z.string()).optional().describe("The keys of operations openapi_preview showed as removed whose notebooks to delete for good, not to the trash; ask the user first"),
      },
      target: (a) => a.collection,
      handler: async ({ collection, ...body }, { ws, principal }) => {
        const applied = await sync.apply(ws, collection, body, principal.user.id);
        // As on the route: an import never fails because the index did.
        await search.collection(ws, collection).catch(() => undefined);
        return applied;
      },
    }),
  ];
}
