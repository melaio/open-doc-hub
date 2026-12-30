---
id: US-H1.5
title: Server-side runner with SSRF allowlist
fr: FR-H1.3
persona: USER
priority: M
status: done
after: [US-H1.4]
touches: [packages/runner, apps/server/src/routes/run.ts, apps/server/test/run-mask.test.ts, specs/H1-hub-mvp/reports/US-H1.5.md, apps/server/src/storage/store.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/src/config.ts, apps/server/src/main.ts, apps/server/package.json, apps/server/vitest.config.ts, apps/server/test/hub.ts, apps/server/test/roles.test.ts, pnpm-workspace.yaml, pnpm-lock.yaml, .github/workflows/ci.yml]
---
# US-H1.5 — Server-side runner with SSRF allowlist

> [H1](spec.md) · **FR-H1.3 Running** — run a request or a flow on the hub with an environment, `{{variables}}` and `steps.<name>.body.x`, inside a sandbox that cannot reach internal networks unless allowed.

## User story

As a team member, I want to run a request or a flow on the hub with a chosen environment, so that I get the same result as in Melaio without exposing secrets or letting a notebook reach the hub's internal network.

## Acceptance criteria

- [x] **AC1** Running a request (API-RUN-START, `{ notebook, env, profile? }`) resolves `{{variables}}` from the environment, injects secrets on the server, and returns status, headers, body, timing and test results.
- [x] **AC2** Running a flow executes its steps in order; a later step reads an earlier one with `{{steps.<name>.body.field}}`, script, branch and wait steps behave as in Melaio, and the result lists every step.
- [x] **AC3** For the same notebook, environment and a mock server, the runner's result equals Melaio's `beequest/run.ts` result (same resolved URL, headers, body and pass/fail per test).
- [x] **AC4** A request to 127.0.0.1, ::1, 10/8, 172.16/12, 192.168/16, 169.254/16 (metadata), fc00::/7 or a host name resolving to one of them is blocked with a clear error, checked after DNS resolution and on every redirect.
- [x] **AC5** An address or host listed in `HUB_RUN_ALLOW` (CIDRs and host names, comma-separated) is allowed; everything else on the public internet is allowed by default, and `HUB_RUN_DENY_PUBLIC=true` makes the allowlist the only way out.
- [x] **AC6** A test script that loops forever is stopped at the script time limit, and a script cannot read the file system, environment variables or `process`.
- [x] **AC7** Secret values that appear verbatim in the returned headers or body are replaced by `••••` for every role.
- [x] **AC8** A run over the time limit or a response over the size limit stops with an error naming the limit.

## Implementation notes

- `packages/runner` is shared with the CLI (US-H1.7). Port `melaio-one/frontend/src/lib/beequest/run.ts` and `script.ts`, swapping the transport for a Node `undici` agent whose `connect` checks the resolved IP (stops DNS-rebinding tricks).
- Script sandbox: `isolated-vm` (memory and time limits); `node:vm` is not a security boundary. Confirm the choice before coding.
- The runner runs in-process for the MVP; it does not queue runs.

## Required tests

- `packages/runner/test/request.test.ts`, `flow.test.ts` (AC1, AC2, AC3) — against a local mock server, with the SSRF check off for that host only
- `packages/runner/test/ssrf.test.ts` (AC4, AC5) — including a DNS name resolving to 127.0.0.1 and a redirect to 169.254.169.254
- `packages/runner/test/sandbox.test.ts` (AC6, AC8)
- `apps/server/test/run-mask.test.ts` (AC7)

## Decisions

- 2026-12-01 · Story US-H1.5 asks to confirm the script sandbox before coding (AC6: stop infinite loops, no fs/env/process). packages/runner is also used by the `beepost` CLI (US-H1.7, published to npm and in the Docker image). Which sandbox should run test/script code? → isolated-vm
