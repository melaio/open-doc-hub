---
id: US-H12.4
title: Read-only git source
fr: FR-H12.3
persona: ADMIN
priority: S
status: done
after: []
touches: [apps/server/src/db/schema.ts, apps/server/src/git/source.ts, apps/server/src/routes/guides.ts, apps/server/src/mcp/tools/guides.ts, apps/web/src/manage/SourcesScreen.tsx, apps/web/src/manage/ContentScreen.tsx, apps/server/test/sources.test.ts, apps/server/test/sources-push.test.ts, apps/server/test/mcp-guides.test.ts, apps/web/src/manage/ContentScreen.test.tsx, apps/server/src/routes/sources.ts, apps/web/src/api.ts, apps/web/src/specs/links.ts, apps/web/src/manage/SourcesScreen.test.tsx]
---
# US-H12.4 — Read-only git source

> [H12](spec.md) · **FR-H12.3 Publishing**

## User story

As a workspace owner whose docs change through pull requests, I want the hub to show the repository without letting anyone edit it, so that no change is stuck in the hub as a commit that can't be pushed.

## Acceptance criteria

- [x] **AC1** SCR-MANAGE-SOURCES has "Read only in the hub" when attaching a repository and later; API-SOURCE-SET stores it and API-SOURCE-GET answers it.
- [x] **AC2** While it is on, API-GUIDE-SAVE, API-GUIDE-CREATE, API-GUIDE-MOVE, API-GUIDE-DELETE, API-GUIDE-ASSET-UPLOAD and the MCP tools that write guides answer 409 with the repository to edit instead; no file changes and no commit is made.
- [x] **AC3** SCR-MANAGE-CONTENT shows the pages without edit, new, move or delete, and says why with a link to the repository.
- [x] **AC4** Pulls, the webhook, audiences, slugs and comments work as before.
- [x] **AC5** Turning it on while the hub has commits that aren't pushed answers 409 and says how many.
- [x] **AC6** Sources attached before this story stay editable.

## Implementation notes

- `GitSources.writing` wraps every guide write: the check belongs there, before the task runs, so that no route or tool can miss it. Trashing the workspace's own pages at attach isn't a write to the repository and must still work.

## Required tests

Seam: the hub's HTTP API — `pnpm --filter @beepost-hub/server exec vitest run test/sources.test.ts test/sources-push.test.ts test/mcp-guides.test.ts`

- Those three files (AC1, AC2, AC4, AC5, AC6)
- `apps/web/src/manage/ContentScreen.test.tsx` (AC3)
