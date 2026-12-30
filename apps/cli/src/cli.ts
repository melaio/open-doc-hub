// beepost run (US-H1.7): a notebook run on a Beepost Hub (--hub, AC1) or from local files (AC2); each request or step
// printed with its status, time and tests; a JUnit report on demand (AC4); and the exit code CI reads (AC3): 0 every
// request succeeded and every test passed, 1 a test failed or a request errored, 2 it couldn't run. Every secret value
// known here is masked in every line, error and report (AC6); a hub masks its env's own before it answers (US-H1.5/AC7).
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { maskSecrets, type RunResult } from "@beepost-hub/runner";
import { USAGE, parseArgs, type RunArgs } from "./args";
import { hubUrl, runOnHub } from "./hub";
import { SECRET_PREFIX, runLocal } from "./local";
import { junitOf, linesOf, summaryOf } from "./report";

export interface CliIO {
  /** the process's environment: BEEPOST_TOKEN, BEEPOST_SECRET_<KEY> */
  env: Record<string, string | undefined>;
  /** where relative paths start */
  cwd: string;
  out(line: string): void;
  err(line: string): void;
}

export const EXIT = { passed: 0, failed: 1, error: 2 } as const;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs the command line; its exit code. */
export async function cli(argv: string[], io: CliIO): Promise<number> {
  // The secret values known here: masked in whatever is printed or written, an error's message too.
  const hidden: string[] = [];
  const out = (line: string) => io.out(maskSecrets(line, hidden));
  const err = (line: string) => io.err(maskSecrets(line, hidden));
  for (const [name, value] of Object.entries(io.env)) {
    if (value && (name === "BEEPOST_TOKEN" || name.startsWith(SECRET_PREFIX))) hidden.push(value);
  }
  let a: RunArgs;
  try {
    const parsed = parseArgs(argv);
    if (parsed === "help") {
      io.out(USAGE);
      return EXIT.passed;
    }
    a = parsed;
  } catch (e) {
    err(`beepost: ${errMsg(e)}`);
    err("Run beepost --help for the options.");
    return EXIT.error;
  }
  hidden.push(...a.secretVars);
  const at = new Date();
  let r: RunResult;
  try {
    r = a.hub !== undefined ? await runOnHub(a, io.env) : await runLocal(a, io, hidden);
  } catch (e) {
    err(`beepost: ${errMsg(e)}`);
    return EXIT.error;
  }
  r = maskSecrets(r, hidden);
  if (a.cli) for (const line of linesOf(r, a.hub !== undefined ? `on ${hubUrl(a.hub).origin}` : "local files")) out(line);
  else out(summaryOf(r));
  if (a.junit) {
    const path = resolve(io.cwd, a.out);
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, maskSecrets(junitOf(r, at), hidden));
    } catch (e) {
      err(`beepost: can't write the JUnit report ${a.out}: ${errMsg(e)}`);
      return EXIT.error;
    }
    out(`JUnit report: ${a.out}`);
  }
  return r.state === "ok" ? EXIT.passed : EXIT.failed;
}
