// The caller's own GitHub and GitLab accounts (US-H11.7), for SCR-ACCOUNT-FORGES. They take a session, never an API token
// (ACCESS in auth/roles.ts). Connecting is a visit of the browser: both of its endpoints answer with a redirect.
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { principalOf } from "../auth/hook";
import type { ForgeAccounts } from "../forge/accounts";

type AtForge = { forge: string };
const go = (reply: FastifyReply, location: string) => reply.code(303).header("location", location).send();

export const forgeRoutes: FastifyPluginAsync<{ accounts: ForgeAccounts }> = async (app, { accounts }) => {
  // API-FORGE-LIST — the configured forges with the caller's account on each, and for an org admin the variables to set when
  // there is none (AC1, AC4)
  app.get("/api/forge", { config: { apiId: "API-FORGE-LIST" } }, async (req) => accounts.list(principalOf(req)));

  // API-FORGE-CONNECT — to the forge's consent page; ?next=: the hub's page to come back to; 404 for a forge that isn't configured
  app.get<{ Params: AtForge; Querystring: { next?: unknown } }>("/api/forge/:forge/connect", { config: { apiId: "API-FORGE-CONNECT" } }, async (req, reply) =>
    go(reply, accounts.start(principalOf(req), req.params.forge, req.query.next)));

  // API-FORGE-CALLBACK — where the forge sends the browser back: on to `next`, or to SCR-ACCOUNT-FORGES with
  // ?error=denied, failed or state (AC2, AC6)
  app.get<{ Params: AtForge; Querystring: Record<string, unknown> }>("/api/forge/:forge/callback", { config: { apiId: "API-FORGE-CALLBACK" } }, async (req, reply) =>
    go(reply, await accounts.finish(principalOf(req), req.params.forge, req.query)));

  // API-FORGE-DISCONNECT — deletes the account's tokens; 404 when none is connected (AC5)
  app.delete<{ Params: AtForge }>("/api/forge/:forge", { config: { apiId: "API-FORGE-DISCONNECT" } }, async (req, reply) => {
    await accounts.disconnect(principalOf(req).user.id, req.params.forge);
    return reply.code(204).send();
  });
};
