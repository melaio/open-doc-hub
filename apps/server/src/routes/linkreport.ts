// The guides' broken links (US-H9.2). Who may call it: ACCESS in auth/roles.ts (viewer; an API token too, for CI).
import type { FastifyPluginAsync } from "fastify";
import type { GuideStore } from "../storage/guides";
import { apiLinkKey, endpointKeyOf, linksOf } from "../storage/linkcheck";

export const linkReportRoutes: FastifyPluginAsync<{ guides: GuideStore }> = async (app, { guides }) => {
  // API-LINK-REPORT — every guide page with the links in it that lead to no page, folder, file or endpoint, and how many
  // pages were checked (AC1, AC2). An api: link to an endpoint of one of the workspace's APIs is not broken.
  app.get<{ Params: { ws: string } }>("/api/workspaces/:ws/link-report", { config: { apiId: "API-LINK-REPORT" } }, async (req) => {
    const { ws } = req.params;
    const known = new Set((await guides.endpoints(ws)).map((e) => endpointKeyOf(e.method, e.path)));
    const report = await guides.deadLinks(ws, linksOf);
    const pages = report.pages
      .map((p) => ({ ...p, links: p.links.filter((l) => { const key = apiLinkKey(l); return !key || !known.has(key); }) }))
      .filter((p) => p.links.length);
    return { checked: report.checked, pages };
  });
};
