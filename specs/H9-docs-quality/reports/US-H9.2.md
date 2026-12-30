# US-H9.2 — Broken-link report: report

The story was already built in the working tree when this report was first written. A second pass then closed a gap in AC1 (links in some code were still checked) and added tests for AC1, AC3 and AC4. A third, after review round 1, closed the rest of that gap: indented code inside list items and quotes.

## What changed

- `apps/server/src/storage/linkcheck.ts` (new): `linksOf` reads a page's inline links and images, reference definitions and `api:` links.
- `apps/server/src/storage/guides.ts`: `deadLinks` keeps the links that ODF's `resolveLink` resolves to nothing.
- `apps/server/src/routes/linkreport.ts` (new), `app.ts`: API-LINK-REPORT, which also drops the `api:` links to an endpoint of the workspace's APIs.
- `apps/server/src/auth/roles.ts`: a viewer and up reads the report.
- `apps/web/src/api.ts`, `manage/ManageOverview.tsx`, `styles.css`: the Broken links card on SCR-MANAGE-OVERVIEW.
- `apps/cli/src/links.ts` (new), `main.ts`, `args.ts`: `beepost links`.

## Choices to review

- **What counts as code (AC1):** `linksOf` skips fences (nested ones too), inline code, and blocks indented 4 or more columns past the text of the list item they are in, or past the margin or a quote's `>`. An item's ordinary indented text is read.
- **Footnotes (AC1):** the portal's react-markdown has no footnote plugin, so it shows a block indented by 4 spaces under `[^1]:` as code, and `linksOf` skips it.
- **Rare layouts (AC1):** `linksOf` uses its own rules, not the portal's parser. On 20 000 generated documents, made to be awkward, the two disagreed on 369 (4 999 before the third pass): 332 with quotes, mostly with tabs or a quote that breaks off and resumes, and 37 with odd list layouts. There, a link in code can still be reported or a real link missed. An exact match would need that parser as a dependency of the server.
- **Read once (AC2):** the guides folder is scanned once per report, but each page's file is then opened again for its text.
- **Pages checked (AC2):** a page whose file can't be located after the scan is skipped but still counted in `checked`.

## Quick gate

Run on 2026-12-29 in the working tree, which also holds other stories' uncommitted changes.

Third pass, with the list and quote fix and its tests, in a temporary copy of the working tree:

- `node_modules/.bin/tsc --noEmit` in `apps/server`: exit 0
- `node scripts/build.mjs` in `apps/server`: exit 0
- `node_modules/.bin/vitest run test/linkreport.test.ts` in `apps/server`: exit 0, 18 passed
- A throwaway comparison of `linksOf` with `mdast-util-from-markdown`, the parser under react-markdown: 369 of 20 000 generated documents differ (see Choices to review)

Then on the saved files, in the working tree:

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/server exec vitest run test/linkreport.test.ts`: exit 0, 18 passed

The web app, the CLI and the access rules did not change in this pass, so their checks were not run again.

First pass, in the working tree before the AC1 fix:

- `pnpm -r typecheck`: every package done, no error
- `pnpm --filter ./apps/server build`: exit 0
- `pnpm --filter ./apps/web build`: exit 0, with Vite's warning about chunks over 500 kB
- `pnpm --filter ./apps/cli build`: exit 0
- `node scripts/check-prod.mjs` in `apps/web` (no screen ID in the bundle): exit 0
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx src/manage/ManageShell.test.tsx` (mocked hub): exit 0, 19 passed
- `pnpm --filter ./apps/cli exec vitest run test/links.test.ts` (stand-in hub): exit 0, 3 passed
- `pnpm --filter @beepost-hub/server exec vitest run test/linkreport.test.ts -t linksOf` (no hub): exit 0, 1 passed, 2 skipped
- Lint: the project has no lint script.

Second pass, with the AC1 fix and the new tests, in a temporary copy of the working tree:

- `node_modules/.bin/tsc --noEmit` in `apps/server`, `apps/web` and `apps/cli`: exit 0 each
- `node scripts/build.mjs` in `apps/server`: exit 0
- `node_modules/.bin/vitest run test/linkreport.test.ts` in `apps/server`: exit 0, 11 passed
- `node_modules/.bin/vitest run src/manage/ManageOverview.test.tsx` in `apps/web`: exit 0, 6 passed
- `node_modules/.bin/vitest run test/links.test.ts` in `apps/cli`: exit 0, 4 passed

In the working tree, before the AC1 fix, which doesn't touch access:

- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts`: exit 0, 825 passed

Not run: the rest of the test suites, Postgres, and a real browser.

## Evidence

| AC | Evidence |
|---|---|
| AC1 | `linkreport.test.ts` › the "AC1 …" tests: what is read, and each kind of code that is skipped |
| AC2 | `linkreport.test.ts` › "AC2: a workspace with no guides …" and "AC2: lists each page's links …"; `roles.test.ts` › API-LINK-REPORT (access) |
| AC3 | `ManageOverview.test.tsx` › "AC3: the broken links are counted …", "AC3: says when no link is broken" and "AC3: counts every page but lists 10" |
| AC4 | `links.test.ts` › the four "AC4 …" tests |

Read in the code, with no test: the single scan of the guides folder (AC2).

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/linkreport.test.ts` — US-H9.2/AC1, US-H9.2/AC2
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H9.2/AC2
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx` — US-H9.2/AC3
- `pnpm --filter ./apps/cli exec vitest run test/links.test.ts` — US-H9.2/AC4

## Verify results

verify: pass · commit 2782c748 · diff 0dabb9ed · round 0 · by spec-manager · 2026-12-29 22:49

Run by Melaio, not by a model, on 2026-12-29 22:49: a batch of 2 built stories (US-H9.1, US-H9.2), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC2** ticked by Verify — [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 25.3s; [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/linkreport.test.ts` pass · exit 0 · 5s
- **AC3** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx` pass · exit 0 · 4.6s
- **AC1** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/linkreport.test.ts` pass · exit 0 · 5s
- **AC4** ticked by Verify — [V7](#v7) `pnpm --filter ./apps/cli exec vitest run test/links.test.ts` pass · exit 0 · 1.5s

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 25.3s · proves US-H9.2/AC2 · also named by US-H9.1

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

### V5

`pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageOverview.test.tsx` — pass · exit 0 · 4.6s · proves US-H9.2/AC3 · also named by US-H9.1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/manage/ManageOverview.test.tsx (7 tests) 361ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:50:45
   Duration  3.24s (transform 556ms, setup 190ms, collect 1.16s, tests 361ms, environment 979ms, prepare 183ms)
```

### V6

`pnpm --filter @beepost-hub/server exec vitest run test/linkreport.test.ts` — pass · exit 0 · 5s · proves US-H9.2/AC1, US-H9.2/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/linkreport.test.ts (18 tests) 915ms

 Test Files  1 passed (1)
      Tests  18 passed (18)
   Start at  22:50:49
   Duration  4.28s (transform 930ms, setup 0ms, collect 3.12s, tests 915ms, environment 0ms, prepare 60ms)
```

### V7

`pnpm --filter ./apps/cli exec vitest run test/links.test.ts` — pass · exit 0 · 1.5s · proves US-H9.2/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/cli

 ✓ test/links.test.ts (4 tests) 26ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  22:50:54
   Duration  628ms (transform 131ms, setup 0ms, collect 279ms, tests 26ms, environment 1ms, prepare 66ms)
```
