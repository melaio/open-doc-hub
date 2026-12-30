// A workspace's brand (US-H10.2). Who may call each: ACCESS in auth/roles.ts (get: every reader; set: owner).
import type { FastifyPluginAsync } from "fastify";
import { principalOf } from "../auth/hook";
import type { BrandStore } from "../storage/brand";

type At = { ws: string };

export const brandRoutes: FastifyPluginAsync<{ brand: BrandStore }> = async (app, { brand }) => {
  // API-BRAND-GET — { color, logo, title, updatedAt }, null where the hub's default is used (AC1)
  app.get<{ Params: At }>("/api/workspaces/:ws/brand", { config: { apiId: "API-BRAND-GET" } }, async (req) => brand.get(req.params.ws));

  // API-BRAND-SET — { color: #rrggbb | null, logo: https URL | image data URL | null, title: ≤ 60 | null } (AC2)
  app.put<{ Params: At; Body: Record<string, unknown> | undefined }>("/api/workspaces/:ws/brand", { config: { apiId: "API-BRAND-SET" } }, async (req) =>
    brand.set(req.params.ws, req.body, principalOf(req).user.id));
};
