# Report — US-H4.5 Run tool

## What changed

- `apps/server/src/mcp/tools/run.ts` (new): `run_notebook` (API-RUN-START).
- `apps/server/src/routes/run.ts`: the route's run moved into `startRun`, which the route and the tool both call.
- `apps/server/src/app.ts`: `/mcp` serves the tool, with the route's SSRF guard and limits.
- `apps/server/test/mcp-run.test.ts` (new): AC1–AC4, called with a viewer's API token.

## Choices

- **A failed run is a result, not a tool error**: it has `status: "failed"`, its `error` and its steps, as API-RUN-START answers 200. A call that can't start (unknown notebook, profile without env) is a tool error.
- **Masked, then cut**: the runner masks the result before the tool cuts the body to 64 KB, so no part of a secret is left at the cut. A cut body has `truncated: true` and `size`, the response's size in bytes. A body that isn't text is base64, and the 64 KB count its base64 text.
- **`request`** takes the fields the route lets a run change (method, url, params, headers, body, auth). Another field is a 400; the route ignores it.
- **A blocked address isn't retried**: the runner already never retries one, whatever the flow step's own `retry` says. No change was needed; a test covers it.

## Outside touches

- `apps/server/src/routes/run.ts`: the tool runs the route's own code, so secrets, masking, allowlist and limits aren't written twice (AC1–AC4; spec NFR "Same code path").
- `apps/server/src/app.ts`: gives the tool to `/mcp`; without it no client sees it (AC1–AC4).

## Quick gate

Run on 2026-12-15:

- `pnpm --filter @beepost-hub/server typecheck`: passed (exit 0, no errors).
- `pnpm --filter @beepost-hub/server build`: passed (exit 0).
- Lint: the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are in `apps/server/test/mcp-run.test.ts`. They have not been run yet; Verify runs them.

- **AC1** "US-H4.5/AC1": a passing flow with every step's fields; a failed assertion; a body cut at 64 KB; a request changed for one run; the calls that are refused.
- **AC2** "US-H4.5/AC2": secrets of the env, its profile and the workspace reach the mock server and come back as •••• in headers, body, assertion message and error, and where the body is cut.
- **AC3** "US-H4.5/AC3": the metadata address fails with the allowlist message; in a flow, a step redirected to it is sent once although it is set to retry.
- **AC4** "US-H4.5/AC4": a flow over its limit returns the finished step with its response and the timeout error; a request over its limit returns the timeout error.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/mcp-run.test.ts` — US-H4.5/AC1, US-H4.5/AC2, US-H4.5/AC3, US-H4.5/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/run-mask.test.ts test/workspace-env.test.ts test/beepost-tool.test.ts` — US-H4.5/AC2

The second command checks that API-RUN-START still behaves as before, now that the tool shares its code.

## Left out and follow-ups

- The result leaves out the request sent, the console logs and the undefined variables that API-RUN-START returns: AC1 doesn't list them.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 12:13: a batch of 3 built stories (US-H4.4, US-H4.5, US-H4.6), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-run.test.ts` pass · exit 0 · 7.4s
- **AC2** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-run.test.ts` pass · exit 0 · 7.4s; [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/run-mask.test.ts test/workspace-env.test.ts test/beepost-tool.test.ts` pass · exit 0 · 3.9s
- **AC3** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-run.test.ts` pass · exit 0 · 7.4s
- **AC4** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-run.test.ts` pass · exit 0 · 7.4s

### V3

`pnpm --filter @beepost-hub/server exec vitest run test/mcp-run.test.ts` — pass · exit 0 · 7.4s · proves US-H4.5/AC1, US-H4.5/AC2, US-H4.5/AC3, US-H4.5/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/mcp-run.test.ts (13 tests) 5539ms
   ✓ US-H4.5/AC4 the time limit > a flow over it returns the steps that finished and the timeout error  2022ms
   ✓ US-H4.5/AC4 the time limit > a request over it returns the timeout error  3019ms

 Test Files  1 passed (1)
      Tests  13 passed (13)
   Start at  12:13:18
   Duration  6.86s (transform 301ms, setup 0ms, collect 1.06s, tests 5.54s, environment 0ms, prepare 65ms)
```

### V4

`pnpm --filter @beepost-hub/server exec vitest run test/run-mask.test.ts test/workspace-env.test.ts test/beepost-tool.test.ts` — pass · exit 0 · 3.9s · proves US-H4.5/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/beepost-tool.test.ts (9 tests) 241ms
 ✓ test/run-mask.test.ts (8 tests) 225ms
 ✓ test/workspace-env.test.ts (4 tests) 203ms

 Test Files  3 passed (3)
      Tests  21 passed (21)
   Start at  12:13:25
   Duration  3.48s (transform 253ms, setup 0ms, collect 2.26s, tests 668ms, environment 0ms, prepare 123ms)
```
