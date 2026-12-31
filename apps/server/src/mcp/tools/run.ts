// The MCP tool that runs a notebook (US-H4.5), through the code of API-RUN-START: secrets put in and masked on the server
// (AC2), every address checked by the runner's guard (AC3), the runner's time limits (AC4).
import type { RunResponse, StepRun } from "@beepost-hub/runner";
import { z } from "zod";
import { startRun, type RunDeps } from "../../routes/run";
import { tool, type Tool } from "../tools";

/** AC1: a response body in the result, at most, in bytes. */
const MAX_BODY = 64 * 1024;

/** The response with its body cut to MAX_BODY, never inside a character. It is masked already, so no part of a secret is left at the cut. */
function responseOf(res: RunResponse) {
  const bytes = Buffer.from(res.body);
  const cut = bytes.length > MAX_BODY;
  return {
    status: res.status,
    headers: res.headers,
    // stream: leaves out a character the cut went through.
    body: cut ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes.subarray(0, MAX_BODY), { stream: true }) : res.body,
    ...(res.base64 ? { base64: true } : {}),
    ...(cut ? { truncated: true, size: res.size } : {}),
  };
}

const stepOf = (s: StepRun) => ({
  name: s.name,
  status: s.state,
  durationMs: s.ms ?? 0,
  ...(s.error ? { error: s.error } : {}),
  assertions: s.tests.map((t) => ({ name: t.name, passed: t.ok, ...(t.error ? { error: t.error } : {}) })),
  ...(s.res ? { response: responseOf(s.res) } : {}),
});

const ROWS = z.array(z.record(z.string(), z.unknown())).optional();

export function runTools(deps: RunDeps): Tool[] {
  return [
    tool({
      name: "run_notebook",
      description: "Runs a request or flow notebook on the hub (API-RUN-START) and returns each step's name, status (ok, failed or skipped), duration, assertions and response; a body over 64 KB is cut. A failed run is a result with status failed and its error, and a run over the time limit has the steps that finished. Secret values are used but shown as ••••. An error starting with \"blocked:\" means the hub's administrator doesn't allow that address: running again doesn't change it.",
      apiId: "API-RUN-START",
      input: {
        collection: z.string().describe("The collection's name, from list_collections"),
        notebook: z.string().describe("The request or flow notebook's path in the collection, e.g. auth/login.json"),
        env: z.string().optional().describe("The path of the env notebook, in the same collection, whose variables the run uses"),
        profile: z.string().optional().describe("A profile of that env, by its id or name; needs env"),
        request: z.object({
          method: z.string().optional(),
          url: z.string().optional(),
          params: ROWS,
          headers: ROWS,
          body: z.record(z.string(), z.unknown()).optional(),
          auth: z.record(z.string(), z.unknown()).optional(),
        }).strict().optional().describe("For a request notebook: fields that replace the notebook's own for this run only, in the format notebook_format describes; nothing is saved"),
      },
      target: (a) => `${a.collection}/${a.notebook}`,
      handler: async ({ collection, ...body }, { ws }) => {
        const { result } = await startRun(deps, { ws, col: collection }, body);
        return {
          status: result.state,
          ...(result.error ? { error: result.error } : {}),
          durationMs: result.ms,
          steps: result.steps.map(stepOf),
        };
      },
    }),
  ];
}
