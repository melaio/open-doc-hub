// The trash (US-H3.2): trashed workspaces and collections, for the owners of their workspace and org admins. A trashed
// workspace has no name in URLs any more, so these routes are keyed by the item's id; anyone else gets 404. US-H4.6:
// trashed notebooks and guides too, for the workspace's editors as well; only an owner deletes one forever.
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { EnvSetup } from "../auth/envsetup";
import { principalOf } from "../auth/hook";
import type { AuthService, Principal } from "../auth/service";
import { HubError } from "../storage/errors";
import { publicItem, type HubStore, type TrashEntry } from "../storage/store";
import { restoreGuide, type GuideTrashDeps } from "./guides";

type AtItem = { id: string };
type Options = GuideTrashDeps & { store: HubStore; auth: AuthService; envSetup: EnvSetup };

export const trashRoutes: FastifyPluginAsync<Options> = async (app, { store, auth, search, envSetup, guides, audiences, slugs }) => {
  const isFile = (e: TrashEntry): boolean => e.kind === "notebook" || e.kind === "guide";
  /** US-H4.6/AC3: editors and owners see notebooks and guides; only owners see workspaces and collections. */
  const sees = (who: Principal, e: TrashEntry): Promise<boolean> =>
    isFile(e) ? auth.editsWorkspaceId(who, e.workspaceId) : auth.ownsWorkspaceId(who, e.workspaceId);

  /** The item, when the caller may see it; else 404, as for an item that doesn't exist. */
  async function allowed(req: FastifyRequest, id: string): Promise<TrashEntry> {
    const e = await store.trashEntry(id);
    if (!e || !(await sees(principalOf(req), e))) throw new HubError(404, `no trashed item ${id}`);
    return e;
  }

  // API-TRASH-LIST — each item with its deletion time and purge date (AC3); a notebook or guide also with its path, who
  // deleted it, and canPurge: whether the caller may delete it forever (US-H4.6/AC3)
  app.get("/api/trash", { config: { apiId: "API-TRASH-LIST" } }, async (req) => {
    const who = principalOf(req);
    const items = [];
    for (const e of await store.listTrash()) {
      if (!(await sees(who, e))) continue;
      items.push(isFile(e) ? { ...publicItem(e), canPurge: await auth.ownsWorkspaceId(who, e.workspaceId) } : publicItem(e));
    }
    return { items };
  });

  // API-TRASH-RESTORE — { name? }: back with its notebooks and secrets; a taken name answers 409 with `name` (AC4)
  app.post<{ Params: AtItem; Body: { name?: unknown } | undefined }>("/api/trash/:id/restore", { config: { apiId: "API-TRASH-RESTORE" } }, async (req) => {
    const e = await allowed(req, req.params.id);
    // HUB_ENV_SETUP_ROLE, as when an environment is deleted.
    if (e.env) await envSetup.check(req, e.workspace);
    // US-H4.6/AC3: a notebook or guide goes back to its path, or to `name` as its new path. UC-004: 403 when a
    // guide folder's editors leave the caller out.
    const item = await store.restoreTrash(req.params.id, req.body?.name, (g, to) => restoreGuide({ guides, search, audiences, slugs }, g, principalOf(req), to));
    if (item.kind === "workspace") await search.restoredWorkspace(item.name);
    else if (item.kind === "collection") await search.collection(item.workspace, item.name);
    else if (item.kind === "notebook") await search.notebook(item.workspace, item.collection, item.name).catch(() => undefined);
    return publicItem(item);
  });

  // API-TRASH-PURGE — Delete forever: folder, rows and secrets at once (AC5)
  app.delete<{ Params: AtItem }>("/api/trash/:id", { config: { apiId: "API-TRASH-PURGE" } }, async (req, reply) => {
    const e = await allowed(req, req.params.id);
    if (!(await auth.ownsWorkspaceId(principalOf(req), e.workspaceId))) throw new HubError(403, `only an owner of ${e.workspace} deletes it forever`);
    await store.purgeTrash(req.params.id);
    return reply.code(204).send();
  });
};
