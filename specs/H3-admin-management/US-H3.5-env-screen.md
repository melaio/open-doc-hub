---
id: US-H3.5
title: Env and secrets screen per workspace
fr: FR-H3.3
persona: USER
priority: M
status: done
after: []
touches: [apps/server/src/routes/secrets.ts, apps/server/src/secrets/service.ts, apps/server/src/storage/store.ts, apps/server/src/auth/roles.ts, apps/web/src/api.ts, apps/web/src/screens/WorkspaceEnv.tsx]
---
# US-H3.5 — Env and secrets screen per workspace

> [H3](spec.md) · **FR-H3.3 Env and secrets** — one place to see every env of a workspace and which secrets are missing.

## User story

As a workspace editor, I want one screen listing every env notebook of the workspace with its profiles and which variables are set, so that I can find and fill missing secrets and remove stale ones without opening each notebook.

## Acceptance criteria

- [x] **AC1** API-ENV-LIST returns, for a member, every env notebook in the workspace's collections with its profiles and variables (name, secret or plain, set or not), never a secret value.
- [x] **AC2** API-SECRET-DELETE by an editor removes the stored value of one variable (env, profile, name); the file keeps `secret: true` with `""` and API-ENV-LIST then shows it as not set. A viewer gets 403.
- [x] **AC3** SCR-WORKSPACE-ENV groups variables by collection, env and profile, marks unset secrets, and lets an editor Set (API-SECRET-SET), Reveal (API-SECRET-REVEAL) and Delete (API-SECRET-DELETE); a viewer sees names and status only.
- [x] **AC4** A secret whose variable is no longer in the env notebook is listed as stale and can be deleted.

## Required tests

- `apps/server/test/env-list.test.ts` (AC1, AC2, AC4)
- `apps/server/test/roles.test.ts` (rows for the new endpoints)
- `apps/web` screen test for SCR-WORKSPACE-ENV (AC3)
