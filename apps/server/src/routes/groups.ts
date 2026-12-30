// US-H5.1: org-wide user groups. Who may call each: ACCESS in auth/roles.ts — any signed-in caller lists ids and names
// (the audience picker), an org admin's session does the rest.
import type { FastifyPluginAsync } from "fastify";
import type { GroupService } from "../auth/groups";
import { principalOf } from "../auth/hook";

type Body = Record<string, unknown> | undefined;
type Id = { id: string };

export const groupRoutes: FastifyPluginAsync<{ groups: GroupService }> = async (app, { groups }) => {
  // API-GROUP-LIST — { groups: [{ id, name, members? }] }; the member count for an org admin's session only (AC5)
  app.get("/api/groups", { config: { apiId: "API-GROUP-LIST" } }, async (req) => {
    const p = principalOf(req);
    return { groups: await groups.list(p.user.admin && !p.token) };
  });

  // API-GROUP-CREATE — { name }; 409 when the name is taken without regard to case (AC1)
  app.post<{ Body: Body }>("/api/groups", { config: { apiId: "API-GROUP-CREATE" } }, async (req, reply) =>
    reply.code(201).send(await groups.create(req.body?.name)));

  // API-GROUP-GET — the group with its members (AC5)
  app.get<{ Params: Id }>("/api/groups/:id", { config: { apiId: "API-GROUP-GET" } }, async (req) => groups.get(req.params.id));

  // API-GROUP-UPDATE — { name } (AC3)
  app.patch<{ Params: Id; Body: Body }>("/api/groups/:id", { config: { apiId: "API-GROUP-UPDATE" } }, async (req) =>
    groups.rename(req.params.id, req.body?.name));

  // API-GROUP-DELETE — the group and its memberships (AC3)
  app.delete<{ Params: Id }>("/api/groups/:id", { config: { apiId: "API-GROUP-DELETE" } }, async (req, reply) => {
    await groups.remove(req.params.id);
    return reply.code(204).send();
  });

  // API-GROUP-MEMBER-SET — adds an existing user by email; 404 for an unknown user (AC2)
  app.put<{ Params: Id & { email: string } }>("/api/groups/:id/members/:email", { config: { apiId: "API-GROUP-MEMBER-SET" } }, async (req) =>
    groups.setMember(req.params.id, req.params.email));

  // API-GROUP-MEMBER-REMOVE (AC2)
  app.delete<{ Params: Id & { email: string } }>("/api/groups/:id/members/:email", { config: { apiId: "API-GROUP-MEMBER-REMOVE" } }, async (req, reply) => {
    await groups.removeMember(req.params.id, req.params.email);
    return reply.code(204).send();
  });
};
