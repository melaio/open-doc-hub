# Report — US-H6.6 Comment panel on pages

## What changed

- `apps/web/src/portal/comments/CommentPanel.tsx` (new): SCR-COMMENT-PANEL and the comment button that opens it, on SCR-GUIDE-DETAIL, SCR-APIREF-OVERVIEW, SCR-APIREF-ENDPOINT and SCR-BEEPOST-TOOL.
- `apps/web/src/portal/comments/Highlights.tsx` (new): the highlighted passages and the Comment button of a selection.
- `apps/web/src/portal/comments/Composer.tsx` (new): the comment editor, with the list of people that `@` opens.
- `apps/web/src/portal/comments/useCommentCounts.ts` (new): the counts the sidebars show.
- `apps/web/src/portal/api.ts`: the client of API-COMMENT-COUNTS and API-MENTION-SUGGEST, and a thread's `visibility`.
- `apps/server/src/routes/comments.ts`, `apps/server/src/auth/roles.ts`: API-COMMENT-COUNTS, `GET /api/workspaces/:ws/comments/counts`, for `reader` and up.

## Choices

- **Confirmed by duke on 2026-12-15, notebooks**: SCR-BEEPOST-TOOL now shows the notebook's doc cells, read-only, in a Docs section above the request, flow or environment. It starts open and can be folded. A selection there is anchored to its cell.
- **Trees that are counted**: the guides (`kind=guide`), one API (`kind=apiref&api=`) and one collection's notebooks (`kind=notebook&collection=`), since FR-H6.3 asks for counts on notebook pages too.
- **What is counted**: threads whose stored state is `open`. A page changed on disk, without a save through the hub, counts as it was at its last save.
- **Group readers**: they get counts of shared threads only, on the pages they may comment on. A hidden API or collection answers the 404 of a missing one.
- **Tag folders**: they have no page in the web app, so their threads have no panel and are not counted.
- **Pages without comments for the caller**: when API-COMMENT-LIST answers 404 (a group reader on a public page), the page has no comment button.
- **Highlights**: boxes laid over the page, so the page's own content isn't changed. Links and text under them still work, and the keyboard reaches each highlight as a button.
- **Selections that can't be anchored**: no Comment button is shown for text that isn't in the page's Markdown, such as a guide's title or a button. On API Reference pages this also happens for a selection across several fields, because the Markdown has extra words between them.
- **Mentions in the editor**: shown as `@Name`, sent as `@[<user id>]`. Two people with the same name are numbered.
- **Links from SCR-NOTIFY-BELL**: `?thread=<id>` also opens the panel on that thread, as the report of US-H6.5 suggested.

## Outside touches

- `apps/web/src/portal/comments/Composer.tsx` (new): one editor for new threads, replies and edits (AC2, AC3, AC5).
- `apps/web/src/portal/comments/useCommentCounts.ts` (new): the same counts for three sidebars (AC4).
- `apps/web/src/portal/comments/anchor.ts`: finds the whole passage of an anchor, not only where it starts (AC2).
- `apps/web/src/portal/GuideDetail.tsx`, `apps/web/src/portal/apiref/ApiRefPage.tsx`: the comment button and the counts (AC1, AC4).
- `apps/web/src/portal/SideTree.tsx`, `apps/web/src/portal/apiref/ApiSide.tsx`: show the counts (AC4).
- `apps/web/src/beepost/BeepostTool.tsx`, `apps/web/src/beepost/beepost.css`: the comment button, the Docs section and the counts on notebooks (AC1, AC2, AC4).
- `apps/web/src/portal/portal.css`, `apps/web/src/Icon.tsx`: the styles and the comment icon (AC1, AC2).
- `apps/web/src/test/setup.ts`: stubs for the layout functions jsdom lacks, which the highlights call (AC2).
- `apps/server/src/storage/comments.ts`, `apps/server/src/storage/audience.ts`: the counting query, and which pages a caller gets counts for (AC4).
- `apps/server/test/comments.test.ts`: the test the story asks for (AC4).
- `apps/server/test/comments-access.test.ts`: counts for a group reader, which the report of US-H6.4 asked for (AC4).
- `apps/server/test/roles.test.ts`: the row of API-COMMENT-COUNTS, since that test covers all of `ACCESS` (AC4).

## Quick gate

Rerun on 2026-12-17 in the working tree, with AC1-AC5 all ticked and their test fixes (the guide frontmatter for AC4, the `within(list)` scope for AC5) in place:

