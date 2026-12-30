# Report — US-H6.5 Mentions and notifications

## What changed

- `apps/server/src/db/schema.ts`: new table `notifications`, one row per user and comment, on SQLite and Postgres. Existing databases get it at start-up.
- `apps/server/src/storage/notifications.ts` (new): who may read a thread, the rows a comment adds, and the caller's list.
- `apps/server/src/routes/notifications.ts` (new): API-NOTIFY-LIST, `GET /api/notifications`, and API-NOTIFY-READ, `POST /api/notifications/read` with `{ id }` or `{ all: true }`.
- `apps/server/src/routes/comments.ts`: API-MENTION-SUGGEST, `GET /api/workspaces/:ws/mentions`, for a thread (`thread`) or for a new thread on a page (the page and `visibility`), with the prefix in `q`.
- `apps/server/src/auth/roles.ts`: API-MENTION-SUGGEST needs `reader`; the two API-NOTIFY-* endpoints need a session.
- `apps/web/src/NotifyBell.tsx` (new): SCR-NOTIFY-BELL, in the header of both layouts. It reloads every minute and when opened.

## Choices

- **Mention form**: a comment's text holds `@[<user id>]`. API-COMMENT-LIST, -CREATE and -UPDATE add `mentions: [{ id, name }]` with the current names, only on a comment that mentions someone.
- **Who can be suggested**: the workspace's members, org admins, and on a shared thread the group readers of the page. Disabled users and the caller are left out.
- **Emails**: a group reader gets suggestions without emails, since only members can list members. They still match by email prefix, as AC1 says.
- **One notification per user and comment**: a user who is both mentioned and an earlier author gets the mention. No one is notified of their own comment, even if they mention themselves.
- **Edits**: a mention added by an edit notifies that user, once.
- **Deleted comments**: their notifications go too, and their author no longer counts as an author of the thread.
- **Access**: checked when a notification is created, listed and marked. One that is hidden stays unread and comes back if access does.
- **List size**: the 50 newest; the unread count is over all of them.
- **API tokens**: refused on API-NOTIFY-*, since a token reaches one workspace and notifications span several.
- **Scrolling to the thread (AC5)**: a link opens the page with `?thread=<id>`, which scrolls to the passage on guide and API Reference pages. A thread on the whole page, or whose passage isn't shown any more, opens the page at its top. A notebook's thread opens its notebook: the web app doesn't show doc cells. The thread itself is shown by SCR-COMMENT-PANEL (US-H6.6).

## Outside touches

- `packages/format/src/mention.ts` (new), `packages/format/src/index.ts`: the mention's form, shared by the server and the web app (AC2).
- `apps/server/src/app.ts`: creates the notification store and registers its routes (AC4).
- `apps/server/src/storage/comments.ts`: writing a comment adds its notifications; suggestions; mentioned names (AC1 to AC3). Its check of a group reader's page moved to `storage/notifications.ts`, which needs it too.
- `apps/server/src/storage/audience.ts`: `readersOf`, the group readers of a page (AC1, AC2).
- `apps/server/test/roles.test.ts`: rows for the three endpoints, since that test covers all of `ACCESS`.
- `apps/web/src/NotifyBell.test.tsx` (new): the test of AC5.
- `apps/web/src/api.ts`: the client functions of API-NOTIFY-LIST and API-NOTIFY-READ (AC5).
- `apps/web/src/Icon.tsx`, `apps/web/src/styles.css`: the bell's icon and styles (AC5).
- `apps/web/src/Layout.tsx`, `apps/web/src/portal/PortalShell.tsx`: the two headers the bell is in (AC5).
- `apps/web/src/portal/comments/useThreadScroll.ts` (new), `apps/web/src/portal/comments/anchor.ts`: find a thread's passage on the rendered page and scroll to it (AC5).
- `apps/web/src/portal/GuideDetail.tsx`, `apps/web/src/portal/apiref/ApiRefPage.tsx`: scroll to the thread in the URL (AC5).
- `apps/web/src/portal/api.ts`, `apps/web/src/portal/comments/CommentText.tsx`, `apps/web/src/portal/comments/CommentText.test.tsx`: a mention is shown with the current name (implementation note).

## Quick gate

Run on 2026-12-15 in a temporary copy of the working tree with the same code, before it was saved here:

- `pnpm --filter @beepost-hub/format typecheck`: passed (exit 0)
- `pnpm --filter @beepost-hub/server typecheck`: failed first with one error in `requestOf` (`storage/notifications.ts`, TS2339); passed after the fix (exit 0), tests included
- `pnpm --filter @beepost-hub/web typecheck`: passed (exit 0), tests included
- `pnpm --filter @beepost-hub/server build`: passed (exit 0)
- `pnpm --filter @beepost-hub/web check:prod`: passed (exit 0); it builds the web app and checks that the bundle holds no screen badge or `data-screen-id`
- Lint: not run, the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are written and have not been run. AC1 to AC4 are in `apps/server/test/notifications.test.ts`.

