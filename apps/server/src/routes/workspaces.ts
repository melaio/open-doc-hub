// Workspace and collection endpoints (US-H1.2/AC1). US-H1.3: a workspace's creator is its first owner, and the list
// shows only the caller's workspaces (all of them for an org admin). US-H3.1: owners rename the workspace and its
// collections and transfer the workspace (SCR-WORKSPACE-SETTINGS). US-H3.2: owners delete either to the trash.
import type { FastifyPluginAsync } from "fastify";
import { principalOf, sharedWith } from "../auth/hook";
import type { AuthService } from "../auth/service";
import type { SearchService } from "../search";
import type { AudienceStore } from "../storage/audience";
import type { SlugStore } from "../storage/slugs";
import { publicItem, type HubStore } from "../storage/store";

type NameBody = { name?: unknown } | undefined;

type Options = { store: HubStore; auth: AuthService; search: SearchService; audiences?: AudienceStore; slugs?: SlugStore };

export const workspaceRoutes: FastifyPluginAsync<Options> = async (app, { store, auth, search, audiences, slugs }) => {
  // API-WORKSPACE-CREATE
  app.post<{ Body: NameBody }>("/api/workspaces", { config: { apiId: "API-WORKSPACE-CREATE" } }, async (req, reply) => {
    const ws = await store.createWorkspace(req.body?.name);
    await auth.addOwner(ws.name, principalOf(req).user.id);
    return reply.code(201).send(ws);
  });

  // API-WORKSPACE-LIST — each with the caller's role in it (US-H1.6/AC1; an org admin's session is owner everywhere).
  // US-H5.3/AC2: a session also gets the workspaces whose docs are shared with it, as `reader`; H13: a shared-only token
  // its own one.
  app.get("/api/workspaces", { config: { apiId: "API-WORKSPACE-LIST" } }, async (req) => {
    const who = principalOf(req);
    const visible = await auth.visibleWorkspaces(who);
    const read = visible && audiences ? await sharedWith(who, auth, audiences) : new Set<string>();
    const all = await store.listWorkspaces();
    const shown = visible ? all.filter((w) => visible.has(w.name) || read.has(w.name)) : all;
    return {
      workspaces: await Promise.all(shown.map(async (w) => ({ ...w, role: (await auth.roleIn(who, w.name)) ?? (read.has(w.name) ? "reader" : null) }))),
    };
  });

  // API-COLLECTION-CREATE
  app.post<{ Params: { ws: string }; Body: NameBody }>("/api/workspaces/:ws/collections", { config: { apiId: "API-COLLECTION-CREATE" } }, async (req, reply) => {
    const col = await store.createCollection(req.params.ws, req.body?.name);
    return reply.code(201).send(col);
  });

  // API-COLLECTION-LIST
  app.get<{ Params: { ws: string } }>("/api/workspaces/:ws/collections", { config: { apiId: "API-COLLECTION-LIST" } }, async (req) => ({
    collections: await store.listCollections(req.params.ws),
  }));

  // API-WORKSPACE-UPDATE — { name }: renames the workspace, its folder and its search entries (US-H3.1/AC1, AC2)
  app.patch<{ Params: { ws: string }; Body: NameBody }>("/api/workspaces/:ws", { config: { apiId: "API-WORKSPACE-UPDATE" } }, async (req) => {
    const ws = await store.renameWorkspace(req.params.ws, req.body?.name);
    if (ws.from !== ws.name) await search.renamedWorkspace(ws.from, ws.name);
    // US-H5.5: a rename never moves the public site.
    if (ws.from !== ws.name) await slugs?.renamedWorkspace(ws.name, ws.from);
    return { name: ws.name, createdAt: ws.createdAt, role: (await auth.roleIn(principalOf(req), ws.name)) ?? null };
  });

  // API-COLLECTION-UPDATE — { name }: renames the collection; its notebooks, secrets and OpenAPI sync stay (US-H3.1/AC3)
  app.patch<{ Params: { ws: string; col: string }; Body: NameBody }>("/api/workspaces/:ws/collections/:col", { config: { apiId: "API-COLLECTION-UPDATE" } }, async (req) => {
    // US-H5.5/AC3: the API's public URL before the rename, so its old slug redirects.
    const apis = slugs ? await slugs.apiUrls(req.params.ws) : undefined;
    const col = await store.renameCollection(req.params.ws, req.params.col, req.body?.name);
    if (col.from !== col.name) await search.renamedCollection(col.workspace, col.from, col.name);
    if (slugs && apis && col.from !== col.name) await slugs.recordApis(col.workspace, apis);
    return { workspace: col.workspace, name: col.name, createdAt: col.createdAt };
  });

  // API-WORKSPACE-DELETE — to the trash: restorable for HUB_TRASH_DAYS, gone from the API and search at once (US-H3.2/AC1)
  app.delete<{ Params: { ws: string } }>("/api/workspaces/:ws", { config: { apiId: "API-WORKSPACE-DELETE" } }, async (req) => {
    const item = await store.trashWorkspace(req.params.ws);
    await search.removedWorkspace(item.name);
    return publicItem(item);
  });

  // API-COLLECTION-DELETE — to the trash, as API-WORKSPACE-DELETE (US-H3.2/AC1)
  app.delete<{ Params: { ws: string; col: string } }>("/api/workspaces/:ws/collections/:col", { config: { apiId: "API-COLLECTION-DELETE" } }, async (req) => {
    const item = await store.trashCollection(req.params.ws, req.params.col);
    await search.removedCollection(item.workspace, item.name);
    return publicItem(item);
  });

  // API-WORKSPACE-TRANSFER — { userId }: that member becomes an owner, the caller an editor (US-H3.1/AC4)
  app.post<{ Params: { ws: string }; Body: { userId?: unknown } | undefined }>("/api/workspaces/:ws/transfer", { config: { apiId: "API-WORKSPACE-TRANSFER" } }, async (req) => ({
    members: await auth.transfer(principalOf(req), req.params.ws, req.body?.userId),
  }));
};
