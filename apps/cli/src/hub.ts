// A notebook run on a Beepost Hub (US-H1.7/AC1): API-RUN-START with BEEPOST_TOKEN, an API token of the hub (US-H1.3).
// The hub puts the env's secret values in and masks them in its answer (US-H1.5/AC7): they never reach the CI job.
import { Agent, fetch } from "undici";
import type { RunResult } from "@beepost-hub/runner";
import { CliError, type RunArgs } from "./args";

/** A hub's notebooks are .json files: `staging` is `staging.json`. */
const asJson = (file: string) => (file.endsWith(".json") ? file : `${file}.json`);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** <workspace>/<collection>/<file>; the file may be in a subfolder of the collection. */
export function hubTarget(notebook: string): { ws: string; col: string; file: string } {
  const parts = notebook.replace(/^\/+/, "").split("/");
  if (parts.length < 3 || parts.some((p) => !p)) throw new CliError(`on a hub the notebook is <workspace>/<collection>/<file>, not “${notebook}”`);
  return { ws: parts[0], col: parts[1], file: asJson(parts.slice(2).join("/")) };
}

/** --hub's URL, ending in / so the API's paths go under it (a hub served under a path too). */
export function hubUrl(hub: string): URL {
  let u: URL;
  try {
    u = new URL(hub);
  } catch {
    throw new CliError(`--hub takes the hub's URL (https://…), not “${hub}”`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new CliError(`--hub takes the hub's URL (https://…), not “${hub}”`);
  if (!u.pathname.endsWith("/")) u.pathname += "/";
  u.search = "";
  u.hash = "";
  return u;
}

const causeOf = (e: unknown): string => {
  const c = (e as { cause?: unknown } | undefined)?.cause;
  return c instanceof Error ? c.message : e instanceof Error ? e.message : String(e);
};

const isResult = (v: unknown): v is RunResult => {
  const o = obj(v);
  return (o.state === "ok" || o.state === "failed") && typeof o.name === "string" && Array.isArray(o.steps);
};

/** API-RUN-START — runs <workspace>/<collection>/<file> on the hub with --env and --profile; the run's result, its
 *  secret values masked by the hub. */
export async function runOnHub(a: RunArgs, env: Record<string, string | undefined>): Promise<RunResult> {
  const token = env.BEEPOST_TOKEN?.trim();
  if (!token) throw new CliError("BEEPOST_TOKEN is not set: give it an API token of the hub");
  const { ws, col, file } = hubTarget(a.notebook);
  const base = hubUrl(a.hub ?? "");
  const url = new URL(`api/workspaces/${encodeURIComponent(ws)}/collections/${encodeURIComponent(col)}/run`, base);
  const body = { notebook: file, ...(a.env ? { env: asJson(a.env) } : {}), ...(a.profile ? { profile: a.profile } : {}) };
  // A flow may run for minutes (HUB_RUN_FLOW_TIMEOUT_MS): no time limit on the answer here; the CI job has its own.
  const agent = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
  let status: number;
  let text: string;
  try {
    const res = await fetch(url, {
      method: "POST",
      dispatcher: agent,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    });
    status = res.status;
    text = await res.text();
  } catch (e) {
    throw new CliError(`can't reach the hub at ${base.origin}: ${causeOf(e)}`);
  } finally {
    await agent.close();
  }
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    answer = undefined;
  }
  const error = obj(answer).error;
  const said = typeof error === "string" ? error : text.trim().slice(0, 200) || `HTTP ${status}`;
  if (status === 401) throw new CliError(`the hub refused BEEPOST_TOKEN (401): ${said}`);
  if (status === 403) throw new CliError(`BEEPOST_TOKEN may not run notebooks in ${ws} (403): ${said}`);
  if (status !== 200) throw new CliError(`the hub answered ${status}: ${said}`);
  if (!isResult(answer)) throw new CliError(`${base.origin} answered something that isn't a run result: is it a Beepost Hub?`);
  return answer;
}
