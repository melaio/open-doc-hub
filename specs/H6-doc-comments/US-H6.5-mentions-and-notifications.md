---
id: US-H6.5
title: Mentions and notifications
fr: FR-H6.3
persona: USER
priority: S
status: done
after: [US-H6.4]
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/notifications.ts, apps/server/src/routes/notifications.ts, apps/server/src/routes/comments.ts, apps/server/src/auth/roles.ts, apps/web/src/NotifyBell.tsx, apps/server/test/notifications.test.ts, packages/format/src/mention.ts, packages/format/src/index.ts, apps/server/src/app.ts, apps/server/src/storage/comments.ts, apps/server/src/storage/audience.ts, apps/server/test/roles.test.ts, apps/web/src/NotifyBell.test.tsx, apps/web/src/api.ts, apps/web/src/Icon.tsx, apps/web/src/styles.css, apps/web/src/Layout.tsx, apps/web/src/portal/PortalShell.tsx, apps/web/src/portal/GuideDetail.tsx, apps/web/src/portal/apiref/ApiRefPage.tsx, apps/web/src/portal/api.ts, apps/web/src/portal/comments/anchor.ts, apps/web/src/portal/comments/useThreadScroll.ts, apps/web/src/portal/comments/CommentText.tsx, apps/web/src/portal/comments/CommentText.test.tsx]
---
# US-H6.5 — Mentions and notifications

> [H6](spec.md) · **FR-H6.3 People and UI** — ask someone and they know.

## User story

As a reader, I want to @mention a teammate in a comment and have them notified in the hub, so that the right person sees the question.

## Acceptance criteria

- [x] **AC1** API-MENTION-SUGGEST for a page returns only users who can read that page and thread, matched by name or email prefix, at most 10.
- [x] **AC2** A comment mentioning a user who may read the thread creates one notification for them; mentioning anyone else creates none and the comment is still saved.
- [x] **AC3** Authors of a thread's earlier comments get a notification on each new reply, not for their own comments.
- [x] **AC4** API-NOTIFY-LIST returns the caller's notifications newest first with an unread count; API-NOTIFY-READ marks one or all read; a notification whose page or thread the caller can no longer read is left out of both.
- [x] **AC5** SCR-NOTIFY-BELL in the header shows the unread count and opens the page scrolled to the thread.

## Implementation notes

- Mentions are stored as user ids in the comment, rendered by current name.

## Required tests

- `apps/server/test/notifications.test.ts` (AC1–AC4)
- `apps/web` test for SCR-NOTIFY-BELL (AC5)
