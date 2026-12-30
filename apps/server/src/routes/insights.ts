// Insights (US-H9.3). Who may call each: ACCESS in auth/roles.ts (view: every reader; report: editor).
import type { FastifyPluginAsync } from "fastify";
import type { InsightStore } from "../storage/insights";

type At = { ws: string };

export const insightRoutes: FastifyPluginAsync<{ insights: InsightStore }> = async (app, { insights }) => {
  // API-INSIGHT-VIEW — { target: { kind: guide | api, path } }: one more view of the page today (AC1)
  app.post<{ Params: At; Body: Record<string, unknown> | undefined }>("/api/workspaces/:ws/views", { config: { apiId: "API-INSIGHT-VIEW" } }, async (req, reply) => {
    await insights.view(req.params.ws, req.body);
    return reply.code(204).send();
  });

  // API-INSIGHT-REPORT — ?days=1..365 (30): the views and the searches that found nothing (AC3)
  app.get<{ Params: At; Querystring: { days?: unknown } }>("/api/workspaces/:ws/insights", { config: { apiId: "API-INSIGHT-REPORT" } }, async (req) =>
    insights.report(req.params.ws, req.query.days));
};
