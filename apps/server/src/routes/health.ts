// The hub's health (US-H1.8/AC2): GET /healthz answers 200 when the metadata database answers and HUB_DATA_DIR can be
// read and written, else 503. The image's HEALTHCHECK and the compose stack poll it, so it is public and says only which
// part is down; the reason goes to the log.
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import type { FastifyPluginAsync } from "fastify";
import type { HubStore } from "../storage/store";

/** A check with no answer by then counts as down: a hung database mustn't hang the probe. */
export const HEALTH_TIMEOUT_MS = 2000;

type State = "ok" | "unreachable";

async function check(probe: () => Promise<unknown>, log: (e: unknown) => void): Promise<State> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${HEALTH_TIMEOUT_MS} ms`)), HEALTH_TIMEOUT_MS);
  });
  try {
    await Promise.race([probe(), late]);
    return "ok";
  } catch (e) {
    log(e);
    return "unreachable";
  } finally {
    clearTimeout(timer);
  }
}

export const healthRoutes: FastifyPluginAsync<{ store: HubStore }> = async (app, { store }) => {
  // API-HEALTH-CHECK — { status, database, dataDir }: 200 when both are "ok", else 503; polled, so logged only when down
  app.get("/healthz", { config: { apiId: "API-HEALTH-CHECK" }, logLevel: "warn" }, async (_req, reply) => {
    const [database, dataDir] = await Promise.all([
      check(() => store.database.ping(), (err) => app.log.warn({ err }, "healthz: the database doesn't answer")),
      check(() => access(store.dataDir, constants.R_OK | constants.W_OK), (err) => app.log.warn({ err }, "healthz: HUB_DATA_DIR can't be read and written")),
    ]);
    const ok = database === "ok" && dataDir === "ok";
    return reply.code(ok ? 200 : 503).header("cache-control", "no-store").send({ status: ok ? "ok" : "unavailable", database, dataDir });
  });
};
