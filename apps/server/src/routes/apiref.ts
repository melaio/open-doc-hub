// API Reference endpoints (US-H2.3). The pages are built on the server from the collection's stored OpenAPI document
// (packages/openapi), never from its notebooks (AC7); the picker lists the APIs of the caller's workspaces only (AC1).
// Access: auth/roles.ts (the list for any signed-in caller, the pages and the document for viewers and up).
import type { FastifyPluginAsync } from "fastify";
import { principalOf, sharedWith, sightOf } from "../auth/hook";
import type { AuthService } from "../auth/service";
import type { ApiRefStore } from "../storage/apiref";
import type { AudienceStore } from "../storage/audience";
import type { HubStore } from "../storage/store";

type At = { ws: string; col: string };
const first = (v: unknown): string | undefined => (Array.isArray(v) ? first(v[0]) : typeof v === "string" ? v : undefined);

export const apirefRoutes: FastifyPluginAsync<{ apiref: ApiRefStore; store: HubStore; auth: AuthService; audiences?: AudienceStore }> = async (app, { apiref, store, auth, audiences }) => {
  // API-APIREF-LIST — the APIs of the caller's workspaces (as API-WORKSPACE-LIST shows them), each with its category,
  // version and sync time: the API picker (AC1). US-H5.3/AC1: a session also gets the APIs shared with it, those of
  // which it reads at least one endpoint; H13: a shared-only token those of its workspace.
  app.get("/api/apiref", { config: { apiId: "API-APIREF-LIST" } }, async (req) => {
    const who = principalOf(req);
    const visible = await auth.visibleWorkspaces(who);
    const all = (await store.listWorkspaces()).map((w) => w.name);
    const names = all.filter((n) => !visible || visible.has(n));
    if (!visible || !audiences) return { apis: await apiref.list(names) };
    const read = await sharedWith(who, auth, audiences);
    const shared = all.filter((n) => read.has(n) && !visible.has(n));
    const sights = new Map(await Promise.all(shared.map(async (ws) => [ws, await audiences.readerSight(who.user.id, ws)] as const)));
    const apis = [];
    for (const a of await apiref.list([...names, ...shared])) {
      const sight = sights.get(a.workspace);
      if (visible.has(a.workspace) || (sight && (await audiences.visibleOps(a.workspace, a.collection, sight).catch(() => new Set())).size)) apis.push(a);
    }
    return { apis };
  });

  // API-APIREF-GET — ?endpoint=METHOD /path: that endpoint's page and its request notebook (AC3-AC5), else the API's
  // overview (AC2); with the sidebar tree, the document's sync time (AC6) and the page as Markdown. From the stored
  // document only (AC7). US-H5.2/AC5: with the audiences the sidebar marks. US-H5.3/AC1: a group reader's pages come
  // from the document reduced to the endpoints they read (a hidden one is a missing one), without the notebook.
  app.get<{ Params: At; Querystring: Record<string, unknown> }>("/api/workspaces/:ws/collections/:col/apiref", { config: { apiId: "API-APIREF-GET" } }, async (req) => {
    const { ws, col } = req.params;
    const sight = sightOf(req);
    const keep = audiences ? await audiences.apiKeep(ws, col, sight) : undefined;
    const page = await apiref.page(ws, col, first(req.query.endpoint), keep);
    const shown = !sight.all && page.page.kind === "endpoint" ? { ...page, page: { ...page.page, notebook: null } } : page;
    return audiences ? { ...shown, audiences: await audiences.refMarks(ws, col, page.tree) } : shown;
  });

  // API-APIREF-SPEC — Download OpenAPI: the stored document's bytes, as they were imported (AC6). US-H5.3/AC1: a group
  // reader gets it reduced to the operations they read.
  app.get<{ Params: At }>("/api/workspaces/:ws/collections/:col/apiref/openapi", { config: { apiId: "API-APIREF-SPEC" } }, async (req, reply) => {
    const { ws, col } = req.params;
    const keep = audiences ? await audiences.apiKeep(ws, col, sightOf(req)) : undefined;
    const doc = keep ? await apiref.restricted(ws, col, keep) : await apiref.document(ws, col);
    return reply.header("content-type", doc.type).header("content-disposition", `attachment; filename="${doc.name}"`).send(doc.bytes);
  });
};
