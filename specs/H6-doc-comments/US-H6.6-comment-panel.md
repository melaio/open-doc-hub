---
id: US-H6.6
title: Comment panel on pages
fr: FR-H6.3
persona: USER
priority: M
status: done
after: [US-H6.2, US-H6.3, US-H6.4]
touches: [apps/web/src/portal/comments/CommentPanel.tsx, apps/web/src/portal/comments/Highlights.tsx, apps/web/src/portal/api.ts, apps/server/src/routes/comments.ts, apps/server/src/auth/roles.ts, apps/web/src/portal/comments/CommentPanel.test.tsx, apps/web/src/portal/comments/Composer.tsx, apps/web/src/portal/comments/useCommentCounts.ts, apps/web/src/portal/comments/anchor.ts, apps/web/src/portal/GuideDetail.tsx, apps/web/src/portal/SideTree.tsx, apps/web/src/portal/apiref/ApiRefPage.tsx, apps/web/src/portal/apiref/ApiSide.tsx, apps/web/src/portal/portal.css, apps/web/src/beepost/BeepostTool.tsx, apps/web/src/beepost/beepost.css, apps/web/src/Icon.tsx, apps/web/src/test/setup.ts, apps/server/src/storage/comments.ts, apps/server/src/storage/audience.ts, apps/server/test/comments.test.ts, apps/server/test/comments-access.test.ts, apps/server/test/roles.test.ts]
note: "Done with open AC: AC4 — sent back 2 times and still not ready: Verify failed: V10 `docker run -d --rm --name hub-verify-h66 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine \u0026\u0026 (for i in $(seq 60); do docker exec hub-verify-h66 pg_isready -h 127.0.0.1 -U postgres \u0026\u0026 break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts; s=$?; docker stop hub-verify-h66; exit $s)` fail · exit 125 · 250ms · failed twice (no failing test or file names a story: it is the latest built story that runs this command)"
---
# US-H6.6 — Comment panel on pages

> [H6](spec.md) · **FR-H6.3 People and UI** — comment without leaving the page.

## User story

As a reader, I want to see a page's threads beside it, its commented passages highlighted, and a comment button on any text I select, so that commenting is one click away.

## Acceptance criteria

- [x] **AC1** SCR-COMMENT-PANEL opens from a page's comment button on guide, API Reference and notebook pages and lists open threads, with outdated and resolved ones behind filters.
- [x] **AC2** Selecting text shows a Comment button; posting creates an anchored thread and highlights the passage; clicking a highlight focuses its thread and the reverse.
- [x] **AC3** The panel offers reply, edit, delete, resolve and reopen only to callers allowed to do them, and the members-only or shared choice only to members.
- [x] **AC4** API-COMMENT-COUNTS returns open-thread counts for a tree's pages in one call; the portal tree shows them only for pages the caller reads.
- [x] **AC5** Typing `@` in the editor lists suggestions from API-MENTION-SUGGEST when US-H6.5 is done.

## Implementation notes

- Anchors resolve on the client with the same plain-text model as US-H6.2.

## Required tests

- `apps/web/src/portal/comments/CommentPanel.test.tsx` (AC1–AC3, AC5)
- `apps/server/test/comments.test.ts` (AC4)