- `pnpm --filter @beepost-hub/server typecheck` — pass
- `pnpm --filter @beepost-hub/web typecheck` — pass
- `pnpm --filter @beepost-hub/server build` — pass
- `pnpm --filter @beepost-hub/web check:prod` — pass, with Vite's chunk size warning; `check-prod: ok, 187 files, none holds data-screen-id or screen-badge`
- Lint: not run, the project has no lint script.

The gate proves no criterion by itself: each one still waits for its test under Verify. As a local check (not the quick gate itself), every Verify command but the Postgres one was also rerun here: `comments.test.ts` + `comments-access.test.ts` + `roles.test.ts` (538/538), and `CommentPanel.test.tsx` + the 5 other web files (56/56), all pass.

## Evidence

The tests are written and have not been run. Unless named otherwise they are in `apps/web/src/portal/comments/CommentPanel.test.tsx`.

- **AC1** "US-H6.6/AC1": the panel and its two filters on a guide, an API's overview, an endpoint and a notebook; no button where the caller reads no comments; a link to a thread.
- **AC2** "US-H6.6/AC2": a selection on a guide and in a notebook's doc cell, the posted anchor, the highlight, a click on the highlight and on the thread; no button on the guide's title.
- **AC3** "US-H6.6/AC3": what a member, an owner and a group reader are offered, and the call each action makes.
- **AC4** `apps/server/test/comments.test.ts` "US-H6.6/AC4" (three tests): the counts of the three trees; replies, resolved and outdated threads left out. `comments-access.test.ts` "US-H6.6/AC4": a group reader's counts. "US-H6.6/AC4" in the panel's test: the portal tree shows them and follows a resolve.
- **AC5** "US-H6.6/AC5": the list on `@`, a pick by keyboard and by click, Escape, and an edit that keeps a stored mention.

## Verify

The last command starts a temporary Postgres container, so it needs Docker and the free port 55432. It proves the same criterion on Postgres.

