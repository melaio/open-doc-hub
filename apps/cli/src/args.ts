// beepost's command line (US-H1.7): `beepost run <notebook> [options]`, with Melaio's option names where Melaio's CLI
// (gitmama-core call run, beequest/cli.ts) has the same option: --env, --profile, --env-var, --reporter, --out.

/** A usage, auth or network error: the run couldn't start, exit code 2 (AC3). */
export class CliError extends Error {
  override name = "CliError";
}

export interface RunArgs {
  /** <workspace>/<collection>/<file> on a hub (--hub), else a request or flow notebook file */
  notebook: string;
  hub?: string;
  /** on a hub: an env notebook of the collection; else an env file */
  env?: string;
  profile?: string;
  /** --var and --env-var: over the environment's and the profile's variables, for this run (AC5) */
  vars: Record<string, string>;
  /** the values given with --env-var: masked as secrets (AC6) */
  secretVars: string[];
  /** local files: the collection's folder, that a flow's request steps are named from */
  root?: string;
  cli: boolean;
  junit: boolean;
  /** the JUnit report's file (AC4) */
  out: string;
}

export const USAGE = `Usage: beepost run <notebook> [options]
       beepost mcp --hub <url>
       beepost links --hub <url> --workspace <name>
  <notebook>            with --hub: <workspace>/<collection>/<file>; else a request or flow notebook file
  --hub <url>           the Beepost Hub that runs it; BEEPOST_TOKEN holds an API token of the hub
  --env <name|file>     the environment: with --hub an env notebook of the collection, else its file
  --profile <name>      the environment's profile to run as (its name or id)
  --var key=value       a variable over the environment's, for this run (repeatable; local files only)
  --env-var key=value   the same, its value kept secret: masked in the output and the report
  --root <dir>          local files: the collection's folder, that a flow's request steps are named from
                        (default: the notebook's folder)
  --reporter <list>     cli, junit (comma-separated; default: cli)
  --out <file>          where the JUnit report is written (default: report.xml)
  -h, --help            this help
beepost mcp: an MCP server on stdin and stdout for AI assistants, forwarded to the hub's /mcp. BEEPOST_TOKEN holds
an API token of the hub; it is never an argument.
Local secrets: BEEPOST_SECRET_<KEY>=value sets the environment's variable KEY (by name, any case) as a secret.
Exit code: 0 every request succeeded and every test passed, 1 a test failed or a request errored,
2 a usage, auth or network error.`;

/** `beepost mcp`'s arguments (US-H4.8). One it doesn't know isn't in the message: it may be a token (AC3). */
export function parseMcpArgs(argv: string[]): { hub: string } | "help" {
  let hub: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "-h" || k === "--help") return "help";
    if (k === "--hub") hub = argv[++i];
    else if (k.startsWith("--hub=")) hub = k.slice("--hub=".length);
    else throw new CliError("beepost mcp takes only --hub <url>; the token is read from BEEPOST_TOKEN");
  }
  if (!hub) throw new CliError("which hub? beepost mcp --hub <url>");
  return { hub };
}

export function parseArgs(argv: string[]): RunArgs | "help" {
  const [cmd, ...rest] = argv;
  if (cmd === "-h" || cmd === "--help" || cmd === "help") return "help";
  if (cmd === undefined) throw new CliError("which command? beepost run <notebook> [options]");
  if (cmd !== "run") throw new CliError(`no command “${cmd}”: beepost run <notebook> [options] or beepost mcp --hub <url>`);
  const a: RunArgs = { notebook: "", vars: {}, secretVars: [], cli: true, junit: false, out: "report.xml" };
  let outGiven = false;
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i];
    const eq = k.startsWith("--") ? k.indexOf("=") : -1;
    const name = eq > 0 ? k.slice(0, eq) : k;
    const val = (): string => {
      if (eq > 0) return k.slice(eq + 1);
      const v = rest[++i];
      if (v === undefined) throw new CliError(`${name} needs a value`);
      return v;
    };
    switch (name) {
      case "--hub": a.hub = val(); break;
      case "--env": a.env = val(); break;
      case "--profile": a.profile = val(); break;
      case "--var":
      case "--env-var": {
        const v = val(), at = v.indexOf("="), key = at > 0 ? v.slice(0, at).trim() : "";
        // the value isn't in the message: it may be a secret
        if (!key) throw new CliError(`${name} takes key=value`);
        a.vars[key] = v.slice(at + 1);
        if (name === "--env-var") a.secretVars.push(v.slice(at + 1));
        break;
      }
      case "--root": a.root = val(); break;
      case "--reporter":
      case "--reporters": {
        a.cli = a.junit = false;
        for (const r of val().split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
          if (r === "cli") a.cli = true;
          else if (r === "junit") a.junit = true;
          else throw new CliError(`no reporter “${r}”: cli, junit`);
        }
        if (!a.cli && !a.junit) throw new CliError("--reporter takes cli, junit");
        break;
      }
      case "--out": a.out = val(); outGiven = true; break;
      case "-h":
      case "--help": return "help";
      default:
        if (k.startsWith("-")) throw new CliError(`unknown option ${name}`);
        if (a.notebook) throw new CliError(`one notebook at a time: “${a.notebook}” and “${k}”`);
        a.notebook = k;
    }
  }
  if (!a.notebook) throw new CliError("which notebook? beepost run <notebook> [options]");
  if (a.profile && !a.env) throw new CliError("--profile needs --env");
  if (outGiven && !a.junit) throw new CliError("--out is where the JUnit report goes: add --reporter junit");
  if (!a.out.trim()) throw new CliError("--out needs a file");
  if (a.hub !== undefined) {
    if (Object.keys(a.vars).length) throw new CliError("--var and --env-var run with local files only: the hub's run (API-RUN-START) takes no variables");
    if (a.root !== undefined) throw new CliError("--root is for local files: on a hub the collection is in the notebook's path");
  }
  return a;
}
