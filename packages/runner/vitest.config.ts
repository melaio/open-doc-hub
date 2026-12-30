import { defineConfig } from "vitest/config";

// isolated-vm needs --no-node-snapshot on Node 20 and later (its README); forks pass it to each test process.
export default defineConfig({
  test: {
    pool: "forks",
    poolOptions: { forks: { execArgv: ["--no-node-snapshot"] } },
    testTimeout: 20_000,
  },
});
