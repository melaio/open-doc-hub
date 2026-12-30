// Env secrets (US-H1.4). Who may call each: ACCESS in auth/roles.ts (list: viewer; set and reveal: editor). A value
// leaves the hub only through API-SECRET-REVEAL, and each reveal is logged with the user and the variable, never the value.
// US-H3.5: the workspace's envs in one list and deleting a stored value; US-H3.6: workspace-shared variables; US-H3.8:
// each reveal also kept in the database, and its history for owners (SCR-WORKSPACE-ENV).
import type { FastifyPluginAsync } from "fastify";
import type { EnvSetup } from "../auth/envsetup";
import { principalOf } from "../auth/hook";
import { MAX_SECRET_BYTES, refOf } from "../secrets/env";
import { notebookPath } from "../storage/paths";
import { HubError } from "../storage/errors";
import type { HubStore } from "../storage/store";

type AtFile = { ws: string; col: string; "*": string };
type Body = Record<string, unknown> | undefined;

export const secretRoutes: FastifyPluginAsync<{ store: HubStore; envSetup: EnvSetup }> = async (app, { store, envSetup }) => {
  const base = "/api/workspaces/:ws/collections/:col";

  // API-SECRET-LIST — the env notebook's secret variables: name, profile and whether a value is set; never a value (AC4)
  app.get<{ Params: AtFile }>(`${base}/secrets/*`, { config: { apiId: "API-SECRET-LIST" } }, async (req) => ({
    secrets: await store.listSecrets(req.params.ws, req.params.col, req.params["*"]),
  }));

  // API-SECRET-SET — { name, profile?, value }: stored encrypted (AC1); the file keeps the variable with value "" and secret: true (AC2)
  app.put<{ Params: AtFile; Body: Body }>(`${base}/secrets/*`, { config: { apiId: "API-SECRET-SET" } }, async (req, reply) => {
    await envSetup.check(req, req.params.ws);
    const value = req.body?.value;
    if (typeof value !== "string") throw new HubError(400, "value must be a string");
    const out = await store.setSecret(req.params.ws, req.params.col, req.params["*"], refOf(req.body), value, principalOf(req).user.id);
    return reply.header("etag", `"${out.version}"`).send(out);
  });

  // API-SECRET-REVEAL — { name, profile? }: the value (AC5); the user and the variable, never the value, go to the server log
  app.post<{ Params: AtFile; Body: Body }>(`${base}/reveal/*`, { config: { apiId: "API-SECRET-REVEAL" } }, async (req) => {
    await envSetup.check(req, req.params.ws);
    const ref = refOf(req.body);
    const value = await store.revealSecret(req.params.ws, req.params.col, req.params["*"], ref);
    // US-H3.8/AC1: kept for the workspace's owners, never with the value.
    await store.secrets.recordReveal({
      workspaceId: await store.workspaceId(req.params.ws),
      userId: principalOf(req).user.id,
      collection: req.params.col,
      env: notebookPath(req.params["*"]),
      profile: ref.profile,
      name: ref.name,
    });
    req.log.info({
      secret: {
        user: principalOf(req).user.email,
        workspace: req.params.ws,
        collection: req.params.col,
        notebook: req.params["*"],
        ...(ref.profile ? { profile: ref.profile } : {}),
        variable: ref.name,
      },
    }, "secret revealed");
    return { name: ref.name, ...(ref.profile ? { profile: ref.profile } : {}), value };
  });

  // API-SECRET-DELETE — ?name=&profile=: removes the stored value; the file keeps the variable, `secret: true` and "" (US-H3.5/AC2, AC4)
  app.delete<{ Params: AtFile; Querystring: Record<string, unknown> }>(`${base}/secrets/*`, { config: { apiId: "API-SECRET-DELETE" } }, async (req, reply) => {
    await envSetup.check(req, req.params.ws);
    await store.deleteSecret(req.params.ws, req.params.col, req.params["*"], refOf(req.query));
    return reply.code(204).send();
  });

  const env = "/api/workspaces/:ws/env";
  type AtWs = { ws: string };
  type AtVar = AtWs & { name: string };

  // API-ENV-LIST — every env notebook of the workspace: profiles, variables (secret or plain, set or not), stale secrets; never a value (US-H3.5/AC1)
  app.get<{ Params: AtWs }>(env, { config: { apiId: "API-ENV-LIST" } }, async (req) => ({ envs: await store.envList(req.params.ws) }));

  // API-WSENV-LIST — the workspace's shared variables: name, secret or plain, set; a plain one's value, never a secret's (US-H3.6/AC1)
  app.get<{ Params: AtWs }>(`${env}/shared`, { config: { apiId: "API-WSENV-LIST" } }, async (req) => ({
    variables: await store.secrets.listShared(await store.workspaceId(req.params.ws)),
  }));

  // API-WSENV-SET — { value, secret? }: a workspace variable every run gets under its env (US-H3.6/AC1)
  app.put<{ Params: AtVar; Body: Body }>(`${env}/shared/:name`, { config: { apiId: "API-WSENV-SET" } }, async (req) => {
    await envSetup.check(req, req.params.ws);
    const { name } = refOf({ name: req.params.name });
    const value = req.body?.value;
    if (typeof value !== "string") throw new HubError(400, "value must be a string");
    if (Buffer.byteLength(value) > MAX_SECRET_BYTES) throw new HubError(413, `a value is at most ${MAX_SECRET_BYTES} bytes`);
    const secret = req.body?.secret ?? false;
    if (typeof secret !== "boolean") throw new HubError(400, "secret must be true or false");
    await store.secrets.putShared(await store.workspaceId(req.params.ws), name, value, secret, principalOf(req).user.id);
    return { name, secret, set: value !== "", ...(secret ? {} : { value }) };
  });

  // API-WSENV-DELETE (US-H3.6/AC2)
  app.delete<{ Params: AtVar }>(`${env}/shared/:name`, { config: { apiId: "API-WSENV-DELETE" } }, async (req, reply) => {
    await envSetup.check(req, req.params.ws);
    const { name } = refOf({ name: req.params.name });
    if (!(await store.secrets.removeShared(await store.workspaceId(req.params.ws), name))) throw new HubError(404, `no workspace variable ${name}`);
    return reply.code(204).send();
  });

  // API-SECRET-HISTORY — ?variable=&user=<email>: who revealed which secret and when, newest first; owners only (US-H3.8/AC2)
  app.get<{ Params: AtWs; Querystring: { variable?: unknown; user?: unknown } }>(`${env}/history`, { config: { apiId: "API-SECRET-HISTORY" } }, async (req) => {
    const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    return {
      reveals: await store.secrets.revealHistory(await store.workspaceId(req.params.ws), { variable: text(req.query.variable), user: text(req.query.user) }),
    };
  });
};
