# US-H9.1 — Page feedback: report

The story was already built in the working tree, and this report was written afterwards from that code. Review round 1 then changed the feedback list, the vote and the table; see Review round 1.

## What changed

- `apps/server/src/db/schema.ts`: the `page_feedback` table and its two indexes, in `DDL`.
- `apps/server/src/storage/feedback.ts`, `routes/feedback.ts` (new), `app.ts`: API-FEEDBACK-SEND, API-FEEDBACK-LIST and API-FEEDBACK-UPDATE.
- `apps/server/src/auth/roles.ts`: a viewer and up sends; an editor and up lists and updates.
- `apps/server/src/routes/overview.ts`: API-WORKSPACE-OVERVIEW also answers `feedback: { up, down, open }`.
- `apps/web/src/portal/PageFeedback.tsx` (new), in `GuideDetail.tsx` and `apiref/ApiRefPage.tsx`: the question at the end of SCR-GUIDE-DETAIL, SCR-APIREF-OVERVIEW and SCR-APIREF-ENDPOINT, for members only.
- `apps/web/src/manage/FeedbackScreen.tsx` (new), `ManageSidebar.tsx`, `App.tsx`: SCR-MANAGE-FEEDBACK and its section in SCR-MANAGE-SHELL.
- `apps/web/src/manage/ManageOverview.tsx`: Open feedback on SCR-MANAGE-OVERVIEW.

## Review round 1

- **AC3, more than 1 000 votes:** API-FEEDBACK-LIST read only the newest 1 000 votes. Pages and their counts now come from a `GROUP BY` over every vote, and the comments from their own query, which holds the status filter and has no limit.
- **AC2, two votes at once:** a unique index, `page_feedback_vote`, on workspace, page and member; API-FEEDBACK-SEND is an upsert on it.
- Three tests added to `feedback.test.ts`. All three failed on the code before the fix.

## Choices to review

- **Duplicates already stored:** the unique index can't be created over them, so `migrate()` first deletes a member's older votes on the same page and keeps the newest. It runs at each start and finds nothing once the index exists.
- **A new id for each vote:** the upsert replaces the row's id too, as before. An editor who marks the replaced comment done gets a 404 instead of closing the new one.
- **No paging:** API-FEEDBACK-LIST answers every comment of the chosen status at once.

## Quick gate

Run in the working tree after review round 1's changes were saved. The tree also holds other stories' uncommitted changes.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0
- Lint: the project has no lint script.

The commands under Verify were run there too, on SQLite:

- `pnpm --filter @beepost-hub/server exec vitest run test/feedback.test.ts`: exit 0, 6 passed
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts`: exit 0, 825 passed
- `pnpm --filter @beepost-hub/server exec vitest run test/overview.test.ts`: exit 0, 1 passed
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/FeedbackScreen.test.tsx`: exit 0, 3 passed
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx`: exit 0, 7 passed

Before the changes were saved, on a temporary copy that had them, `feedback.test.ts` also passed on a throwaway local Postgres (`HUB_DATABASE_URL`): 6 passed. `insights.test.ts` and `ManageShell.test.tsx` passed on that copy too.

Not run: the whole server and web suites, the other tests on Postgres, and a real browser.

## Evidence

| AC | Evidence |
|---|---|
| AC1 | `feedback.test.ts` › "AC1, AC2 …" and "AC1 …"; `FeedbackScreen.test.tsx` › "AC1, AC2 …" |
| AC2 | `feedback.test.ts` › "AC1, AC2 …", "AC2: votes sent at the same time …" and "AC2: a database that already holds …"; `FeedbackScreen.test.tsx` › "AC1, AC2 …" |
| AC3 | `feedback.test.ts` › "AC3-AC5 …" and "AC3, AC5: with more than 1 000 votes …"; `FeedbackScreen.test.tsx` › "AC3, AC4 …" and "AC3 …" |
| AC4 | `feedback.test.ts` › "AC3-AC5 …" and "AC1 …" (unknown id); `FeedbackScreen.test.tsx` › "AC3, AC4 …" |
| AC5 | `feedback.test.ts` › "AC3-AC5 …" and "AC3, AC5: with more than 1 000 votes …"; `ManageOverview.test.tsx` › "AC2: shows the workspace's numbers …" |

`roles.test.ts` covers who may call each endpoint.

Read in the code, with no test: the widget's place on the guide and API Reference pages, the Done and All filters on SCR-MANAGE-FEEDBACK, and its Reopen button. The endpoint's status filter and reopening are tested.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/feedback.test.ts` — US-H9.1/AC1, US-H9.1/AC2, US-H9.1/AC3, US-H9.1/AC4, US-H9.1/AC5
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H9.1/AC3
- `pnpm --filter @beepost-hub/server exec vitest run test/overview.test.ts` — US-H9.1/AC5
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/FeedbackScreen.test.tsx` — US-H9.1/AC1, US-H9.1/AC2, US-H9.1/AC3, US-H9.1/AC4
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx` — US-H9.1/AC5

