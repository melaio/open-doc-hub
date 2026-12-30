// US-H1.6 end-to-end tests against a local hub (the story's decision of 2026-12-01; US-H1.8 points them at compose):
// the built web UI served by the server itself (API-WEB-STATIC) on SQLite in a new data folder, and a mock API the runs
// reach (allowed through HUB_RUN_ALLOW).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { ADMIN, HUB_ORIGIN, HUB_PORT, MOCK_ORIGIN, MOCK_PORT, SECRET_KEY } from "./e2e/env";

const dataDir = mkdtempSync(join(tmpdir(), "beepost-hub-e2e-"));
/** US-H1.8/AC4: E2E_HUB_URL names a hub already running (the compose stack, with the mock API on its loopback): start nothing. */
const external = Boolean(process.env.E2E_HUB_URL);

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  // A hub that outlives the run keeps what a first try made: no retry against it.
  retries: process.env.CI && !external ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 30_000,
  use: { baseURL: HUB_ORIGIN, trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: external ? undefined : [
    {
      command: "node e2e/mock-api.mjs",
      url: `${MOCK_ORIGIN}/health`,
      env: { MOCK_PORT: String(MOCK_PORT) },
      reuseExistingServer: false,
    },
    {
      command: "pnpm build && pnpm --dir ../server start",
      url: `${HUB_ORIGIN}/login`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        HUB_PORT: String(HUB_PORT),
        HUB_HOST: "127.0.0.1",
        HUB_DATA_DIR: dataDir,
        HUB_DATABASE_URL: `file:${join(dataDir, ".hub.sqlite")}`,
        HUB_SECRET_KEY: SECRET_KEY,
        HUB_ADMIN_EMAIL: ADMIN.email,
        HUB_ADMIN_PASSWORD: ADMIN.password,
        HUB_PUBLIC_URL: HUB_ORIGIN,
        HUB_RUN_ALLOW: "127.0.0.1/32",
        // US-H5.4: public.spec.ts reads public pages signed out.
        HUB_PUBLIC_DOCS: "on",
        HUB_WEB_DIR: resolve("dist"),
      },
    },
  ],
});
