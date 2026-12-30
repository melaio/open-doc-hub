---
id: US-H6.7
title: Workspace comment list
fr: FR-H6.3
persona: USER
priority: C
status: built
after: [US-H6.6]
touches: [apps/web/src/portal/comments/CommentInbox.tsx, apps/server/src/routes/comments.ts, apps/server/src/auth/roles.ts, apps/server/test/comments.test.ts, apps/server/src/storage/comments.ts, apps/server/src/storage/notifications.ts, apps/web/src/portal/api.ts, apps/web/src/App.tsx, apps/web/src/portal/portal.css, apps/web/src/portal/comments/CommentInbox.test.tsx, apps/server/test/roles.test.ts]
---
# US-H6.7 — Workspace comment list

> [H6](spec.md) · **FR-H6.3 People and UI** — every open question in one place.

## User story

As a doc owner, I want one list of the workspace's threads by state, so that I can answer open ones and clean up outdated and orphaned ones.

## Acceptance criteria

- [x] **AC1** API-COMMENT-INBOX returns the workspace's threads the caller may read, filtered by state (`open`, `outdated`, `orphaned`, `resolved`), author or mention of the caller, newest activity first, paged by 50.
- [x] **AC2** SCR-COMMENT-INBOX shows each thread's page title, quote and last comment and opens the page at the thread; an orphaned thread opens read-only in the list.
- [x] **AC3** A group reader's list holds only shared threads on pages shared with them; a test checks it.

## Implementation notes

- One query joining threads with the audience resolver.

## Required tests

- `apps/server/test/comments.test.ts` (AC1, AC3)
- `apps/web` test for SCR-COMMENT-INBOX (AC2)