## Verify results

verify: pass · commit 2782c748 · diff a4eb0c0a · round 0 · by spec-manager · 2026-12-29 22:49

Run by Melaio, not by a model, on 2026-12-29 22:49: a batch of 2 built stories (US-H9.1, US-H9.2), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/feedback.test.ts` pass · exit 0 · 12s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/manage/FeedbackScreen.test.tsx` pass · exit 0 · 10.1s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/feedback.test.ts` pass · exit 0 · 12s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/manage/FeedbackScreen.test.tsx` pass · exit 0 · 10.1s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/feedback.test.ts` pass · exit 0 · 12s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 25.3s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/manage/FeedbackScreen.test.tsx` pass · exit 0 · 10.1s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/feedback.test.ts` pass · exit 0 · 12s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/manage/FeedbackScreen.test.tsx` pass · exit 0 · 10.1s
- **AC5** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/feedback.test.ts` pass · exit 0 · 12s; [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/overview.test.ts` pass · exit 0 · 9.4s; [V5](#v5) `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx` pass · exit 0 · 4.6s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/feedback.test.ts` — pass · exit 0 · 12s · proves US-H9.1/AC1, US-H9.1/AC2, US-H9.1/AC3, US-H9.1/AC4, US-H9.1/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/feedback.test.ts (6 tests) 957ms

 Test Files  1 passed (1)
      Tests  6 passed (6)
   Start at  22:49:48
   Duration  9.61s (transform 2.55s, setup 0ms, collect 8.09s, tests 957ms, environment 0ms, prepare 146ms)
```

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 25.3s · proves US-H9.1/AC3 · also named by US-H9.2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 20640ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-SAVE as editor (API token) → 201  322ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-DELETE as viewer (session) → 403  331ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-DELETE as editor (session) → 204  318ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-DELETE as editor (API token) → 204  617ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-DELETE as owner (session) → 204  307ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-DELETE as owner (API token) → 204  384ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-DELETE as non-member (session) → 404  448ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-PAGE-SLUG-SET as owner (API token) → 200  340ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:49:59
   Duration  24.27s (transform 902ms, setup 0ms, collect 3.28s, tests 20.64s, environment 0ms, prepare 116ms)
```

### V3

`pnpm --filter @beepost-hub/server exec vitest run test/overview.test.ts` — pass · exit 0 · 9.4s · proves US-H9.1/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/overview.test.ts (1 test) 730ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  22:50:26
   Duration  7.47s (transform 2.13s, setup 0ms, collect 6.20s, tests 730ms, environment 1ms, prepare 193ms)
```

### V4

`pnpm --filter @beepost-hub/web exec vitest run src/manage/FeedbackScreen.test.tsx` — pass · exit 0 · 10.1s · proves US-H9.1/AC1, US-H9.1/AC2, US-H9.1/AC3, US-H9.1/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/manage/FeedbackScreen.test.tsx (3 tests) 407ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  22:50:35
   Duration  8.59s (transform 1.54s, setup 1.85s, collect 3.55s, tests 407ms, environment 1.97s, prepare 137ms)
```

### V5

`pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx` — pass · exit 0 · 4.6s · proves US-H9.1/AC5 · also named by US-H9.2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/manage/ManageOverview.test.tsx (7 tests) 361ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:50:45
   Duration  3.24s (transform 556ms, setup 190ms, collect 1.16s, tests 361ms, environment 979ms, prepare 183ms)
```
