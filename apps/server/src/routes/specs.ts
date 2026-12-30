// The specs of a workspace's spec repositories (US-H11.3), for SCR-SPEC-LIST, and their pages (US-H11.4), for SCR-SPEC-DETAIL,
// SCR-SPEC-STORY and SCR-SPEC-DOC. Who may call each: ACCESS in auth/roles.ts (viewer).
import type { FastifyPluginAsync } from "fastify";
import type { SpecLists } from "../specs/lists";

type AtRepo = { ws: string; id: string };

export const specRoutes: FastifyPluginAsync<{ specLists: SpecLists }> = async (app, { specLists }) => {
  // API-SPEC-LIST — ?ref=<branch> (default: the default branch): the branch's specs, its problems and the repository's
  // branches; 404 for a branch that doesn't exist (AC1, AC2, AC5, AC6)
  app.get<{ Params: AtRepo; Querystring: { ref?: string } }>(
    "/api/workspaces/:ws/spec-repos/:id/specs", { config: { apiId: "API-SPEC-LIST" } },
    async (req) => specLists.list(req.params.ws, req.params.id, req.query.ref),
  );

  // API-SPEC-GET — /specs/<path>?ref=<branch>: the spec's folder or the Markdown file at that path under specs/, with its
  // stories, or its criteria, what it waits for and its report; 404 for a path that isn't there (US-H11.4/AC1, AC2, AC7)
  app.get<{ Params: AtRepo & { "*": string }; Querystring: { ref?: string } }>(
    "/api/workspaces/:ws/spec-repos/:id/specs/*", { config: { apiId: "API-SPEC-GET" } },
    async (req) => specLists.page(req.params.ws, req.params.id, req.params["*"], req.query.ref),
  );
};
