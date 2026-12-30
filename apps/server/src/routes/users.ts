// Org admin user management (US-H1.3/AC3; US-H3.3: a user's access, email and offboarding). Who may call each: ACCESS
// in auth/roles.ts (an org admin's session).
import type { FastifyPluginAsync } from "fastify";
import type { AuthService } from "../auth/service";

type Body = Record<string, unknown> | undefined;

export const userRoutes: FastifyPluginAsync<{ auth: AuthService }> = async (app, { auth }) => {
  // API-USER-LIST
  app.get("/api/users", { config: { apiId: "API-USER-LIST" } }, async () => ({ users: await auth.listUsers() }));

  // API-USER-CREATE — { email, password, name?, admin? }
  app.post<{ Body: Body }>("/api/users", { config: { apiId: "API-USER-CREATE" } }, async (req, reply) => {
    const user = await auth.createUser({ email: req.body?.email, password: req.body?.password, name: req.body?.name, admin: req.body?.admin });
    return reply.code(201).send(user);
  });

  // API-USER-UPDATE — { name?, email?, password? (reset), disabled?, admin? }; disabling, a new password or a new email
  // signs the user out at once
  app.patch<{ Params: { id: string }; Body: Body }>("/api/users/:id", { config: { apiId: "API-USER-UPDATE" } }, async (req) =>
    auth.updateUser(req.params.id, req.body ?? {}));

  // API-USER-WORKSPACES — the user's workspaces with their role, and how many API tokens they have (US-H3.3/AC1)
  app.get<{ Params: { id: string } }>("/api/users/:id/workspaces", { config: { apiId: "API-USER-WORKSPACES" } }, async (req) =>
    auth.userAccess(req.params.id));

  // API-USER-OFFBOARD — disables the user and drops their sessions, tokens and memberships in one step; 409 with
  // `workspaces` while they alone own one, or when they are the last active org admin (US-H3.3/AC3, AC4)
  app.post<{ Params: { id: string } }>("/api/users/:id/offboard", { config: { apiId: "API-USER-OFFBOARD" } }, async (req) =>
    auth.offboard(req.params.id));
};
