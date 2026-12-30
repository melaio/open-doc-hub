# Report — US-H1.5 Server-side runner with SSRF allowlist

## What changed

- `packages/runner` (new, shared with the CLI of US-H1.7):
  - `run.ts`, `model.ts`: ports of Melaio's `beequest/run.ts` and `model.ts`. Function bodies are kept as Melaio writes them; each difference is marked `hub:`. `runNotebook` runs a request or flow notebook under its time limit and masks every secret value in what it returns.
  - `script.ts` + `sandbox.js`: Melaio's `script.worker.ts`, run in a fresh `isolated-vm` isolate per script (decision of 2026-12-01). It has no `require`, `process`, file system, network or timers. A script is stopped at its time limit by disposing the isolate.
  - `net.ts`: `NetGuard`. An IP written in the URL is checked before connecting. A host name is checked in the connection's own DNS lookup, so the address checked is the address used (no DNS rebinding).
  - `send.ts`: `undici`, with redirects followed as Go's `http.Client` does (Melaio's core): at most 10, and credentials dropped on a redirect to another domain. Each redirect is checked by the guard. Request time and body size limits apply.
  - `mask.ts`, `env.ts`, `limits.ts`.
  - `scripts/golden.ts` writes `test/golden/melaio-run.json` from Melaio's own `run.ts` (AC3).
- `apps/server/src/routes/run.ts`: `API-RUN-START`, POST `/api/workspaces/:ws/collections/:col/run` with `{ notebook, env?, profile? }`. Access: viewer. It answers the run's result with every secret value as `••••`, and logs the run (user, notebook, env, state), never a value.

## Outside touches

- `apps/server/src/storage/store.ts`: `runInputs` returns the notebook, the collection's request notebooks and the env data with the stored secret values put back. Only the runner sees them. Needed by AC1 and AC7.
- `apps/server/src/auth/roles.ts`: `"API-RUN-START": "viewer"`. Without it the route can't be registered; viewers run per the spec decision of 2026-11-30.
- `apps/server/test/roles.test.ts`: one row for `API-RUN-START`. The file's first test requires every `ACCESS` id to be tested. **Changes a US-H1.3 test: to review.**
- `apps/server/test/hub.ts`: test hubs run with `denyPublic` and a resolver that answers 203.0.113.1, so no test does DNS or reaches the network. A test passes `run` to allow its own mock server. **Changes how every test hub runs: to review.**
- `apps/server/src/app.ts`, `config.ts`, `main.ts`:
  - New env vars: `HUB_RUN_ALLOW`, `HUB_RUN_DENY_PUBLIC`, `HUB_RUN_TIMEOUT_MS` (30 s), `HUB_RUN_FLOW_TIMEOUT_MS` (5 min), `HUB_RUN_MAX_BODY_BYTES` (5 MB) and `HUB_RUN_SCRIPT_TIMEOUT_MS` (5 s), from the spec NFR "Limits".
  - An invalid `HUB_RUN_ALLOW` stops the start-up.
  - The guard is built and closed with the app, and the route is registered.
- `apps/server/package.json`: depends on `@beepost-hub/runner`. `start` runs `node --no-node-snapshot --import tsx`, because `isolated-vm` needs `--no-node-snapshot` on Node 20 and later.
- `apps/server/vitest.config.ts`: tests run in forks with `--no-node-snapshot`, for the same reason.
- `pnpm-workspace.yaml`: `allowBuilds: isolated-vm: true`, so its native install script runs.
- `pnpm-lock.yaml`: new dependencies `isolated-vm` 6.2.0, `undici` 7.30.2, and `esbuild` 0.28.2 (dev, for the golden build).
- `.github/workflows/ci.yml`: typechecks and tests `@beepost-hub/runner`.

## Verification

