---
id: US-H3.2
title: Trash for workspaces and collections
fr: FR-H3.1
persona: USER
priority: M
status: done
after: [US-H3.1]
touches: [apps/server/src/routes/workspaces.ts, apps/server/src/routes/trash.ts, apps/server/src/storage/store.ts, apps/server/src/db/schema.ts, apps/server/src/search, apps/server/src/config.ts, apps/server/src/main.ts, apps/server/src/auth/roles.ts, apps/web/src/api.ts, apps/web/src/screens/WorkspaceSettings.tsx, apps/web/src/screens/WorkspaceTrash.tsx]
---
# US-H3.2 — Trash for workspaces and collections

> [H3](spec.md) · **FR-H3.1 Workspaces and collections** — delete is a soft delete with a restore window.

## User story

As a workspace owner, I want to delete a workspace or a collection and still be able to bring it back for a while, so that a wrong click never loses a team's notebooks and secrets.

## Acceptance criteria

- [x] **AC1** API-WORKSPACE-DELETE and API-COLLECTION-DELETE by an owner move the folder to `.trash/` under the data dir and mark the row deleted; editors get 403. Its notebooks, guides and API reference then return 404 and leave search results.
- [x] **AC2** While trashed, its secrets stay encrypted in the database but API-SECRET-REVEAL and API-RUN-START on it return 404.
- [x] **AC3** API-TRASH-LIST returns the workspace's trashed collections to its owners, and the trashed workspaces the caller owned (all of them for an org admin), each with its deletion time and purge date.
- [x] **AC4** API-TRASH-RESTORE puts the item back with its notebooks and secrets unchanged; if its name was taken meanwhile it returns 409 and asks for a new name `{name}`.
- [x] **AC5** An item older than `HUB_TRASH_DAYS` (default 30) is purged at start-up or by the daily job: folder, rows and secrets are gone; API-TRASH-PURGE does the same at once for an owner.
- [x] **AC6** SCR-WORKSPACE-SETTINGS has Delete (type the name to confirm) and SCR-WORKSPACE-TRASH lists trashed items with Restore and Delete forever.

## Implementation notes

- Add a nullable `deleted_at` to `workspaces` and `collections` (SQLite and Postgres DDL); every store query filters on it.
- The name of a trashed item is free for reuse; the trash folder is keyed by id, not name.

## Required tests

- `apps/server/test/trash.test.ts` (AC1–AC5)
- `apps/server/test/roles.test.ts` (rows for the new endpoints)
- `apps/web` screen test for SCR-WORKSPACE-TRASH (AC6)
