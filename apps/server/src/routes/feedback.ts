// Page feedback (US-H9.1). Who may call each: ACCESS in auth/roles.ts (send: viewer; list and update: editor).
import type { FastifyPluginAsync } from "fastify";
import { principalOf } from "../auth/hook";
import type { FeedbackStore } from "../storage/feedback";

type At = { ws: string };

export const feedbackRoutes: FastifyPluginAsync<{ feedback: FeedbackStore }> = async (app, { feedback }) => {
  // API-FEEDBACK-SEND — { target: { kind: guide | api, path }, helpful, comment? }: the caller's vote, replacing theirs (AC1)
  app.post<{ Params: At; Body: Record<string, unknown> | undefined }>("/api/workspaces/:ws/feedback", { config: { apiId: "API-FEEDBACK-SEND" } }, async (req, reply) =>
    reply.code(201).send(await feedback.send(req.params.ws, principalOf(req).user.id, req.body)));

  // API-FEEDBACK-LIST — ?status=open|done: the rated pages and the comments (AC3)
  app.get<{ Params: At; Querystring: { status?: unknown } }>("/api/workspaces/:ws/feedback", { config: { apiId: "API-FEEDBACK-LIST" } }, async (req) =>
    feedback.list(req.params.ws, req.query.status));

  // API-FEEDBACK-UPDATE — { status: open | done } (AC4)
  app.patch<{ Params: At & { id: string }; Body: { status?: unknown } | undefined }>("/api/workspaces/:ws/feedback/:id", { config: { apiId: "API-FEEDBACK-UPDATE" } }, async (req) =>
    feedback.setStatus(req.params.ws, req.params.id, req.body?.status));
};
