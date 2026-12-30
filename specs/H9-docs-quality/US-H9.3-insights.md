---
id: US-H9.3
title: Insights — page views and searches with no result
fr: FR-H9.3
persona: USER
priority: M
status: done
after: [US-H9.1]
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/insights.ts, apps/server/src/routes/insights.ts, apps/server/src/routes/search.ts, apps/server/src/routes/public.ts, apps/server/src/app.ts, apps/server/src/auth/roles.ts, apps/server/test/hub.ts, apps/server/test/insights.test.ts, apps/server/test/roles.test.ts, apps/web/src/api.ts, apps/web/src/portal/usePageView.ts, apps/web/src/portal/usePageView.test.tsx, apps/web/src/portal/GuideDetail.tsx, apps/web/src/portal/apiref/ApiRefPage.tsx, apps/web/src/manage/ManageOverview.tsx, apps/web/src/styles.css, apps/web/src/manage/ManageOverview.test.tsx, apps/web/src/manage/ManageShell.test.tsx]
---
# US-H9.3 — Insights: page views and searches with no result

> [H9](spec.md) · **FR-H9.3 Insights**

## User story

As a docs writer, I want to see which pages are read the most and what readers searched for without finding anything, so that I know which pages matter and which are missing.

## Acceptance criteria

- [x] **AC1** API-INSIGHT-VIEW (`POST /api/workspaces/:ws/views`, every reader of the workspace, group readers included) adds one to the day's count of a guide or API Reference page (`{ target: { kind, path } }`, as API-FEEDBACK-SEND names it); SCR-GUIDE-DETAIL and SCR-API-REF send it once each time another page is shown, and a failure is not shown to the reader. No reader is stored.
- [x] **AC2** A search in one workspace (API-SEARCH-QUERY with `ws`, API-PUBLIC-SEARCH) that finds nothing adds one to its query's count of the day; the query is counted in lower case with single spaces, at most 200 characters, and not at all under 3 characters. Counting never fails the search.
- [x] **AC3** API-INSIGHT-REPORT (`GET /api/workspaces/:ws/insights?days=1..365`, default 30, editors) answers the views of those days in total and by day, the 10 most read pages and the 10 most counted searches with no result; another `days` is a 400.
- [x] **AC4** SCR-MANAGE-OVERVIEW shows editors and owners an Insights card: the views of the last 30 days, the most read pages, each linking its page, and the searches with no result.

## Implementation notes

- Counts are kept per page or query and day (upserts), so the tables grow with what is read, not with each view.
- The search dialog searches as the reader types (debounced): a word still being typed can be counted as a miss when it matches nothing.

## Required tests

- `apps/server/test/insights.test.ts` (AC1–AC3), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/portal/usePageView.test.tsx` (AC1, the screens)
- `apps/web/src/manage/ManageOverview.test.tsx` (AC4)
