---
id: US-H6.1
title: Comment threads on pages
fr: FR-H6.1
persona: USER
priority: M
status: done
after: []
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/comments.ts, apps/server/src/routes/comments.ts, apps/server/src/auth/roles.ts, apps/server/src/config.ts, apps/server/src/app.ts, apps/web/src/portal/api.ts, apps/server/test/comments.test.ts, apps/server/test/roles.test.ts, apps/server/src/storage/audience.ts, apps/server/src/storage/history.ts, apps/server/src/main.ts, apps/server/test/hub.ts, apps/web/src/portal/comments/CommentText.tsx, apps/web/src/portal/comments/CommentText.test.tsx, README.md, .env.example]
---
# US-H6.1 — Comment threads on pages

> [H6](spec.md) · **FR-H6.1 Threads** — discuss a page where it is read.

## User story

As a workspace member, I want to start a comment thread on a guide page, an API Reference page or a notebook and reply to others, so that questions about the docs stay next to the docs.

## Acceptance criteria

- [x] **AC1** API-COMMENT-CREATE with a target (`guide` + path, `apiref` + API/tag/endpoint key, or `notebook` + collection and file) and Markdown text creates a thread with its first comment and returns its id, author and time; a reply with a thread id adds to that thread.
- [x] **AC2** API-COMMENT-LIST returns a page's threads with their comments oldest first, author name, created and edited times; a page with no threads returns an empty list.
- [x] **AC3** API-COMMENT-UPDATE lets only the author change their text and sets the edited time; another member gets 403.
- [x] **AC4** API-COMMENT-DELETE by the author, a workspace owner or an org admin removes the comment; a first comment with replies shows as "deleted" with the replies kept; a thread with no comments left is removed.
- [x] **AC5** Text over 10 000 characters or empty text returns 400; raw HTML in the text is not rendered; more than `HUB_COMMENT_RATE_LIMIT` (default 30) writes per minute by one user return 429.
- [x] **AC6** Each endpoint answers `X-Api-Id` in dev builds and has its row in `ACCESS`; tables are created on SQLite and Postgres.

## Implementation notes

- Tables `comment_threads` (workspace, target kind, target key, anchor JSON, state, visibility, created_by) and `comments` (thread, author, markdown, created, edited, deleted).
- Target keys reuse the keys of US-H5.2's audience table so audience checks share one resolver.
- Offboarded users (H3) keep their comments under their name.

## Required tests

- `apps/server/test/comments.test.ts` (AC1–AC5)
- `apps/server/test/roles.test.ts` (AC6)