- **AC1** "AC1" (two tests): members-only and shared threads on guides, endpoints, a notebook and a public page; name and email prefixes; a hidden page or thread answers as a missing one; a disabled user; at most 10.
- **AC2** "AC2" (two tests): one notification for who may read the thread, none for a group reader on a members-only thread or hidden page, an outsider, an unknown id or the author; the comment is saved each time; edits; the current name.
- **AC3** "AC3": replies by three people, a user both mentioned and an author, a deleted comment, and an author who lost access.
- **AC4** "AC4" (four tests): order, count, one and all read, another user's notification; the 50 limit; pages and threads no longer readable; a page in the trash and back.
- **AC5** `apps/web/src/NotifyBell.test.tsx`: the count in the header, the links, the page scrolled to the passage, a whole-page thread, and marking read.

## Verify

The last command starts a temporary Postgres container on an OS-assigned free host port (not a fixed one: on this machine port 55432 is held by an unrelated container from another project, so a fixed port collides). It proves the same criteria on Postgres. If Docker is down it starts OrbStack and waits up to 60 s for Docker to answer; it ignores the exit code of `orb start`, which can time out although Docker comes up.

- `pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts` — US-H6.5/AC1, US-H6.5/AC2, US-H6.5/AC3, US-H6.5/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H6.5/AC1, US-H6.5/AC4
- `pnpm --filter @beepost-hub/web exec vitest run src/NotifyBell.test.tsx` — US-H6.5/AC5
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentText.test.tsx` — US-H6.5/AC2
- `(docker info >/dev/null 2>&1 || { orb start; for i in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 1; done; }); docker run -d --rm --name hub-verify-h65 -e POSTGRES_PASSWORD=hub -p 127.0.0.1::5432 postgres:16-alpine && port=$(docker port hub-verify-h65 5432 | cut -d: -f2) && (for i in $(seq 60); do docker exec hub-verify-h65 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:$port/postgres pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts; s=$?; docker stop hub-verify-h65; exit $s)` — US-H6.5/AC1, US-H6.5/AC2, US-H6.5/AC3, US-H6.5/AC4

## Left out and follow-ups

- The existing tests of comments (`comments.test.ts`, `comments-access.test.ts`, `anchor.test.ts`) and of the guide page (`GuideDetail.test.tsx`) should be run again: this story changed the code under them.
- No client function calls API-MENTION-SUGGEST yet: the editor that uses it is US-H6.6/AC5.
- SCR-COMMENT-PANEL (US-H6.6) should open on the thread named by `?thread=`, which also gives whole-page threads a place to scroll to.

## Verify results

verify: pass · commit 094a1f52 · diff 0a91a6a5 · round 0 · by spec-manager · 2026-12-17 12:23

Run by Melaio, not by a model, on 2026-12-17 12:23: a batch of 1 built story (US-H6.5), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts` pass · exit 0 · 4.5s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 7s; [V5](#v5) `(docker info >/dev/null 2>&1 || { orb start; for i in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 1; done; }); docker run -d --rm --name hub-verify-h65 -e POSTGRES_PASSWORD=hub -p 127.0.0.1::5432 postgres:16-alpine && port=$(docker port hub-verify-h65 5432 | cut -d: -f2) && (for i in $(seq 60); do docker exec hub-verify-h65 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:$port/postgres pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts; s=$?; docker stop hub-verify-h65; exit $s)` pass · exit 0 · 11.8s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts` pass · exit 0 · 4.5s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentText.test.tsx` pass · exit 0 · 1.1s; [V5](#v5) `(docker info >/dev/null 2>&1 || { orb start; for i in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 1; done; }); docker run -d --rm --name hub-verify-h65 -e POSTGRES_PASSWORD=hub -p 127.0.0.1::5432 postgres:16-alpine && port=$(docker port hub-verify-h65 5432 | cut -d: -f2) && (for i in $(seq 60); do docker exec hub-verify-h65 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:$port/postgres pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts; s=$?; docker stop hub-verify-h65; exit $s)` pass · exit 0 · 11.8s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts` pass · exit 0 · 4.5s; [V5](#v5) `(docker info >/dev/null 2>&1 || { orb start; for i in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 1; done; }); docker run -d --rm --name hub-verify-h65 -e POSTGRES_PASSWORD=hub -p 127.0.0.1::5432 postgres:16-alpine && port=$(docker port hub-verify-h65 5432 | cut -d: -f2) && (for i in $(seq 60); do docker exec hub-verify-h65 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:$port/postgres pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts; s=$?; docker stop hub-verify-h65; exit $s)` pass · exit 0 · 11.8s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts` pass · exit 0 · 4.5s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 7s; [V5](#v5) `(docker info >/dev/null 2>&1 || { orb start; for i in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 1; done; }); docker run -d --rm --name hub-verify-h65 -e POSTGRES_PASSWORD=hub -p 127.0.0.1::5432 postgres:16-alpine && port=$(docker port hub-verify-h65 5432 | cut -d: -f2) && (for i in $(seq 60); do docker exec hub-verify-h65 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:$port/postgres pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts; s=$?; docker stop hub-verify-h65; exit $s)` pass · exit 0 · 11.8s
- **AC5** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/NotifyBell.test.tsx` pass · exit 0 · 1.8s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts` — pass · exit 0 · 4.5s · proves US-H6.5/AC1, US-H6.5/AC2, US-H6.5/AC3, US-H6.5/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/notifications.test.ts (9 tests) 2737ms
   ✓ US-H6.5 mentions and notifications > AC1: suggests only who reads the page and the thread, by name or email prefix  372ms
   ✓ US-H6.5 mentions and notifications > AC1: suggests at most 10  328ms
   ✓ US-H6.5 mentions and notifications > AC4: lists the caller's own newest first with the unread count, and marks one or all read  352ms
   ✓ US-H6.5 mentions and notifications > AC4: the list stops at 50, the unread count doesn't  431ms

 Test Files  1 passed (1)
      Tests  9 passed (9)
   Start at  12:23:00
   Duration  4.04s (transform 267ms, setup 0ms, collect 1.14s, tests 2.74s, environment 0ms, prepare 34ms)
```

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 7s · proves US-H6.5/AC1, US-H6.5/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (513 tests) 5069ms

 Test Files  1 passed (1)
      Tests  513 passed (513)
   Start at  12:23:05
   Duration  6.47s (transform 286ms, setup 0ms, collect 1.18s, tests 5.07s, environment 0ms, prepare 63ms)
```

### V3

`pnpm --filter @beepost-hub/web exec vitest run src/NotifyBell.test.tsx` — pass · exit 0 · 1.8s · proves US-H6.5/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/NotifyBell.test.tsx (4 tests) 269ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  12:23:12
   Duration  1.25s (transform 134ms, setup 133ms, collect 338ms, tests 269ms, environment 277ms, prepare 39ms)
```

### V4

`pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentText.test.tsx` — pass · exit 0 · 1.1s · proves US-H6.5/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/comments/CommentText.test.tsx (3 tests) 40ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  12:23:14
   Duration  682ms (transform 42ms, setup 113ms, collect 104ms, tests 40ms, environment 206ms, prepare 38ms)
```

### V5

`(docker info >/dev/null 2>&1 || { orb start; for i in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 1; done; }); docker run -d --rm --name hub-verify-h65 -e POSTGRES_PASSWORD=hub -p 127.0.0.1::5432 postgres:16-alpine && port=$(docker port hub-verify-h65 5432 | cut -d: -f2) && (for i in $(seq 60); do docker exec hub-verify-h65 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:$port/postgres pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts; s=$?; docker stop hub-verify-h65; exit $s)` — pass · exit 0 · 11.8s · proves US-H6.5/AC1, US-H6.5/AC2, US-H6.5/AC3, US-H6.5/AC4

```text
d5e920287de967c9a8ebf479276c92f162526208165bc0db4ac3c193a50133fb
127.0.0.1:5432 - no response
127.0.0.1:5432 - no response
127.0.0.1:5432 - accepting connections

 RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/notifications.test.ts (9 tests) 7034ms
   ✓ US-H6.5 mentions and notifications > AC1: suggests only who reads the page and the thread, by name or email prefix  1193ms
   ✓ US-H6.5 mentions and notifications > AC1: suggests at most 10  840ms
   ✓ US-H6.5 mentions and notifications > AC2: a mention notifies who may read the thread, once, and no one else  807ms
   ✓ US-H6.5 mentions and notifications > AC2: a mention is stored as the user's id and listed with their current name  775ms
   ✓ US-H6.5 mentions and notifications > AC3: a reply notifies the authors of the earlier comments, not its own author  830ms
   ✓ US-H6.5 mentions and notifications > AC4: lists the caller's own newest first with the unread count, and marks one or all read  796ms
   ✓ US-H6.5 mentions and notifications > AC4: the list stops at 50, the unread count doesn't  642ms
   ✓ US-H6.5 mentions and notifications > AC4: one whose page or thread the caller can no longer read is in neither the list, the count nor what is marked  593ms
   ✓ US-H6.5 mentions and notifications > AC4: a page in the trash hides its notifications until it is restored  557ms

 Test Files  1 passed (1)
      Tests  9 passed (9)
   Start at  12:23:18
   Duration  8.26s (transform 263ms, setup 0ms, collect 1.03s, tests 7.03s, environment 0ms, prepare 49ms)

hub-verify-h65
```
