// beepost links (US-H9.2/AC4): checks a hub workspace's guides for links that lead to nothing, for CI. Each broken link
// is one line `<page>: <link>`, then a summary; exit code 0 none, 1 some, 2 a usage, auth or network error. The API
// token comes from BEEPOST_TOKEN only and is never printed.
import { fetch } from "undici";
import { CliError } from "./args";
import { EXIT, type CliIO } from "./cli";
import { hubUrl } from "./hub";

export const LINKS_USAGE = `Usage: beepost links --hub <url> --workspace <name>
  Checks the workspace's guides for links that lead to no page, file or endpoint (API-LINK-REPORT).
  BEEPOST_TOKEN holds an API token of the hub; it is never an argument.
Exit code: 0 no broken link, 1 some, 2 a usage, auth or network error.`;

interface Report { checked: number; pages: { path: string; title: string; links: string[] }[] }

export function parseLinksArgs(argv: string[]): { hub: string; workspace: string } | "help" {
  let hub: string | undefined;
  let workspace: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (k === "-h" || k === "--help") return "help";
    if (k === "--hub") hub = argv[++i];
    else if (k.startsWith("--hub=")) hub = k.slice("--hub=".length);
    else if (k === "--workspace") workspace = argv[++i];
    else if (k.startsWith("--workspace=")) workspace = k.slice("--workspace=".length);
    // An unknown argument isn't echoed: it may be a token.
    else throw new CliError("beepost links takes --hub <url> and --workspace <name>; the token is read from BEEPOST_TOKEN");
  }
  if (!hub) throw new CliError("which hub? beepost links --hub <url> --workspace <name>");
  if (!workspace) throw new CliError("which workspace? beepost links --hub <url> --workspace <name>");
  return { hub, workspace };
}

const causeOf = (e: unknown): string => {
  const c = ((e as { cause?: unknown }).cause ?? e) as { message?: string; code?: string };
  return c.message || c.code || String(c);
};

function saidOf(text: string): string {
  try {
    const error = (JSON.parse(text) as { error?: unknown }).error;
    if (typeof error === "string") return error;
  } catch {
    // not JSON
  }
  return text.trim().slice(0, 200) || "nothing";
}

/** Runs the check; its exit code. */
export async function links(argv: string[], io: CliIO): Promise<number> {
  try {
    const a = parseLinksArgs(argv);
    if (a === "help") {
      io.out(LINKS_USAGE);
      return EXIT.passed;
    }
    const token = io.env.BEEPOST_TOKEN?.trim();
    if (!token) throw new CliError("BEEPOST_TOKEN is not set: give it an API token of the hub");
    if (!/^[\x21-\x7e]+$/.test(token)) throw new CliError("BEEPOST_TOKEN is not an API token: it has spaces or special characters");
    // API-LINK-REPORT
    const url = new URL(`api/workspaces/${encodeURIComponent(a.workspace)}/link-report`, hubUrl(a.hub));
    let status: number;
    let text: string;
    try {
      const res = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(120_000) });
      status = res.status;
      text = await res.text();
    } catch (e) {
      throw new CliError(`can't reach the hub at ${url.origin}: ${causeOf(e)}`);
    }
    if (status === 401) throw new CliError(`the hub refused BEEPOST_TOKEN (401): ${saidOf(text)}`);
    if (status < 200 || status >= 300) throw new CliError(`the hub answered ${status}: ${saidOf(text)}`);
    let report: Report;
    try {
      report = JSON.parse(text) as Report;
    } catch {
      throw new CliError(`the hub's answer is not a link report: ${saidOf(text)}`);
    }
    const broken = report.pages.reduce((n, p) => n + p.links.length, 0);
    for (const p of report.pages) for (const l of p.links) io.out(`${p.path}: ${l}`);
    io.out(broken
      ? `${broken} broken link${broken === 1 ? "" : "s"} in ${report.pages.length} of ${report.checked} page${report.checked === 1 ? "" : "s"}`
      : `No broken link in ${report.checked} page${report.checked === 1 ? "" : "s"}`);
    return broken ? EXIT.failed : EXIT.passed;
  } catch (e) {
    io.err(`beepost: ${e instanceof Error ? e.message : String(e)}`);
    return EXIT.error;
  }
}
