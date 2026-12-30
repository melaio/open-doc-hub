// SCR-MANAGE-SPECREPOS's repositories (US-H11.2). Who may call each: ACCESS in auth/roles.ts (list: viewer; the rest:
// owner; the webhook is public, its signature is the credential).
import type { FastifyPluginAsync } from "fastify";
import { principalOf } from "../auth/hook";
import type { SpecRepos } from "../specs/repos";

type At = { ws: string };
type AtRepo = At & { id: string };
const BASE = "/api/workspaces/:ws/spec-repos";

export const specRepoRoutes: FastifyPluginAsync<{ specRepos: SpecRepos }> = async (app, { specRepos }) => {
  // API-SPECREPO-LIST — each repository's URL, default branch, last fetched commit and time, and last error; never a
  // credential (AC2, AC4)
  app.get<{ Params: At }>(BASE, { config: { apiId: "API-SPECREPO-LIST" } }, async (req) => specRepos.list(req.params.ws));

  // API-SPECREPO-KEY — a new SSH deploy key for the next repository; answers its public half (AC1)
  app.post<{ Params: At }>(`${BASE}/key`, { config: { apiId: "API-SPECREPO-KEY" } }, async (req) => specRepos.newKey(req.params.ws));

  // API-SPECREPO-ADD — { url, credential: none | token | ssh, token? }: fetches and attaches it; 409 for a URL already
  // attached, 400 on a refused URL or host, 413 over HUB_GIT_MAX_MB (AC1)
  app.post<{ Params: At; Body: unknown }>(BASE, { config: { apiId: "API-SPECREPO-ADD" } }, async (req, reply) =>
    reply.code(201).send(await specRepos.add(req.params.ws, req.body, principalOf(req).user.id)));

  // API-SPECREPO-REMOVE — deletes its clone and credential from the hub; the forge is not called (AC5)
  app.delete<{ Params: AtRepo }>(`${BASE}/:id`, { config: { apiId: "API-SPECREPO-REMOVE" } }, async (req, reply) => {
    await specRepos.remove(req.params.ws, req.params.id);
    return reply.code(204).send();
  });

  // API-SPECREPO-WEBHOOK-GET — the webhook's path and secret, to copy into the forge (owner; AC3)
  app.get<{ Params: AtRepo }>(`${BASE}/:id/webhook`, { config: { apiId: "API-SPECREPO-WEBHOOK-GET" } }, async (req) =>
    specRepos.webhookInfo(req.params.ws, req.params.id));

  // API-SPECREPO-WEBHOOK — public: a push signed with the repository's webhook secret queues a fetch and answers 202; a bad
  // or missing signature 401 (AC3). The signature is over the raw body, so it is kept as bytes.
  await app.register(async (hook) => {
    hook.addContentTypeParser(["application/json", "application/x-www-form-urlencoded"], { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    hook.post<{ Params: AtRepo; Body: unknown }>(`${BASE}/:id/webhook`, { config: { apiId: "API-SPECREPO-WEBHOOK" } }, async (req, reply) => {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      return reply.code(202).send(await specRepos.webhook(req.params.ws, req.params.id, req.headers, body));
    });
  });
};
