import { defineConfig } from "vitest/config";

// The test files share one database when HUB_DATABASE_URL is set (US-H1.2/AC8), so they run one after another.
// isolated-vm (the runner's script sandbox, US-H1.5) needs --no-node-snapshot on Node 20 and later.
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
    pool: "forks",
    poolOptions: { forks: { execArgv: ["--no-node-snapshot"] } },
  },
});
