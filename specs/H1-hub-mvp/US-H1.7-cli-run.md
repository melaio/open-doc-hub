---
id: US-H1.7
title: beepost CLI for CI
fr: FR-H1.3
persona: DEV
priority: M
status: done
after: [US-H1.5]
touches: [apps/cli, .github/workflows/ci.yml, pnpm-lock.yaml]
---
# US-H1.7 — beepost CLI for CI

> [H1](spec.md) · **FR-H1.3 Running** — `beepost run <notebook> --env x` runs a notebook from the hub or from local files and fails the build when it fails.

## User story

As a developer, I want to run my team's notebooks in a CI job with one command, so that API checks break the build the same way they fail in Melaio and on the hub.

## Acceptance criteria

- [x] **AC1** `beepost run <workspace>/<collection>/<file> --env <name> --hub <url>` with `BEEPOST_TOKEN` set runs the notebook on the hub (API-RUN-START) and prints each request or step with status, time and test results.
- [x] **AC2** `beepost run ./path/flow.json --env ./path/env.json` without `--hub` runs local files with `packages/runner`; secrets come from `BEEPOST_SECRET_<KEY>` env vars.
- [x] **AC3** The exit code is 0 when every request succeeds and every test passes, 1 when a test fails or a request errors, and 2 for usage, auth or network errors.
- [x] **AC4** `--reporter junit --out report.xml` writes a JUnit file with one test case per request/step and test, readable by GitHub Actions and GitLab.
- [x] **AC5** `--var key=value` overrides an environment variable for that run; `--profile <name>` picks an env profile.
- [x] **AC6** Secret values never appear in the CLI's output or report, in either mode.

## Implementation notes

- Look at `melaio-one/frontend/src/lib/beequest/cli.ts` and `report.ts` for what Melaio already does, and keep the same option names where they exist.
- Published to npm as `@beepost/cli` (binary `beepost`) and included in the Docker image.

## Required tests

- `apps/cli/test/run-local.test.ts` (AC2, AC3, AC5, AC6) — against a local mock server
- `apps/cli/test/run-hub.test.ts` (AC1, AC3) — against a test server instance
- `apps/cli/test/junit.test.ts` (AC4) — validates the XML against the JUnit schema
