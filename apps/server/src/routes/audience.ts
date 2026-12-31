// US-H5.2: audiences on guide folders and pages, APIs, tag folders and endpoints. Who may call each: ACCESS in
// auth/roles.ts; setting one also needs HUB_PUBLISH_ROLE (auth/publish.ts). US-H5.5/AC5: each answer also carries the
// target's slug and its page's public URL, for SCR-AUDIENCE-DIALOG. US-H5.6: the publish history (SCR-PUBLISH-HISTORY).
// US-H12.3: all of the workspace's guides are a target too ({ guides: "all" }).
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { principalOf } from "../auth/hook";
import type { Publish } from "../auth/publish";
import { audienceTargetOf, type AudienceStore, type AudienceTarget } from "../storage/audience";
import type { PublishHistory } from "../storage/history";
import type { SlugStore } from "../storage/slugs";

type At = { ws: string };
const bodyOf = (body: unknown): Record<string, unknown> => (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;

type Options = { audiences: AudienceStore; publish: Publish; slugs?: SlugStore; publicUrl?: string; history?: PublishHistory };

export const audienceRoutes: FastifyPluginAsync<Options> = async (app, { audiences, publish, slugs, publicUrl, history }) => {
  const url = "/api/workspaces/:ws/audience";
  const base = (req: FastifyRequest) => (publicUrl || `${req.protocol}://${req.host}`).replace(/\/+$/, "");
  /** US-H5.5/AC5: the target's slug (pages, folders, APIs) and its page's public URL (null where there is none). */
  const linkOf = async (req: FastifyRequest, ws: string, target: AudienceTarget) => {
    if (!slugs) return { slug: null, url: null };
    const link = await slugs.linkOf(ws, target);
    return { slug: link.slug, url: link.url ? `${base(req)}${link.url}` : null };
  };

  // API-AUDIENCE-GET — ?guides=all | ?page= | ?folder= | ?api=[&tag= | &endpoint=]: the target's own setting, its effective audience
  // and where it comes from (AC2); for all guides, how many pages take it (US-H12.3/AC5); publicDocs and canSet tell SCR-AUDIENCE-DIALOG what it may offer
  app.get<{ Params: At; Querystring: Record<string, unknown> }>(url, { config: { apiId: "API-AUDIENCE-GET" } }, async (req) => {
    const ws = req.params.ws;
    const view = await audiences.get(ws, audienceTargetOf(req.query));
    return { ...view, ...(await linkOf(req, ws, view.target)), publicDocs: publish.publicDocs, canSet: await publish.can(req, ws) };
  });

  // API-AUDIENCE-SET — { guides: "all" | page | folder | api [, tag | endpoint], audience: members | groups | public | inherit,
  // groups?: [group ids] } (AC1)
  app.put<{ Params: At }>(url, { config: { apiId: "API-AUDIENCE-SET" } }, async (req) => {
    const ws = req.params.ws;
    await publish.check(req, ws);
    const body = bodyOf(req.body);
    const view = await audiences.set(ws, audienceTargetOf(body), body, { publicDocs: publish.publicDocs, user: principalOf(req).user.id });
    return { ...view, ...(await linkOf(req, ws, view.target)), publicDocs: publish.publicDocs, canSet: true };
  });

  // API-PUBLISH-HISTORY — ?page=1…: who changed which audience, page slug or site slug and when, from what to what,
  // newest first, 50 a page; owners only (US-H5.6/AC2)
  if (history) {
    app.get<{ Params: At; Querystring: { page?: unknown } }>("/api/workspaces/:ws/publish/history", { config: { apiId: "API-PUBLISH-HISTORY" } }, async (req) =>
      history.list(req.params.ws, req.query.page));
  }
};
