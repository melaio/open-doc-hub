// Workspace members (US-H1.3/AC4). Who may call each: ACCESS in auth/roles.ts (list: viewer; set and remove: owner).
import type { FastifyPluginAsync } from "fastify";
import type { AuthService } from "../auth/service";

type At = { ws: string };
type AtMember = At & { email: string };

export const memberRoutes: FastifyPluginAsync<{ auth: AuthService }> = async (app, { auth }) => {
  // API-MEMBER-LIST
  app.get<{ Params: At }>("/api/workspaces/:ws/members", { config: { apiId: "API-MEMBER-LIST" } }, async (req) => ({
    members: await auth.members(req.params.ws),
  }));

  // API-MEMBER-SET — { role: "owner" | "editor" | "viewer" } for the user with that email; the last owner can't step down (409)
  app.put<{ Params: AtMember; Body: { role?: unknown } | undefined }>("/api/workspaces/:ws/members/:email", { config: { apiId: "API-MEMBER-SET" } }, async (req) =>
    auth.setMember(req.params.ws, req.params.email, req.body?.role));

  // API-MEMBER-REMOVE — the last owner can't be removed (409)
  app.delete<{ Params: AtMember }>("/api/workspaces/:ws/members/:email", { config: { apiId: "API-MEMBER-REMOVE" } }, async (req, reply) => {
    await auth.removeMember(req.params.ws, req.params.email);
    return reply.code(204).send();
  });
};
