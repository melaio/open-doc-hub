---
id: US-H4.5
title: Run tool
fr: FR-H4.4
persona: DEV
priority: M
status: done
after: [US-H4.4]
touches: [apps/server/src/mcp/tools/run.ts, apps/server/test/mcp-run.test.ts, apps/server/src/routes/run.ts, apps/server/src/app.ts]
---
# US-H4.5 — Run tool

> [H4](spec.md) · **FR-H4.4 Running** — the AI checks what it wrote by running it.

## User story

As a developer, I want my assistant to run the request or flow it wrote and read the result, so that it can fix it until it passes.

## Acceptance criteria

- [x] **AC1** `run_notebook` (API-RUN-START) takes collection, notebook, optional env, profile and request, and returns per step: name, status, duration, assertions passed or failed, and the response status, headers and body truncated to 64 KB.
- [x] **AC2** Secret values (notebook env and workspace-shared env) are injected on the server and masked in every returned field, as in US-H1.5.
- [x] **AC3** A target outside the SSRF allowlist fails that step with the allowlist message; the run is not retried around it.
- [x] **AC4** A run longer than the runner's timeout returns what finished and a timeout error.

## Required tests

- `apps/server/test/mcp-run.test.ts`: a passing flow, a secret that appears masked, a blocked host, a timeout (AC1–AC4)
