---
id: US-H4.6
title: Delete notebooks and guides to the trash
fr: FR-H4.3
persona: DEV
priority: M
status: done
after: [US-H4.3, US-H4.4]
touches: [apps/server/src/storage/store.ts, apps/server/src/storage/guides.ts, apps/server/src/routes/notebooks.ts, apps/server/src/routes/guides.ts, apps/server/src/routes/trash.ts, apps/server/src/auth/roles.ts, apps/server/src/mcp/tools/delete.ts, apps/web/src/screens/WorkspaceTrash.tsx, apps/server/test/mcp-delete.test.ts, apps/server/test/roles.test.ts, apps/server/src/db/schema.ts, apps/server/src/storage/audience.ts, apps/server/src/auth/service.ts, apps/server/src/app.ts, apps/web/src/api.ts, apps/web/src/screens/WorkspaceTrash.test.tsx, README.md]
---
# US-H4.6 — Delete notebooks and guides to the trash

> [H4](spec.md) · **FR-H4.3 Writing** — an AI delete can always be undone.

## User story

As a workspace editor, I want what my assistant deletes to land in the trash, so that a wrong delete never loses the team's work.

## Acceptance criteria

- [x] **AC1** `delete_notebook` (API-NOTEBOOK-DELETE) and `delete_guide` (new API-GUIDE-DELETE, ACCESS `editor`) need the item's `version` and move it to the trash of US-H3.2 with its secrets kept; a stale version deletes nothing.
- [x] **AC2** API-NOTEBOOK-DELETE from the web UI also moves to the trash, so both paths behave the same.
- [x] **AC3** API-TRASH-LIST shows trashed notebooks and guides to the workspace's editors and owners with path, deleted by and purge date; API-TRASH-RESTORE puts them back, 409 when the path is taken.
- [x] **AC4** A trashed item is gone from lists, search and runs, and is purged after `HUB_TRASH_DAYS` like the other trash items.
- [x] **AC5** SCR-WORKSPACE-TRASH lists the new item kinds with Restore.

## Required tests

- `apps/server/test/mcp-delete.test.ts` (AC1–AC4)
- `apps/server/test/roles.test.ts`: row for API-GUIDE-DELETE
- `apps/web` screen test for SCR-WORKSPACE-TRASH (AC5)