- **AC1** `packages/runner/test/request.test.ts` › "resolves {{variables}}, injects the secret on the server and returns status, headers, body, timing and tests": the mock got `POST /users/ann?q=ann`, body `{"name": "ann"}`, `x-api-key: sk-live-123456`. The result has status 200 `OK`, the response headers, the body, `size`, `timeMs`, `ms` and both tests passed; the secret appears nowhere in it. Also covered: a profile by id or by name, a failing test (`1 of 2 tests failed`), the before-sending script, an undefined variable, and bearer auth. Through the API, `run-mask.test.ts` shows the env's stored secret values are put in on the server for each role, and the answer carries `X-Api-Id: API-RUN-START`.
- **AC2** `packages/runner/test/flow.test.ts` › "runs the steps in order, hands each result on and lists every step": the steps run in the order `login, pick, check, wait, other, me`, with states `ok, ok, ok, ok, skipped, ok`. The script step gets `bee.input` and hands on its output; the branch takes `c1`, and the other way is skipped with "Not on the way the branch took". The wait step takes ≥ 45 ms, and `{{steps.login.body.token}}` reaches the server as `Bearer tok-ann`. Also tested: the else way, a script that throws (`pick: boom`, later steps skipped), an unsupported step type, and a flow that goes in a circle.
- **AC3** `pnpm golden` bundles Melaio's `run.ts` with esbuild, the way its CLI is built, with `../ipc` stubbed to an in-memory mock API. It runs 8 cases (5 requests, 3 flows) into `test/golden/melaio-run.json`, deliberate failures included (e.g. `expected "/users/ann" to be "/users/bob"`). The AC3 blocks in `request.test.ts` and `flow.test.ts` run the same cases through the hub's runner against a real HTTP mock. For each step they compare with `toEqual`: state, error, branch, missing variables, status, method, URL, headers, body, and every test's name, pass/fail and message. Melaio's result is first masked as the hub masks it (AC7). `pnpm golden:check` → `same`.
- **AC4** `packages/runner/test/ssrf.test.ts`:
  - Blocked, with nothing sent: 127.0.0.1, 127.1.2.3, `2130706433`, ::1, 10.0.0.5, 172.16.0.1, 172.31.255.254, 192.168.1.1, 169.254.169.254, fc00::1, fd12:3456::1 and ::ffff:127.0.0.1. The error reads `blocked: <address> is a private, loopback or link-local address (HUB_RUN_ALLOW lets it through)`.
  - Blocked after DNS resolution: `evil.test` resolving to 127.0.0.1, and real `localhost` through the system resolver.
  - Blocked on a redirect, with only the first request reaching the mock: a redirect to 169.254.169.254, and a redirect to a name resolving to 127.0.0.2.
  - Through the API, `run-mask.test.ts` shows a request to the metadata address is blocked.
- **AC5** `packages/runner/test/ssrf.test.ts`:
  - A CIDR (`127.0.0.0/30`) and a host name (`api.internal`) listed in `HUB_RUN_ALLOW` reach the mock; `other.internal`, at the same address, stays blocked.
  - Public addresses are allowed by default.
  - With `denyPublic`, only listed hosts and CIDRs pass, e.g. `blocked: public.test → 203.0.113.10 is not in HUB_RUN_ALLOW (HUB_RUN_DENY_PUBLIC=true)`.
  - A bad entry is refused.
  - `run-mask.test.ts` shows `configFromEnv` reads `HUB_RUN_ALLOW` and `HUB_RUN_DENY_PUBLIC=true`, and the hub refuses to start with `10.0.0.0/99`.
- **AC6** `packages/runner/test/sandbox.test.ts`:
  - `for (;;) {}` in a test, and `while (true) {}` after an `await`, stop with `the script ran longer than 0.3 s and was stopped` in about 300 ms.
  - The memory limit stops a script: `the script used more than 16 MB and was stopped`.
  - A script sees `typeof process`, `require` and `fetch` as `undefined`, even through `Function(...)` and `bee.constructor.constructor(...)`, and `import("node:fs")` fails. Its globals hold no `process`, no `require` and no environment variable value.
- **AC7** `apps/server/test/run-mask.test.ts`, for viewer, editor and owner: the mock gets the real key and the profile's password. The answer shows each as `••••`: the response header `x-echo-key`, `x-api-key` and the JSON body inside the response body, and the request's `X-Api-Key` header. Neither value appears anywhere in the answer. A binary (base64) body is masked in its bytes.
- **AC8** `packages/runner/test/sandbox.test.ts`:
  - A request over `requestMs: 200` fails with `the request went over its time limit (200 ms)`.
  - A 2 MB body over `bodyBytes: 1 MB` fails with `the response body went over the size limit (1 MB)`.
  - A flow over `flowMs: 300` fails with `the flow went over its time limit (300 ms)`, on the step that was running and on the skipped one; a spinning script is stopped by the flow's limit too.

