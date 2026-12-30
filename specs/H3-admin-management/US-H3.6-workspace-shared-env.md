---
id: US-H3.6
title: Workspace-shared env
fr: FR-H3.3
persona: USER
priority: S
status: done
after: [US-H3.5]
touches: [apps/server/src/db/schema.ts, apps/server/src/secrets, apps/server/src/routes/secrets.ts, apps/server/src/routes/run.ts, apps/server/src/auth/roles.ts, apps/web/src/api.ts, apps/web/src/screens/WorkspaceEnv.tsx]
---
# US-H3.6 — Workspace-shared env

> [H3](spec.md) · **FR-H3.3 Env and secrets** — variables set once for the whole workspace.

## User story

As a workspace editor, I want variables and secrets that every notebook in the workspace can use, so that a shared base URL or token is set once instead of in each env notebook.

## Acceptance criteria

- [x] **AC1** API-WSENV-SET `{name, value, secret}` by an editor stores a workspace variable; a secret one is encrypted like env secrets and never returned by API-WSENV-LIST, which returns names, kind and set status.
- [x] **AC2** API-WSENV-DELETE by an editor removes a workspace variable; viewers get 403 on set and delete.
- [x] **AC3** API-RUN-START resolves `{{name}}` from the workspace variables when the chosen env and profile don't define it; a name defined in both uses the env's value.
- [x] **AC4** A run with no env selected still gets the workspace variables, and their secret values are masked in the run result like other secrets.
- [x] **AC5** SCR-WORKSPACE-ENV has a Workspace section above the env notebooks to add, set and delete shared variables.

## Implementation notes

- New table `workspace_env` (workspace id, name, secret flag, plain value or sealed value, key id); cascade on workspace purge.
- Check whether the CLI (`apps/cli`) resolves env itself; if so, it needs the shared variables too.

## Required tests

- `apps/server/test/workspace-env.test.ts` (AC1–AC4)
- `apps/server/test/roles.test.ts` (rows for the new endpoints)
