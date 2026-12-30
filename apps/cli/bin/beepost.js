#!/usr/bin/env node
// beepost (US-H1.7): runs src/main.ts with tsx and --no-node-snapshot, which isolated-vm (the runner's script sandbox,
// US-H1.5) needs on Node 20 and later. Its exit code is the CLI's: 0 passed, 1 failed, 2 couldn't run.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const child = spawn(process.execPath, ["--no-node-snapshot", "--import", import.meta.resolve("tsx"), main, ...process.argv.slice(2)], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("error", (e) => {
  console.error(`beepost: ${e.message}`);
  process.exit(2);
});
child.on("exit", (code) => process.exit(code ?? 2));