### Commands and results

The story's `## Required tests`, each file run on its own from the repository root:

| Required test | ACs | Command | Output |
|---|---|---|---|
| `packages/runner/test/request.test.ts` | AC1, AC3 | `pnpm --dir packages/runner exec vitest run test/request.test.ts` | `Test Files  1 passed (1)` · `Tests  13 passed (13)` |
| `packages/runner/test/flow.test.ts` | AC2, AC3 | `pnpm --dir packages/runner exec vitest run test/flow.test.ts` | `Test Files  1 passed (1)` · `Tests  8 passed (8)` |
| `packages/runner/test/ssrf.test.ts` | AC4, AC5 | `pnpm --dir packages/runner exec vitest run test/ssrf.test.ts` | `Test Files  1 passed (1)` · `Tests  22 passed (22)` |
| `packages/runner/test/sandbox.test.ts` | AC6, AC8 | `pnpm --dir packages/runner exec vitest run test/sandbox.test.ts` | `Test Files  1 passed (1)` · `Tests  9 passed (9)` |
| `apps/server/test/run-mask.test.ts` | AC7 | `pnpm --dir apps/server exec vitest run test/run-mask.test.ts` | `Test Files  1 passed (1)` · `Tests  8 passed (8)` |

The same files together, and the typechecks:

| Command | Result |
|---|---|
| `cd packages/runner && npx tsc --noEmit` | no errors |
| `cd packages/runner && npx vitest run test/request.test.ts test/flow.test.ts test/ssrf.test.ts test/sandbox.test.ts` | 4 files, 52 passed, 0 failed (request 13, flow 8, ssrf 22, sandbox 9) |
| `cd packages/runner && pnpm golden:check` | `same …/test/golden/melaio-run.json` |
| `cd apps/server && npx tsc --noEmit` | no errors |
| `cd apps/server && npx vitest run test/run-mask.test.ts test/roles.test.ts test/secrets.test.ts test/secrets-roles.test.ts test/auth.test.ts` | 5 files, 178 passed, 0 failed (`run-mask` alone: 8 passed) |

The project's checks, the steps of `.github/workflows/ci.yml`. All of them ran, because `test/hub.ts` (every test hub) changed:

| Command | Result |
|---|---|
| `pnpm --filter @beepost-hub/format test` | 3 files, 53 passed, 0 failed |
| `pnpm --filter @beepost-hub/runner typecheck` | `tsc --noEmit`, no errors |
| `pnpm --filter @beepost-hub/runner test` | 4 files, 52 passed, 0 failed |
| `pnpm --filter @beepost-hub/server typecheck` | `tsc --noEmit`, no errors |
| `pnpm --filter @beepost-hub/server test` | 9 files, 236 passed, 0 failed |

The server tests ran on SQLite. Postgres (`HUB_DATABASE_URL`) was not run locally; the CI matrix runs the same files there. `golden:check` needs the melaio-one checkout, so it isn't in CI (same as US-H1.1's golden check).

## Left out, and why

- **Steps and requests that don't run on the hub yet** — none of them is in an AC. Each one fails with a clear `… don't run on the hub yet` error instead of running:
  - Flow, Loop, TOTP, Save, Set variables, Assert and Crypto steps
  - GraphQL, gRPC, WebSocket/SSE, multipart and file bodies
  - Digest, AWS SigV4 and OAuth2 auth
- **"Run a request or flow when…"** isn't run either; the step's console says so.
- **No cookie jar, no Vault**: an env's `vault` is ignored. What `bee.env.set()` sets lasts for the run only.
- **Extra blocked ranges**: beyond the ones AC4 names, the guard also blocks 0.0.0.0/8 ("this host"), 100.64.0.0/10 (carrier-grade NAT), fe80::/10 (IPv6 link-local) and `::`. None of them is public internet. **To review.**
- **Masking**: a secret value shorter than 3 characters is not masked; masking it would mask everything. Its URL-encoded and JSON-escaped forms are masked too.

## Follow-ups

- Port the remaining step types, starting with Set variables and Assert (`checks.ts`), and add a golden case for each.
- `bee.env.set()` could be written back to the env notebook, once a decision says whether a run may change it.
