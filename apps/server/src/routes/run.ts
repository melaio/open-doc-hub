// Running notebooks on the hub (US-H1.5). A viewer may run (spec H1 decision of 2026-11-30): the env's secret values are
// put in on the server, and every one of them is masked in what comes back, whatever the caller's role (AC7).
import type { FastifyPluginAsync } from "fastify";
import { envScope, profileVars, runNotebook, type NetGuard, type RunLimits, type RunResult } from "@beepost-hub/runner";
import { principalOf } from "../auth/hook";
import { HubError } from "../storage/errors";
import type { HubStore } from "../storage/store";

type At = { ws: string; col: string };

/** A body field that is a string or absent; 400 otherwise. */
function field(body: Record<string, unknown>, name: string, required = false): string | undefined {
  const v = body[name];
  if (v === undefined || v === null || v === "") {
    if (required) throw new HubError(400, `${name} is required`);
    return undefined;
  }
  if (typeof v !== "string") throw new HubError(400, `${name} must be a string`);
  return v;
}

/** The request fields a run may change (SCR-BEEPOST-TOOL's unsaved edits); scripts stay the notebook's own. */
const DRAFT_KEYS = ["method", "url", "params", "headers", "body", "auth"] as const;

/** The body's `request`: undefined when absent, those fields of it otherwise; 400 when it isn't an object. */
function draftOf(v: unknown): Record<string, unknown> | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new HubError(400, "request must be an object");
  const src = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of DRAFT_KEYS) if (src[k] !== undefined) out[k] = src[k];
  return out;
}

export interface RunDeps { store: HubStore; net: NetGuard; limits?: Partial<RunLimits> }

/**
 * API-RUN-START's run, which the MCP tool run_notebook (US-H4.5) shares: checks the body, puts the secret values in and
 * runs the notebook. `ran` is what ran, for the log.
 */
export async function startRun({ store, net, limits }: RunDeps, { ws, col }: At, body: Record<string, unknown>): Promise<{ result: RunResult; ran: Record<string, unknown> }> {
  const notebook = field(body, "notebook", true);
  const env = field(body, "env");
  const profile = field(body, "profile");
  if (profile && !env) throw new HubError(400, "profile needs an env");
  const draft = draftOf(body.request);
  const input = await store.runInputs(ws, col, notebook, env);
  let target = input.target;
  if (draft) {
    if (target.kind !== "request") throw new HubError(422, `${notebook} is a ${target.kind}: only a request runs with changes`);
    const data = target.data && typeof target.data === "object" ? (target.data as Record<string, unknown>) : {};
    target = { ...target, data: { ...data, ...draft } };
  }
  const data = input.env;
  let scope: { env: Record<string, string>; secrets: string[] } = { env: {}, secrets: [] };
  if (data) {
    try {
      scope = envScope(data, profile);
    } catch (e) {
      throw new HubError(422, e instanceof Error ? e.message : String(e));
    }
  }
  // US-H3.6/AC3, AC4: the workspace's shared variables under the env and profile (which win on the same name), with
  // or without an env; their secret values are masked in the result like the env's.
  const shared = await store.sharedEnv(ws);
  scope = { env: { ...shared.env, ...scope.env }, secrets: [...shared.secrets, ...scope.secrets] };
  const result = await runNotebook({
    target,
    items: input.items,
    ...scope,
    net,
    limits,
    envFor: data ? async (id) => profileVars(data, id) : undefined,
  });
  return { result, ran: { notebook, ...(env ? { env } : {}), ...(profile ? { profile } : {}), ...(draft ? { draft: true } : {}) } };
}

export const runRoutes: FastifyPluginAsync<RunDeps> = async (app, deps) => {
  // API-RUN-START — { notebook, env?, profile?, request? }: runs the request or flow notebook with the environment (AC1,
  // AC2); `request` (SCR-BEEPOST-TOOL) runs a request with unsaved changes to its method, URL, params, headers, body, auth;
  // answers the run's result — every step, its request, response, timing and tests — with secret values as •••• (AC7)
  app.post<{ Params: At; Body: unknown }>("/api/workspaces/:ws/collections/:col/run", { config: { apiId: "API-RUN-START" } }, async (req) => {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const { result, ran } = await startRun(deps, req.params, body);
    req.log.info({
      run: {
        user: principalOf(req).user.email,
        workspace: req.params.ws,
        collection: req.params.col,
        ...ran,
        state: result.state,
        ms: result.ms,
      },
    }, "notebook run");
    return result;
  });
};
