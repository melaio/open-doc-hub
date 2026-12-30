// SCR-MANAGE-OVERVIEW's numbers (US-H7.8): what a workspace holds, for its members. Access: auth/roles.ts (viewer).
import type { FastifyPluginAsync } from "fastify";
import type { AuthService } from "../auth/service";
import type { ApiRefStore } from "../storage/apiref";
import type { FeedbackStore } from "../storage/feedback";
import { pagesOf, type GuideNode, type GuideStore } from "../storage/guides";
import type { HubStore } from "../storage/store";

type Options = { store: HubStore; auth: AuthService; guides: GuideStore; apiref: ApiRefStore; feedback: FeedbackStore };

const foldersOf = (nodes: GuideNode[]): number =>
  nodes.reduce((n, node) => (node.kind === "group" ? n + 1 + foldersOf(node.children) : n), 0);

export const overviewRoutes: FastifyPluginAsync<Options> = async (app, { store, auth, guides, apiref, feedback }) => {
  // API-WORKSPACE-OVERVIEW — the workspace's guide pages and folders, API sources and the APIs imported into them, their
  // endpoints, its members by role and its items in the trash (US-H7.8/AC1); its page feedback (US-H9.1/AC5).
  app.get<{ Params: { ws: string } }>("/api/workspaces/:ws/overview", { config: { apiId: "API-WORKSPACE-OVERVIEW" } }, async (req) => {
    const { ws } = req.params;
    const [tree, collections, apis, endpoints, members, trash, votes] = await Promise.all([
      guides.tree(ws),
      store.listCollections(ws),
      apiref.list([ws]),
      guides.endpoints(ws),
      auth.members(ws),
      store.listTrash(),
      feedback.counts(ws),
    ]);
    const roles = { owner: 0, editor: 0, viewer: 0 };
    for (const m of members) roles[m.role]++;
    return {
      workspace: ws,
      guides: { pages: pagesOf(tree).length, folders: foldersOf(tree) },
      collections: collections.length,
      apis: apis.map(({ collection, title, version, syncedAt }) => ({ collection, title, version, syncedAt })),
      endpoints: endpoints.length,
      members: { total: members.length, ...roles },
      trash: trash.filter((t) => t.workspace === ws).length,
      feedback: votes,
    };
  });
};
