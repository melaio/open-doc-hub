// A spec repository's pull requests (US-H11.5, US-H11.6, US-H11.8), for SCR-SPEC-PULLS and SCR-SPEC-PULL, and its branch rules, for SCR-MANAGE-SPECREPOS. Who may
// call each: ACCESS in auth/roles.ts (reading: viewer; previewing and saving a rule: owner).
import type { FastifyPluginAsync } from "fastify";
import { principalOf } from "../auth/hook";
import { HubError } from "../storage/errors";
import type { SpecPulls } from "../specs/pulls";

type AtRepo = { ws: string; id: string };
const BASE = "/api/workspaces/:ws/spec-repos/:id";

export const specPullRoutes: FastifyPluginAsync<{ specPulls: SpecPulls }> = async (app, { specPulls }) => {
  // API-SPECPULL-LIST — the open pull requests that match a rule and change specs/, ?all=1: also those that don't change it;
  // `unavailable` says why there are none (another host, a deploy key); 502 when the forge fails (AC1–AC4, AC6, AC7)
  app.get<{ Params: AtRepo; Querystring: { all?: string } }>(`${BASE}/pulls`, { config: { apiId: "API-SPECPULL-LIST" } }, async (req) =>
    specPulls.list(req.params.ws, req.params.id, req.query.all === "1"));

  // API-SPECPULL-GET — US-H11.6: what one pull request changes in the specs, whether or not a rule matches it; ?head=1: only
  // { commit }, its last one. 404 for an unknown number, 409 with the reason when its forge can't be asked, 502 when it fails
  app.get<{ Params: AtRepo & { number: string }; Querystring: { head?: string } }>(`${BASE}/pulls/:number`, { config: { apiId: "API-SPECPULL-GET" } }, async (req) => {
    const { ws, id, number } = req.params;
    return req.query.head === "1" ? specPulls.head(ws, id, number) : specPulls.view(ws, id, number);
  });

  // API-SPECPULL-APPROVE — US-H11.8, { commit, specs }: with the caller's own forge account, so for a session, never an API token.
  // Answers { commit, written, refused }: refused is the forge's reason when it takes the commit and not the approval. 403 with
  // the missing permission; 409 with `moved` when `commit` is no longer the last one, and `written` if a commit was made then
  app.post<{ Params: AtRepo & { number: string }; Body: unknown }>(`${BASE}/pulls/:number/approve`, { config: { apiId: "API-SPECPULL-APPROVE" } }, async (req) => {
    const who = principalOf(req);
    if (who.via !== "session") throw new HubError(403, "an API token can't call this endpoint");
    return specPulls.approve(req.params.ws, req.params.id, req.params.number, who.user.id, req.body);
  });

  // API-SPECRULE-LIST — the branch rules, in order (AC5)
  app.get<{ Params: AtRepo }>(`${BASE}/rules`, { config: { apiId: "API-SPECRULE-LIST" } }, async (req) => specPulls.rules(req.params.ws, req.params.id));

  // API-SPECRULE-SET — { rules: [{ source, target }] }: replaces them all; 400 on an empty pattern (AC5)
  app.put<{ Params: AtRepo; Body: unknown }>(`${BASE}/rules`, { config: { apiId: "API-SPECRULE-SET" } }, async (req) =>
    specPulls.setRules(req.params.ws, req.params.id, req.body));

  // API-SPECRULE-PREVIEW — { source, target }: the open pull requests that rule would match; saves nothing (AC5)
  app.post<{ Params: AtRepo; Body: unknown }>(`${BASE}/rules/preview`, { config: { apiId: "API-SPECRULE-PREVIEW" } }, async (req) =>
    specPulls.preview(req.params.ws, req.params.id, req.body));
};
