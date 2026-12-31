// US-H5.5: the public site's slugs: SCR-WORKSPACE-SETTINGS's site slug and SCR-AUDIENCE-DIALOG's page slug. Who may
// call each: ACCESS in auth/roles.ts; setting one also needs HUB_PUBLISH_ROLE (auth/publish.ts).
// US-H12.5: and the site's own domain, an org admin's to set.
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { principalOf } from "../auth/hook";
import type { Publish } from "../auth/publish";
import { domainOrigin, hostOf, hostOfUrl, slugTargetOf, type SlugStore } from "../storage/slugs";

type At = { ws: string };
const bodyOf = (body: unknown): Record<string, unknown> => (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;

export interface SlugOptions {
  slugs: SlugStore;
  publish: Publish;
  /** HUB_PUBLIC_URL: the base of the URLs shown; else the request's origin. */
  publicUrl?: string;
}

export const slugRoutes: FastifyPluginAsync<SlugOptions> = async (app, { slugs, publish, publicUrl }) => {
  const base = (req: FastifyRequest) => (publicUrl || `${req.protocol}://${req.host}`).replace(/\/+$/, "");
  const siteView = async (req: FastifyRequest, ws: string, site: { slug: string | null; own: boolean }) => {
    const domain = await slugs.domain(ws);
    return {
      ...site,
      domain,
      url: !site.slug ? null : domain ? domainOrigin(domain, publicUrl, `${req.protocol}:`) : `${base(req)}/${site.slug}`,
      publicDocs: publish.publicDocs,
      canSet: await publish.can(req, ws),
    };
  };

  // API-SITE-DOMAIN-SET — { domain: a host name | null }: 400 for a bad one, 409 for the hub's own host or another
  // workspace's domain (US-H12.5/AC1)
  app.put<{ Params: At }>("/api/workspaces/:ws/site/domain", { config: { apiId: "API-SITE-DOMAIN-SET" } }, async (req) => {
    const ws = req.params.ws;
    await slugs.setDomain(ws, bodyOf(req.body).domain, principalOf(req).user.id, [hostOfUrl(publicUrl), hostOf(req.host)]);
    return siteView(req, ws, await slugs.site(ws));
  });

  // API-SITE-SLUG-GET — the workspace's site slug (null: none yet), whether it is its own, its domain, and the site's URL
  app.get<{ Params: At }>("/api/workspaces/:ws/site", { config: { apiId: "API-SITE-SLUG-GET" } }, async (req) =>
    siteView(req, req.params.ws, await slugs.site(req.params.ws)));

  // API-SITE-SLUG-SET — { slug: 3-40 of a-z, 0-9 and '-' | null }: 409 for a reserved or taken slug (AC1)
  app.put<{ Params: At }>("/api/workspaces/:ws/site", { config: { apiId: "API-SITE-SLUG-SET" } }, async (req) => {
    const ws = req.params.ws;
    await publish.check(req, ws);
    return siteView(req, ws, await slugs.setSite(ws, bodyOf(req.body).slug, principalOf(req).user.id));
  });

  // API-PAGE-SLUG-SET — { page | folder | api, slug: 1-60 of a-z, 0-9 and '-' | null }: 409 when a sibling has it (AC2)
  app.put<{ Params: At }>("/api/workspaces/:ws/slug", { config: { apiId: "API-PAGE-SLUG-SET" } }, async (req) => {
    const ws = req.params.ws;
    await publish.check(req, ws);
    const body = bodyOf(req.body);
    const target = slugTargetOf(body);
    const slug = await slugs.setSlug(ws, target, body.slug, principalOf(req).user.id);
    const { url } = await slugs.linkOf(ws, target.type === "api" ? { type: "api", api: target.api } : target);
    return { target, slug, url: url ? `${base(req)}${url}` : null };
  });
};