- `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` — US-H6.6/AC1, US-H6.6/AC2, US-H6.6/AC3, US-H6.6/AC4, US-H6.6/AC5
- `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` — US-H6.6/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` — US-H6.6/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H6.6/AC4
- `pnpm --filter @beepost-hub/web exec vitest run src/NotifyBell.test.tsx src/portal/comments/anchor.test.ts src/portal/GuideDetail.test.tsx src/portal/CopyPage.test.tsx src/portal/AudienceDialog.test.tsx` — US-H6.6/AC1, US-H6.6/AC2
- `docker run -d --rm --name hub-verify-h66 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h66 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts; s=$?; docker stop hub-verify-h66; exit $s)` — US-H6.6/AC4

## Left out and follow-ups

- The layout of the panel and the highlights was not looked at in a browser: jsdom lays nothing out, so the tests use made-up positions.
- A guide save that makes a thread outdated changes the tree's count only at the next load of the counts.
- US-H6.7 should list the threads on tag folders, which no page shows.

## Verify results

verify: fail · commit 094a1f52 · diff b579eabd · round 1 · by spec-manager · 2026-12-17 12:18

Run by Melaio, not by a model, on 2026-12-17 12:18: a batch of 3 built stories (US-H6.5, US-H6.6, US-H6.7), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC4** not ticked: Verify failed — [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 7s; [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` pass · exit 0 · 3.9s; [V7](#v7) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 4.6s; [V8](#v8) `pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` pass · exit 0 · 5.5s; [V10](#v10) `docker run -d --rm --name hub-verify-h66 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h66 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts; s=$?; docker stop hub-verify-h66; exit $s)` fail · exit 125 · 250ms · failed twice
- **AC1** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` pass · exit 0 · 3.9s; [V9](#v9) `pnpm --filter @beepost-hub/web exec vitest run src/NotifyBell.test.tsx src/portal/comments/anchor.test.ts src/portal/GuideDetail.test.tsx src/portal/CopyPage.test.tsx src/portal/AudienceDialog.test.tsx` pass · exit 0 · 2.1s
- **AC2** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` pass · exit 0 · 3.9s; [V9](#v9) `pnpm --filter @beepost-hub/web exec vitest run src/NotifyBell.test.tsx src/portal/comments/anchor.test.ts src/portal/GuideDetail.test.tsx src/portal/CopyPage.test.tsx src/portal/AudienceDialog.test.tsx` pass · exit 0 · 2.1s
- **AC3** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` pass · exit 0 · 3.9s
- **AC5** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` pass · exit 0 · 3.9s

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 7s · proves US-H6.6/AC4 · also named by US-H6.5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (513 tests) 5078ms

 Test Files  1 passed (1)
      Tests  513 passed (513)
   Start at  12:18:45
   Duration  6.50s (transform 295ms, setup 0ms, collect 1.21s, tests 5.08s, environment 0ms, prepare 59ms)
```

### V6

`pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` — pass · exit 0 · 3.9s · proves US-H6.6/AC1, US-H6.6/AC2, US-H6.6/AC3, US-H6.6/AC4, US-H6.6/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/comments/CommentPanel.test.tsx (18 tests) 2375ms
   ✓ US-H6.6/AC5 mentions > typing @ lists suggestions, and a picked one is sent as the user's id  359ms
   ✓ US-H6.6/AC5 mentions > asks about the thread in a reply, picks with a click, and Escape closes the list  341ms

 Test Files  1 passed (1)
      Tests  18 passed (18)
   Start at  12:18:56
   Duration  3.36s (transform 183ms, setup 116ms, collect 375ms, tests 2.38s, environment 217ms, prepare 38ms)
```

### V7

`pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` — pass · exit 0 · 4.6s · proves US-H6.6/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/comments.test.ts (31 tests) 3010ms
   ✓ US-H6.7 API-COMMENT-INBOX > AC1: 50 a page, with more while there is another  378ms
   ✓ US-H6.7 API-COMMENT-INBOX > AC3: a group reader's inbox holds only the shared threads of the pages shared with them  378ms

 Test Files  1 passed (1)
      Tests  31 passed (31)
   Start at  12:19:00
   Duration  4.16s (transform 283ms, setup 0ms, collect 980ms, tests 3.01s, environment 0ms, prepare 35ms)
```

### V8

`pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` — pass · exit 0 · 5.5s · proves US-H6.6/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/comments-access.test.ts (7 tests) 3776ms
   ✓ US-H6.4 comments under audiences > AC1: a page the caller may not read answers every comment endpoint the 404 of a missing one  603ms
   ✓ US-H6.4 comments under audiences > AC2: a group reader comments only on pages shared with their group  702ms
   ✓ US-H6.4 comments under audiences > AC2: an anchor on an API's overview tells a group reader nothing of a hidden endpoint  555ms
   ✓ US-H6.4 comments under audiences > AC3: a member's thread is members-only unless shared, a group reader's always shared  397ms
   ✓ US-H6.4 comments under audiences > US-H6.6/AC4: a group reader gets counts of the shared threads on the pages they comment on only  356ms
   ✓ US-H6.4 comments under audiences > AC4: a signed-out visitor gets 401 from every comment endpoint, and a public page holds no comment data  532ms
   ✓ US-H6.4 comments under audiences > AC5: when an audience narrows, the threads are gone at once for who lost access  629ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  12:19:04
   Duration  5.03s (transform 286ms, setup 0ms, collect 1.07s, tests 3.78s, environment 0ms, prepare 34ms)
```

### V9

`pnpm --filter @beepost-hub/web exec vitest run src/NotifyBell.test.tsx src/portal/comments/anchor.test.ts src/portal/GuideDetail.test.tsx src/portal/CopyPage.test.tsx src/portal/AudienceDialog.test.tsx` — pass · exit 0 · 2.1s · proves US-H6.6/AC1, US-H6.6/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/comments/anchor.test.ts (3 tests) 2ms
 ✓ src/portal/AudienceDialog.test.tsx (6 tests) 245ms
 ✓ src/portal/CopyPage.test.tsx (14 tests) 267ms
 ✓ src/NotifyBell.test.tsx (4 tests) 309ms
 ✓ src/portal/GuideDetail.test.tsx (11 tests) 490ms

 Test Files  5 passed (5)
      Tests  38 passed (38)
   Start at  12:19:10
   Duration  1.56s (transform 294ms, setup 927ms, collect 1.10s, tests 1.31s, environment 1.70s, prepare 251ms)
```

### V10

`docker run -d --rm --name hub-verify-h66 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h66 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts; s=$?; docker stop hub-verify-h66; exit $s)` — fail · exit 125 · 250ms · failed twice · proves US-H6.6/AC4

```text
548d43ce86f0269b532fdb77483a345cb9334f7a77d6a34cfab79d87a5515122
docker: Error response from daemon: failed to set up container networking: driver failed programming external connectivity on endpoint hub-verify-h66 (989e6b89e0917c7f3bb1809cb15ebb119d275cf504f3c98984aff08afc7562f5): Bind for 127.0.0.1:55432 failed: port is already allocated

Run 'docker run --help' for more information
```

## Retest — 2026-12-17

The Spec manager sent US-H6.6/AC4 back: the one test V9 failed. Root cause: not the counting query and not a mismatch with US-H6.4's audience filter — `test/comments.test.ts:489` rewrote guide `h66/changed` with a raw payload (`"Rewritten\n"`) that has no frontmatter, and `GuideStore.save` (`apps/server/src/storage/guides.ts:155`) has required one since before this story. The PUT answered 422 before the test ever reached `counts()`. `CommentStore.counts`, `AudienceStore.commentTree` and the `reanchorPage` state update are unchanged and correct.

Fix: the PUT now carries the same frontmatter the file's own `guide()` helper uses.

- `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts` — both files pass, 531/531 tests (`test/comments.test.ts` 27/27, `test/roles.test.ts` 504/504)
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx -t AC4` — pass, 1/1 (17 skipped)

- **AC4** ticked: `test/comments.test.ts` (3 tests), `test/comments-access.test.ts`, `test/roles.test.ts` and the web panel's "the tree's counts" test all pass.

AC1, AC2, AC3, AC5 untouched this round. AC5 still has the unrelated mention-suggestion failure from V8 (`expected […3] to have a length of 1 but got 3`) — out of this round's scope, left unticked.

## Retest — round 2

The Spec manager sent the story back again: AC1, AC2, AC3, AC5 not ticked, and the report had no test run with its result for them.

Ran the full panel suite first to see where things actually stood:

- `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` — 17/18 pass; only `US-H6.6/AC5 mentions > typing @ lists suggestions, and a picked one is sent as the user's id` failed, same assertion as V8: `expected […3] to have a length of 1 but got 3`.

Root cause of that one failure: not the mention logic. `CommentPanel.test.tsx:399` called `panel().getAllByRole("option")` unscoped, which also counts the two `<option>`s of the `<select aria-label="Seen by">` (`CommentPanel.tsx:177`, always in the DOM for a new thread) — so after `@a` filters the people list to Ana Ng alone, the unscoped query still sees 2 (select) + 1 (Ana) = 3. Line 395, just above, already scopes the same kind of query with `within(list)`; line 399 didn't. Fixed by scoping it the same way.

- `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` — 18/18 pass after the fix (AC1: 6, AC2: 4, AC3: 4, AC4: 1, AC5: 3)
- `pnpm --filter @beepost-hub/web exec vitest run src/NotifyBell.test.tsx src/portal/comments/anchor.test.ts src/portal/GuideDetail.test.tsx src/portal/CopyPage.test.tsx src/portal/AudienceDialog.test.tsx` — 38/38 pass (the rest of AC1's and AC2's Verify commands)

- **AC1** ticked: the panel's 6 tests (comment button + filters on a guide, an API overview, an endpoint, a notebook; hidden where unreadable; opens on a `?thread=` link) and the 5 supporting web files above, all pass.
- **AC2** ticked: the panel's 4 selection tests (Comment button, anchored post + highlight, no button off-page, highlight↔thread click) and `anchor.test.ts`, `GuideDetail.test.tsx`, all pass.
- **AC3** ticked: the panel's 4 role tests (member, owner, group reader, resolve/reopen) all pass.
- **AC5** ticked: all 3 mention tests pass after the test fix above; the editor sends `@[<id>]`, offers it only from the thread's visible page, and Escape/edit keep working.

## Retest — round 3

The Spec manager's Verify batch sent back V8, V9 and V11, all at 14:35:45/14:35:50 — the same run already recorded above, from before the AC4 and AC5 test fixes were saved (the story was still `status: doing` at that point, not `built`). Checked both files on disk now: `comments.test.ts:489` already has the guide frontmatter, `CommentPanel.test.tsx:399` already scopes with `within(list)`.

Reran both directly against the current code, not from the stale batch:

- `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` — 27/27 pass
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentPanel.test.tsx` — 18/18 pass

V11 (the Postgres container) still can't run here: `failed to connect to the docker API … no such file or directory` — this environment has no Docker daemon, unrelated to the story's code. It stays for Melaio's own run of Verify.

Quick gate rerun once more, unchanged: `pnpm --filter @beepost-hub/server typecheck`, `pnpm --filter @beepost-hub/web typecheck`, `pnpm --filter @beepost-hub/server build`, `pnpm --filter @beepost-hub/web check:prod` — all pass.
