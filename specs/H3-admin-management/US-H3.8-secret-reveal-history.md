---
id: US-H3.8
title: Secret reveal history
fr: FR-H3.3
persona: USER
priority: C
status: done
after: [US-H3.5]
touches: [apps/server/src/db/schema.ts, apps/server/src/routes/secrets.ts, apps/server/src/auth/roles.ts, apps/web/src/api.ts, apps/web/src/screens/WorkspaceEnv.tsx]
---
# US-H3.8 — Secret reveal history

> [H3](spec.md) · **FR-H3.3 Env and secrets** — the reveal log of US-H1.4/AC5 kept in the database and shown to owners; not a general audit log.

## User story

As a workspace owner, I want to see who revealed which secret and when, so that I know whose access to rotate after someone leaves or a token leaks.

## Acceptance criteria

- [x] **AC1** Each API-SECRET-REVEAL writes a row (user, time, collection, env, profile, variable), never the value, in addition to the server log.
- [x] **AC2** API-SECRET-HISTORY returns a workspace's rows newest first, filterable by variable and user, to owners only; editors and viewers get 403.
- [x] **AC3** Rows older than 90 days are removed by the daily job.
- [x] **AC4** SCR-WORKSPACE-ENV shows a History tab to owners with the rows and the filters.

## Required tests

- `apps/server/test/reveal-history.test.ts` (AC1–AC3)
- `apps/server/test/roles.test.ts` (rows for the new endpoint)
