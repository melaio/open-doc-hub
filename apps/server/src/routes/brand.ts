// A workspace's brand (US-H10.2) and the hub's own (US-H10.3). Who may call each: ACCESS in auth/roles.ts (a workspace's:
// get every reader, set owner; the hub's: get anyone, set org admin).
import type { FastifyPluginAsync } from "fastify";
import { principalOf } from "../auth/hook";
import type { BrandStore } from "../storage/brand";

type At = { ws: string };

export const brandRoutes: FastifyPluginAsync<{ brand: BrandStore }> = async (app, { brand }) => {
  // API-HUBBRAND-GET — { logo, favicon, updatedAt }, null for Open Doc Hub's own; public: SCR-AUTH-LOGIN shows it (US-H10.3/AC1)
  app.get("/api/hub/brand", { config: { apiId: "API-HUBBRAND-GET" } }, async () => brand.getHub());

  // API-HUBBRAND-SET — { logo: https URL | image data URL | null, favicon: image data URL | null } (US-H10.3/AC2)
  app.put<{ Body: Record<string, unknown> | undefined }>("/api/hub/brand", { config: { apiId: "API-HUBBRAND-SET" } }, async (req) =>
    brand.setHub(req.body, principalOf(req).user.id));

  // API-BRAND-GET — { color, logo, favicon, title, updatedAt }, null where the hub's default is used (AC1)
  app.get<{ Params: At }>("/api/workspaces/:ws/brand", { config: { apiId: "API-BRAND-GET" } }, async (req) => brand.get(req.params.ws));

  // API-BRAND-SET — { color: #rrggbb | null, logo: https URL | image data URL | null, favicon: image data URL | null, title: ≤ 60 | null } (AC2)
  app.put<{ Params: At; Body: Record<string, unknown> | undefined }>("/api/workspaces/:ws/brand", { config: { apiId: "API-BRAND-SET" } }, async (req) =>
    brand.set(req.params.ws, req.body, principalOf(req).user.id));
};
