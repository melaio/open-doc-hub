# Report — US-H6.2 Threads on selected text

## What changed

- `packages/format/src/anchor.ts` (new): `plainOf`, moved unchanged from the search index, and `locateQuote`, which finds a quote again.
- `apps/server/src/comments/anchor.ts` (new): checks a request's anchor and finds a stored one in the current text.
- `apps/server/src/storage/comments.ts`: API-COMMENT-CREATE stores `anchor`; API-COMMENT-LIST returns each thread's `state` and `anchor`; `saved` stores them after a page write.
- `apps/server/src/search/index.ts`: tells the comment store about each page write it refreshes the index for.
- `apps/web/src/portal/comments/anchor.ts` (new): makes an anchor from a selection on the rendered page. No screen uses it before US-H6.6.

The database schema is unchanged: `comment_threads.anchor` came with US-H6.1.

## Choices

- **Page text**: a guide's body, an API's or endpoint's Markdown as API-APIREF-GET answers it, or one doc cell. A tag folder has no text of its own, so an anchor on it answers 400.
- **Repeated quote**: the occurrence sharing the most text with prefix and suffix wins; equal ones go to the nearest offset.
- **What an edit changes**: only the offset, and the cell on a notebook. Quote, prefix and suffix stay as they were selected.
- **Cells**: `cell` is the index in the notebook's cells, which have no id. When the quote has left the named cell, the thread follows to another doc cell only if the quote is there with its whole prefix and suffix.
- **Limits**: a quote has at most 10 000 characters, prefix and suffix 200 each.
- **Listing writes nothing**: it computes state and offset from the current text; a page save stores them.

## Outside touches

- `packages/format/src/anchor.ts`, `packages/format/src/index.ts`: one model for the server and the web app, so both agree on offsets (AC1).
- `apps/server/src/app.ts`: gives the comment store the page stores and connects it to page saves (AC2).
- `apps/server/src/routes/comments.ts`: comments only, describing the anchor and state of the two endpoints (AC1, AC4).
- `apps/web/src/portal/api.ts`: the client types of `anchor` and `state` (AC1, AC4).
- `apps/web/src/portal/comments/anchor.test.ts`: the test of the web anchor (AC1).

## Quick gate

Run on 2026-12-15, all passed:

- `pnpm --filter @beepost-hub/format typecheck`: exit 0, no errors
- `pnpm --filter @beepost-hub/server typecheck`: exit 0, no errors
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0, no errors
- `pnpm --filter @beepost-hub/web build`: exit 0, with Vite's chunk size warning
- Lint: not run, the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are written and have not been run. Unless named otherwise they are in `apps/server/test/anchor.test.ts`.

- **AC1** "US-H6.2/AC1": an anchor is stored on a guide, an API and an endpoint; a quote not in the plain text and malformed anchors answer 400. The web `anchor.test.ts` checks anchors made from a selection.
- **AC2** "US-H6.2/AC2": the new offset after a guide edit and after an OpenAPI re-sync.
- **AC3** "US-H6.2/AC3": a repeated word found by its context, then by the nearest offset, and near the offset the last save stored.
- **AC4** "US-H6.2/AC4": `outdated` with the original quote, then `open` once the text is back.
- **AC5** "US-H6.2/AC5": one doc cell, 400 across cells or on a cell that is no doc cell, and a cell shifted by a new one above.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/anchor.test.ts` — US-H6.2/AC1, US-H6.2/AC2, US-H6.2/AC3, US-H6.2/AC4, US-H6.2/AC5
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/anchor.test.ts` — US-H6.2/AC1

## Left out and follow-ups

- A page changed on disk, without a save through the hub, is re-anchored when listed, but its stored state changes only at its next save. US-H6.7 should know this if it reads stored states.
- Highlighting a passage on the page is US-H6.6.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 13:09: a batch of 3 built stories (US-H6.1, US-H6.2, US-H6.3), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/anchor.test.ts` pass · exit 0 · 4.4s; [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/anchor.test.ts` pass · exit 0 · 1.9s
- **AC2** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/anchor.test.ts` pass · exit 0 · 4.4s
- **AC3** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/anchor.test.ts` pass · exit 0 · 4.4s
- **AC4** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/anchor.test.ts` pass · exit 0 · 4.4s
- **AC5** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/anchor.test.ts` pass · exit 0 · 4.4s

### V5

`pnpm --filter @beepost-hub/server exec vitest run test/anchor.test.ts` — pass · exit 0 · 4.4s · proves US-H6.2/AC1, US-H6.2/AC2, US-H6.2/AC3, US-H6.2/AC4, US-H6.2/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/anchor.test.ts (12 tests) 1462ms

 Test Files  1 passed (1)
      Tests  12 passed (12)
   Start at  13:09:53
   Duration  3.62s (transform 462ms, setup 0ms, collect 1.91s, tests 1.46s, environment 0ms, prepare 51ms)
```

### V6

`pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/anchor.test.ts` — pass · exit 0 · 1.9s · proves US-H6.2/AC1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/comments/anchor.test.ts (3 tests) 2ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  13:09:57
   Duration  1.17s (transform 70ms, setup 251ms, collect 76ms, tests 2ms, environment 452ms, prepare 87ms)
```
