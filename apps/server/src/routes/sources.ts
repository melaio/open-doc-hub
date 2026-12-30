// SCR-MANAGE-SOURCES's git repository (US-H7.5). Who may call each: ACCESS in auth/roles.ts (get: viewer, so editors and
// viewers see the source read-only; the rest: owner, AC6).
import type { FastifyPluginAsync } from "fastify";
import { principalOf } from "../auth/hook";
import type { GitSources } from "../git/source";

type At = { ws: string };
const BASE = "/api/workspaces/:ws/source";

export const sourceRoutes: FastifyPluginAsync<{ sources: GitSources }> = async (app, { sources }) => {
  // API-SOURCE-GET — URL, branch, folder, credential kind, public key, last pull and push, head commit and last error;
  // never a token or a private key (AC3)
  app.get<{ Params: At }>(BASE, { config: { apiId: "API-SOURCE-GET" } }, async (req) => sources.get(req.params.ws));

  // API-SOURCE-KEY — a new SSH deploy key; answers its public half, to add to the repository (AC1)
  app.post<{ Params: At }>(`${BASE}/key`, { config: { apiId: "API-SOURCE-KEY" } }, async (req) => sources.newKey(req.params.ws));

  // API-SOURCE-TEST — { url, branch?, folder?, credential: none | token | ssh, token? }: checks access and answers the
  // branch's head commit; writes nothing (AC1)
  app.post<{ Params: At; Body: unknown }>(`${BASE}/test`, { config: { apiId: "API-SOURCE-TEST" } }, async (req) =>
    sources.test(req.params.ws, req.body));

  // API-SOURCE-SET — the same and confirm: clones the branch into the guides folder (AC2); 409 with the pages already there
  // unless confirm, which moves them to the trash; 400 on a refused URL or host, 413 over HUB_GIT_MAX_MB (AC4).
  // US-H12.4: readOnly, with the rest or on its own for the attached repo: guide writes then answer 409 with `repository`;
  // turning it on answers 409 with `unpushed` while the hub has commits to push
  app.put<{ Params: At; Body: unknown }>(BASE, { config: { apiId: "API-SOURCE-SET" } }, async (req) =>
    sources.set(req.params.ws, req.body, principalOf(req).user.id));

  // API-SOURCE-DELETE — detaches the repo: the files stay as plain guides, .git goes (AC5)
  app.delete<{ Params: At }>(BASE, { config: { apiId: "API-SOURCE-DELETE" } }, async (req, reply) => {
    await sources.remove(req.params.ws);
    return reply.code(204).send();
  });

  // API-SOURCE-PULL — fetches the branch and fast-forwards the guides folder; answers the result, the new head and the
  // changed pages; a failed pull answers its error and leaves the files as they were (US-H7.6/AC1)
  app.post<{ Params: At }>(`${BASE}/pull`, { config: { apiId: "API-SOURCE-PULL" } }, async (req) => sources.pull(req.params.ws));

  // API-SOURCE-EVENTS — the last 20 sync events (the attach and each pull), newest first: time, kind, commit, result and
  // error (US-H7.6/AC6)
  app.get<{ Params: At }>(`${BASE}/events`, { config: { apiId: "API-SOURCE-EVENTS" } }, async (req) => sources.events(req.params.ws));

  // API-SOURCE-WEBHOOK-GET — the webhook's path and secret, to copy into the git host (owner; US-H7.6/AC2, AC6)
  app.get<{ Params: At }>(`${BASE}/webhook`, { config: { apiId: "API-SOURCE-WEBHOOK-GET" } }, async (req) => sources.webhookInfo(req.params.ws));

  // API-SOURCE-WEBHOOK — public: a push event signed with the source's webhook secret queues a pull and answers 202; a
  // bad or missing signature 401 (US-H7.6/AC2). The signature is over the raw body, so it is kept as bytes.
  await app.register(async (hook) => {
    hook.addContentTypeParser(["application/json", "application/x-www-form-urlencoded"], { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    hook.post<{ Params: At; Body: unknown }>(`${BASE}/webhook`, { config: { apiId: "API-SOURCE-WEBHOOK" } }, async (req, reply) => {
      const body = Buffer.isBuffer(req.body) ? req.body : typeof req.body === "string" ? Buffer.from(req.body) : Buffer.alloc(0);
      return reply.code(202).send(await sources.webhook(req.params.ws, req.headers, body));
    });
  });
};
