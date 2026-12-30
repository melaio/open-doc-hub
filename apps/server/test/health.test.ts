// US-H1.8/AC2 — API-HEALTH-CHECK: GET /healthz answers 200 while the metadata database and HUB_DATA_DIR are reachable,
// 503 otherwise, to anyone (the image's HEALTHCHECK has no session). A real Postgres stopped under the compose stack is
// checked by `scripts/ci/docker-checks.sh db-down`.
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HEALTH_TIMEOUT_MS } from "../src/routes/health";
import { startHub, type Hub } from "./hub";

describe("US-H1.8 GET /healthz", () => {
  let hub: Hub;
  beforeEach(async () => {
    hub = await startHub(undefined, { signIn: false });
  });
  afterEach(() => hub.close());

  const health = () => hub.raw({ method: "GET", url: "/healthz" });

  it("AC2: 200 without a session when the database and HUB_DATA_DIR are reachable", async () => {
    const res = await health();
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ status: "ok", database: "ok", dataDir: "ok" });
    expect(res.headers["x-api-id"]).toBe("API-HEALTH-CHECK");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("AC2: 503 when HUB_DATA_DIR is gone", async () => {
    await rm(hub.dataDir, { recursive: true, force: true });
    const res = await health();
    expect(res.statusCode, res.body).toBe(503);
    expect(res.json()).toMatchObject({ status: "unavailable", dataDir: "unreachable" });
  });

  it("AC2: 503 when the database fails, or doesn't answer in time", async () => {
    const database = hub.app.store.database;
    const ping = database.ping;
    try {
      database.ping = async () => {
        throw new Error("connection refused");
      };
      let res = await health();
      expect(res.statusCode, res.body).toBe(503);
      expect(res.json()).toEqual({ status: "unavailable", database: "unreachable", dataDir: "ok" });

      database.ping = () => new Promise<void>(() => {});
      const started = Date.now();
      res = await health();
      expect(res.statusCode, res.body).toBe(503);
      expect(res.json()).toMatchObject({ status: "unavailable", database: "unreachable" });
      expect(Date.now() - started).toBeLessThan(HEALTH_TIMEOUT_MS + 1000);
    } finally {
      database.ping = ping;
    }
  });
});
