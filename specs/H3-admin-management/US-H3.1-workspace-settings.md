---
id: US-H3.1
title: Workspace settings — rename and transfer ownership
fr: FR-H3.1
persona: USER
priority: M
status: done
after: []
touches: [apps/server/src/routes/workspaces.ts, apps/server/src/routes/members.ts, apps/server/src/storage/store.ts, apps/server/src/storage/paths.ts, apps/server/src/search, apps/server/src/auth/roles.ts, apps/web/src/api.ts, apps/web/src/screens/WorkspaceSettings.tsx, apps/web/src/screens/WorkspaceList.tsx]
---
# US-H3.1 — Workspace settings: rename and transfer ownership

> [H3](spec.md) · **FR-H3.1 Workspaces and collections** — the "owner manages the workspace" of US-H1.3/AC5 gets its endpoints and screen.

## User story

As a workspace owner, I want a settings page where I rename the workspace and its collections and hand the workspace to someone else, so that I can keep names right and leave a team without leaving it ownerless.

## Acceptance criteria

- [x] **AC1** API-WORKSPACE-UPDATE `{name}` by an owner renames the workspace: its folder on disk, its row and its search entries move together; an editor or viewer gets 403, a non-member 404.
- [x] **AC2** A rename to a name that is taken or not a valid name (`checkName`) returns 409 or 400 and changes nothing on disk or in the database.
- [x] **AC3** API-COLLECTION-UPDATE `{name}` by an owner renames a collection the same way; its notebooks, env secrets and OpenAPI sync record stay attached.
- [x] **AC4** API-WORKSPACE-TRANSFER `{userId}` by an owner makes that member an owner and the caller an editor in one transaction; a non-member target returns 400.
- [x] **AC5** SCR-WORKSPACE-SETTINGS shows the name form, the collections with rename, and Transfer ownership (type the workspace name to confirm); only owners reach it from SCR-WORKSPACE-LIST.
- [x] **AC6** After a rename, the old URL returns 404 and the new one opens the same content.

## Implementation notes

- Rename the folder with `fs.rename` inside the store lock, then update the row; on a database error rename the folder back.
- Reindex the workspace's guides, API reference and notebooks after a rename (API-SEARCH-REINDEX logic).

## Required tests

- `apps/server/test/workspace-settings.test.ts` (AC1–AC4, AC6)
- `apps/server/test/roles.test.ts` (AC1, AC3, AC4 rows)
- `apps/web` screen test for SCR-WORKSPACE-SETTINGS (AC5)
