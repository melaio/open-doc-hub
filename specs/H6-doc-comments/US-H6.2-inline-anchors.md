---
id: US-H6.2
title: Threads on selected text
fr: FR-H6.1
persona: USER
priority: M
status: done
after: [US-H6.1]
touches: [apps/server/src/storage/comments.ts, apps/server/src/comments/anchor.ts, apps/server/src/search/index.ts, apps/web/src/portal/comments/anchor.ts, apps/server/test/anchor.test.ts, packages/format/src/anchor.ts, packages/format/src/index.ts, apps/server/src/app.ts, apps/server/src/routes/comments.ts, apps/web/src/portal/api.ts, apps/web/src/portal/comments/anchor.test.ts]
---
# US-H6.2 — Threads on selected text

> [H6](spec.md) · **FR-H6.1 Threads** — point at the exact sentence.

## User story

As a reader, I want to select a passage on a page and comment on it, and still find that comment after the page is edited, so that feedback points at the exact words.

## Acceptance criteria

- [x] **AC1** API-COMMENT-CREATE with an anchor (quote, prefix, suffix, offset) stores it; a quote that is not in the page's current plain text returns 400.
- [x] **AC2** After the page is edited and the quote still occurs once, API-COMMENT-LIST returns the thread anchored at its new offset.
- [x] **AC3** When the quote occurs several times, prefix and suffix pick the occurrence nearest the old offset; a test covers a repeated word.
- [x] **AC4** When the quote is gone, the thread's state is `outdated` and it is returned with its original quote; editing the text back restores `open`.
- [x] **AC5** On a notebook the anchor names one doc cell and works within its text; a selection across cells is refused with 400.

## Implementation notes

- Anchor model like the W3C TextQuoteSelector over `plainOf()` of the page, so the server and the web app agree on offsets.
- Re-anchor when listing (cheap) and store the result on page save.

## Required tests

- `apps/server/test/anchor.test.ts` (AC1–AC5)
