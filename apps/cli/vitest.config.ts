import { defineConfig } from "vitest/config";

// run-hub.test.ts starts a test hub, which shares HUB_DATABASE_URL when it is set (US-H1.2/AC8): files run one after
// another. isolated-vm (the runner's script sandbox, US-H1.5) needs --no-node-snapshot on Node 20 and later.
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: "forks",
    poolOptions: { forks: { execArgv: ["--no-node-snapshot"] } },
  },
});
