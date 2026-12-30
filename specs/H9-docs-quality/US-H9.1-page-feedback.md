---
id: US-H9.1
title: Page feedback
fr: FR-H9.1
persona: USER
priority: M
status: done
after: []
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/feedback.ts, apps/server/src/routes/feedback.ts, apps/server/src/routes/overview.ts, apps/server/src/app.ts, apps/server/src/auth/roles.ts, apps/server/test/feedback.test.ts, apps/server/test/roles.test.ts, apps/server/test/overview.test.ts, apps/server/test/hub.ts, apps/web/src/api.ts, apps/web/src/portal/PageFeedback.tsx, apps/web/src/portal/GuideDetail.tsx, apps/web/src/portal/apiref/ApiRefPage.tsx, apps/web/src/manage/FeedbackScreen.tsx, apps/web/src/manage/ManageSidebar.tsx, apps/web/src/manage/ManageOverview.tsx, apps/web/src/App.tsx, apps/web/src/styles.css, apps/web/src/manage/FeedbackScreen.test.tsx, apps/web/src/manage/ManageShell.test.tsx, apps/web/src/manage/ManageOverview.test.tsx]
---
# US-H9.1 — Page feedback

> [H9](spec.md) · **FR-H9.1 Page feedback**

## User story

As a member who reads the docs, I want to say whether a page helped and what was missing, and as an editor I want to see those answers page by page, so that we fix the pages that fail readers first.

## Acceptance criteria

- [x] **AC1** At the end of a guide page (SCR-GUIDE-DETAIL) and an API Reference page (SCR-APIREF-OVERVIEW, SCR-APIREF-ENDPOINT) a member gets "Was this page helpful?" with 👍 and 👎; a click sends API-FEEDBACK-SEND at once; a wrong target, vote or a comment over 2 000 characters answers 400.
- [x] **AC2** After the vote an optional comment can be sent; a member keeps one vote per page, a new one (with or without a comment) replacing theirs.
- [x] **AC3** SCR-MANAGE-FEEDBACK, a section of SCR-MANAGE-SHELL, lists every rated page with its 👍, 👎 and comment count, the most 👎 first, each linking its page, and the comments filtered Open, Done or All (API-FEEDBACK-LIST, editors and owners); a viewer is told it is for editors.
- [x] **AC4** An editor marks a comment done and reopens it (API-FEEDBACK-UPDATE); an unknown id answers 404.
- [x] **AC5** API-WORKSPACE-OVERVIEW answers the workspace's 👍, 👎 and open comments, and SCR-MANAGE-OVERVIEW shows Open feedback linking SCR-MANAGE-FEEDBACK.

## Implementation notes

- An API page's target path is the collection's name, and an endpoint's `<collection> <METHOD> <path>`.
- Raw SQL over `page_feedback` (no Drizzle table): `?` placeholders, turned into `$n` on Postgres for `Database.query`.

## Required tests

- `apps/server/test/feedback.test.ts` (AC1, AC2, AC3, AC4, AC5), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/manage/FeedbackScreen.test.tsx` (AC1–AC4), `apps/web/src/manage/ManageOverview.test.tsx` (AC5)
