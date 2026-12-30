# US-H6.7 — Workspace comment list — report

## Outside touches

- `apps/server/src/storage/comments.ts` — the inbox query itself (`CommentStore.inbox`): the story's implementation note
  asks for "one query joining threads with the audience resolver", which belongs in storage, not in the route.
- `apps/server/src/storage/notifications.ts` — exported `requestOf` (it already existed there, private) to reuse the
  exact page-as-a-request shape `API-NOTIFY-LIST` already answers, instead of a second copy of the same five lines.
- `apps/web/src/portal/api.ts` — the client call `listInbox` and its types: SCR-COMMENT-INBOX needs a typed way to call
  API-COMMENT-INBOX.
- `apps/web/src/App.tsx` — the route `/w/:ws/comments`: SCR-COMMENT-INBOX needs a binding to be reachable at all.
- `apps/web/src/portal/portal.css` — a few rules for the new screen's layout (`.comment-inbox`, `.ci-filters`,
  `.ci-row`); everything else reuses `.cm-*` from SCR-COMMENT-PANEL.
- `apps/web/src/portal/comments/CommentInbox.test.tsx` — the AC2 test the story's "Required tests" asks for; it wasn't
  named in `touches`.
- `apps/server/test/roles.test.ts` — the permission table covers every endpoint in `ACCESS`, so API-COMMENT-INBOX needs a row.

No nav link to the new screen was added, as no acceptance criterion asks for one: it is reachable at `/w/:ws/comments` only.

## Design notes

- **Paging (AC1):** `?state=` narrows to one state (default: every thread but resolved, as the per-page panel's
  default already is); `?mine=1` to the threads the caller started, replied to, or is `@mentioned` in; `?offset=` pages
  by `INBOX_PAGE` (50). Unlike `API-COMMENT-LIST`, the inbox reads each thread's *stored* state rather than
  re-anchoring against the page's current text — like `API-COMMENT-COUNTS` already does, and for the same reason: a
  workspace-wide list can't afford to re-read every page's text on every call.
- **Author or mention (AC1):** read as one filter, `?mine=1`, not two.
- **Page title (AC2):** `title` is the guide's, notebook's or API's title, the endpoint's name, or the tag folder's path.
- **Orphaned threads (AC2):** `target` is `null` when a thread's page is gone. API-COMMENT-LIST can't list such a thread, so
  the inbox answers all its `comments`, and the row opens in the list with them, with nothing to write with. Its `title` is
  the page's path while it is in the trash, or a removed endpoint's `METHOD /path`; otherwise "A page that was removed".
- **Tag folders (AC2):** a thread on a tag folder opens its API's page, as SCR-NOTIFY-BELL does, since a tag folder has no
  page; that page's panel doesn't list the thread.
- **Group readers (AC3):** reuses `NotificationStore.pageFor`, the same audience check `API-NOTIFY-LIST` already makes
  per notification, applied once per page here; a group reader never sees a notebook's or an orphaned thread (`pageFor`
  answers `undefined` for both when `sight.all` is false), matching US-H6.4. An anchor on an API's overview is cut to the
  overview they read, as in `API-COMMENT-LIST`, so a quote never names an endpoint hidden from them.

## Quick gate

Run on the story's final code:

- `pnpm --filter @beepost-hub/server typecheck` — exit 0
- `pnpm --filter @beepost-hub/server build` — exit 0
- `pnpm --filter @beepost-hub/web typecheck` — exit 0
- `pnpm --filter @beepost-hub/web build` — exit 0
- Lint: the project has no lint script.

The gate proves that the code compiles and builds, and no acceptance criterion by itself: none is ticked, and all three wait
for Verify.

| AC | evidence |
| --- | --- |
| AC1 | `comments.test.ts`, the two "US-H6.7 … AC1" tests (states, mine, order, 50 a page); not run, waits for Verify |
| AC2 | `CommentInbox.test.tsx` (title, quote, last comment, link, orphaned opens read-only) and `comments.test.ts` "AC2"; not run, waits for Verify |
| AC3 | `comments.test.ts` "AC3" (shared threads on shared pages only, no hidden endpoint in a quote); not run, waits for Verify |

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts -t "US-H6.7"` — US-H6.7/AC1, US-H6.7/AC2, US-H6.7/AC3
- `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts` — US-H6.7/AC1, US-H6.7/AC3 (the endpoint's permission row, and the other comment tests with the shared setup)
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentInbox.test.tsx` — US-H6.7/AC2

## Verify results

verify: wait · commit 094a1f52 · diff f928e5c5 · round 0 · by spec-manager · 2026-12-17 12:18

US-H6.7 waits for Verify again: it is after US-H6.6, which didn't pass Verify — it isn't reviewed nor done before US-H6.6 passes the next one, which runs its commands again.

Run by Melaio, not by a model, on 2026-12-17 12:18: a batch of 3 built stories (US-H6.5, US-H6.6, US-H6.7), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V11](#v11) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts -t "US-H6.7"` pass · exit 0 · 3.2s; [V12](#v12) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts` pass · exit 0 · 10.8s
- **AC2** ticked by Verify — [V11](#v11) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts -t "US-H6.7"` pass · exit 0 · 3.2s; [V13](#v13) `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentInbox.test.tsx` pass · exit 0 · 1.6s
- **AC3** ticked by Verify — [V11](#v11) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts -t "US-H6.7"` pass · exit 0 · 3.2s; [V12](#v12) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts` pass · exit 0 · 10.8s

### V11

`pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts -t "US-H6.7"` — pass · exit 0 · 3.2s · proves US-H6.7/AC1, US-H6.7/AC2, US-H6.7/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/comments.test.ts (31 tests | 27 skipped) 1308ms

 Test Files  1 passed (1)
      Tests  4 passed | 27 skipped (31)
   Start at  12:19:13
   Duration  2.70s (transform 289ms, setup 0ms, collect 1.14s, tests 1.31s, environment 0ms, prepare 78ms)
```

### V12

`pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts` — pass · exit 0 · 10.8s · proves US-H6.7/AC1, US-H6.7/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (513 tests) 5025ms
 ✓ test/comments.test.ts (31 tests) 2980ms
   ✓ US-H6.7 API-COMMENT-INBOX > AC3: a group reader's inbox holds only the shared threads of the pages shared with them  410ms

 Test Files  2 passed (2)
      Tests  544 passed (544)
   Start at  12:19:16
   Duration  10.11s (transform 281ms, setup 0ms, collect 1.76s, tests 8.01s, environment 0ms, prepare 69ms)
```

### V13

`pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentInbox.test.tsx` — pass · exit 0 · 1.6s · proves US-H6.7/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

stderr | src/portal/comments/CommentInbox.test.tsx > US-H6.7/AC2 SCR-COMMENT-INBOX > shows each thread's page title, quote and last comment, and opens a live one at its thread
No routes matched location "/w/w/guides/start/keys?thread=t-1" 

 ✓ src/portal/comments/CommentInbox.test.tsx (3 tests) 144ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  12:19:27
   Duration  1.06s (transform 100ms, setup 140ms, collect 262ms, tests 144ms, environment 271ms, prepare 38ms)
```
