---
id: US-H6.3
title: Resolve threads and follow page changes
fr: FR-H6.1
persona: USER
priority: M
status: done
after: [US-H6.1]
touches: [apps/server/src/storage/comments.ts, apps/server/src/routes/comments.ts, apps/server/src/storage/guides.ts, apps/server/src/storage/openapi.ts, apps/server/src/storage/store.ts, apps/server/src/auth/roles.ts, apps/server/test/comments.test.ts, apps/server/src/db/schema.ts, apps/server/src/storage/threads.ts, apps/server/src/storage/audience.ts, apps/web/src/portal/api.ts, apps/server/test/roles.test.ts]
---
# US-H6.3 — Resolve threads and follow page changes

> [H6](spec.md) · **FR-H6.1 Threads** — close what is done, never lose what is not.

## User story

As a doc writer, I want to resolve a thread when it is handled and have threads follow their page when it moves, so that open feedback is never lost and closed feedback is out of the way.

## Acceptance criteria

- [x] **AC1** API-COMMENT-RESOLVE sets a thread `resolved` with who and when, and reopen sets it `open`; any user who may comment on the page may do both; API-COMMENT-LIST leaves resolved threads out unless `?resolved=1`.
- [x] **AC2** Renaming or moving a guide page or folder, or a notebook, keeps its threads on the page at its new path.
- [x] **AC3** An OpenAPI re-sync keeps an endpoint's threads by operationId, else by method and path; threads of removed endpoints become `orphaned`.
- [x] **AC4** Deleting a page to the trash makes its threads `orphaned`; restoring it makes them `open` again; purging the trash deletes them.

## Implementation notes

- Hook the same rename and re-sync points US-H5.2/AC4 uses for audiences.

## Required tests

- `apps/server/test/comments.test.ts` (AC1–AC4)
