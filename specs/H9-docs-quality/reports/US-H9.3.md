# US-H9.3 — Insights, page views and searches with no result: report

The story was already built in the working tree when this report was first written. A second pass then closed a gap in AC2 (group readers' searches were not counted) and added tests for all four criteria. A third pass, after the review, fixed AC4: an endpoint among the most read pages linked to its API's overview, and now links to its own page. A fourth pass removed a duplicate import that the third had left in `ManageOverview.tsx`, which broke the web typecheck and build.

## What changed

- `apps/server/src/db/schema.ts`: the `page_views` and `search_misses` tables, one row per page or query and day.
- `apps/server/src/storage/insights.ts` (new): counts a view, counts a search with no result, and reads the report.
- `apps/server/src/routes/insights.ts` (new), `app.ts`: API-INSIGHT-VIEW and API-INSIGHT-REPORT.
- `apps/server/src/routes/search.ts`, `routes/public.ts`: API-SEARCH-QUERY and API-PUBLIC-SEARCH count a search that finds nothing.
- `apps/server/src/auth/roles.ts`: every reader sends a view; an editor and up reads the report.
- `apps/web/src/portal/usePageView.ts` (new), `portal/GuideDetail.tsx`, `portal/apiref/ApiRefPage.tsx`: SCR-GUIDE-DETAIL and SCR-API-REF send a view when another page is shown.
- `apps/web/src/api.ts`, `manage/ManageOverview.tsx`, `styles.css`: the Insights card on SCR-MANAGE-OVERVIEW.

## Choices to review

- **Whose searches count (AC2):** API-SEARCH-QUERY counts a search with no result by a member, an org admin or a group reader of the workspace. A signed-in user who can read nothing there is not counted, so nobody can add to the numbers of a workspace they can't open.
- **Search scope (AC2):** a search limited to guides, API or collections counts as a miss when that scope finds nothing, even if another scope would have found something.

## Quick gate

Run on 2026-12-29. The working tree also holds other stories' uncommitted changes.

First pass, in the working tree before the AC2 fix:

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web build`: exit 0, with Vite's warning about chunks over 500 kB
- `node scripts/check-prod.mjs` in `apps/web` (no screen ID in the bundle): exit 0, 189 files
- `pnpm --filter @beepost-hub/server exec vitest run test/insights.test.ts test/roles.test.ts`: exit 0, 830 passed (5 and 825)
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx src/manage/ManageShell.test.tsx`: exit 0, 21 passed (6 and 15)
- Lint: the project has no lint script.

Second pass, with the AC2 fix and the new tests, in a temporary copy of the working tree:

- `node_modules/.bin/tsc --noEmit` in `apps/server` and `apps/web`: exit 0 each
- `node scripts/build.mjs` in `apps/server`: exit 0
- `node_modules/.bin/vite build && node scripts/check-prod.mjs` in `apps/web`: exit 0, 189 files
- `node_modules/.bin/vitest run test/insights.test.ts` in `apps/server`: exit 0, 9 passed. With the old `search.ts`, the group reader test fails.
- `node_modules/.bin/vitest run test/roles.test.ts` in `apps/server`: exit 0, 825 passed
- `node_modules/.bin/vitest run src/portal/usePageView.test.tsx src/manage/ManageOverview.test.tsx src/manage/ManageShell.test.tsx src/portal/GuideDetail.test.tsx` in `apps/web`: exit 0, 38 passed
- `node_modules/.bin/vitest run test/search.test.ts test/group-readers.test.ts test/public.test.ts` in `apps/server`: exit 1, 26 passed, 1 failed. The failure is US-H2.5's benchmark (p95 under 150 ms): 433 ms here and 299 ms with the file run alone. It also fails in the working tree without the AC2 fix (158 ms). It searches without `ws`, so it does not reach the changed code. The machine's load average was 26; rerun it on an idle machine.

Third pass, with the AC4 link fix, in a temporary copy of the working tree (web only: no server file changed):

- `node_modules/.bin/tsc --noEmit` in `apps/web`: exit 0
- `node_modules/.bin/vite build` in `apps/web`: exit 0
- `node scripts/check-prod.mjs` in `apps/web`: exit 0, 189 files
- `node_modules/.bin/vitest run src/manage/ManageOverview.test.tsx src/manage/ManageShell.test.tsx src/manage/FeedbackScreen.test.tsx src/portal/usePageView.test.tsx` in `apps/web`: exit 0, 27 passed. With the old `ManageOverview.tsx`, the test of the card's links fails.

The third pass's copy had one import of `feedbackUrl`, but the working tree ended up with two, so its exit 0 did not hold for the working tree.

Fourth pass, in the working tree itself, before the duplicate import was removed:

- `pnpm --filter @beepost-hub/web typecheck`: failed, TS2300 (duplicate identifier `feedbackUrl`) in `ManageOverview.tsx` lines 12 and 13
- `pnpm --filter @beepost-hub/web build`: failed
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx`: exit 0, 7 passed (Vitest does not typecheck)

Fourth pass, with the duplicate import removed, in a temporary copy of the working tree:

- `node_modules/.bin/tsc --noEmit` in `apps/web`: exit 0
- `node_modules/.bin/vite build && node scripts/check-prod.mjs` in `apps/web`: exit 0, 189 files
- `node_modules/.bin/vitest run src/manage/ManageOverview.test.tsx` in `apps/web`: exit 0, 7 passed

Fifth pass, in the working tree itself. The fourth pass's edit had not reached the disk, so `ManageOverview.tsx` still had the duplicate import; this pass removes it again:

- `pnpm --filter @beepost-hub/web typecheck`: failed, TS2300 in `ManageOverview.tsx` lines 12 and 13
- `pnpm --filter @beepost-hub/web build`: failed
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx src/manage/ManageShell.test.tsx src/manage/FeedbackScreen.test.tsx src/portal/usePageView.test.tsx`: exit 0, 27 passed
- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/server exec vitest run test/insights.test.ts test/roles.test.ts`: exit 0, 834 passed

Still to run when this was written: the web typecheck and build in the working tree with the fix, because the edit is saved only after the pass ends. Both are under `## Verify`, which runs in the main checkout.

Not run: the rest of the test suites, Postgres, and a real browser.

## Evidence

| AC | Evidence |
|---|---|
| AC1 | `insights.test.ts` › the two "AC1 …" tests (the endpoint); `usePageView.test.tsx` › the two "AC1 …" tests (both screens, a failed count); `roles.test.ts` › API-INSIGHT-VIEW (access, group readers included) |
| AC2 | `insights.test.ts` › the four "AC2 …" tests: a member, a group reader, the public site, a failed count, and how a query is counted |
| AC3 | `insights.test.ts` › the three "AC3 …" tests: the allowed days, the period's edges, the top 10 lists; `roles.test.ts` › API-INSIGHT-REPORT (access) |
| AC4 | `ManageOverview.test.tsx` › the two "AC4 …" tests: an editor's card, with links to a guide, an endpoint's own page and an API's overview, and no card for a viewer |

Read in the code, with no test: no reader is stored (AC1). Neither `page_views` nor `search_misses` is written with a user.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/insights.test.ts` — US-H9.3/AC1, US-H9.3/AC2, US-H9.3/AC3
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H9.3/AC1, US-H9.3/AC3
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/usePageView.test.tsx` — US-H9.3/AC1
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx` — US-H9.3/AC4
- `pnpm --filter @beepost-hub/web typecheck` — US-H9.3/AC4
- `pnpm --filter @beepost-hub/web build` — US-H9.3/AC4

## Verify results

verify: pass · commit 2782c748 · diff 651bb822 · round 0 · by spec-manager · 2026-12-29 22:53

Run by Melaio, not by a model, on 2026-12-29 22:53: a batch of 1 built story (US-H9.3), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/insights.test.ts` pass · exit 0 · 9.1s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 17.9s; [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/portal/usePageView.test.tsx` pass · exit 0 · 4.4s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/insights.test.ts` pass · exit 0 · 9.1s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/insights.test.ts` pass · exit 0 · 9.1s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 17.9s
- **AC4** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx` pass · exit 0 · 5.2s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/insights.test.ts` — pass · exit 0 · 9.1s · proves US-H9.3/AC1, US-H9.3/AC2, US-H9.3/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/insights.test.ts (9 tests) 1527ms

 Test Files  1 passed (1)
      Tests  9 passed (9)
   Start at  22:53:07
   Duration  8.11s (transform 1.57s, setup 0ms, collect 6.00s, tests 1.53s, environment 1ms, prepare 134ms)
```

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 17.9s · proves US-H9.3/AC1, US-H9.3/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 12578ms
   ✓ US-H1.3/AC5 permission matrix: routes outside a workspace > API-SEARCH-REINDEX: anonymous 401, member 403, org admin 200, API token 403  454ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:53:17
   Duration  16.66s (transform 1.27s, setup 0ms, collect 3.75s, tests 12.58s, environment 0ms, prepare 87ms)
```

### V3

`pnpm --filter @beepost-hub/web exec vitest run src/portal/usePageView.test.tsx` — pass · exit 0 · 4.4s · proves US-H9.3/AC1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/usePageView.test.tsx (2 tests) 353ms

 Test Files  1 passed (1)
      Tests  2 passed (2)
   Start at  22:53:34
   Duration  3.42s (transform 645ms, setup 318ms, collect 1.44s, tests 353ms, environment 540ms, prepare 70ms)
```

### V4

`pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx` — pass · exit 0 · 5.2s · proves US-H9.3/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/manage/ManageOverview.test.tsx (7 tests) 529ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:53:39
   Duration  4.04s (transform 744ms, setup 230ms, collect 1.40s, tests 529ms, environment 787ms, prepare 324ms)
```
