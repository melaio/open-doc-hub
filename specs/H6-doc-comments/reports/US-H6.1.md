# Report — US-H6.1 Comment threads on pages

## What changed

- `apps/server/src/db/schema.ts`: the tables `comment_threads` and `comments`, for SQLite and Postgres.
- `apps/server/src/storage/comments.ts` (new): create, reply, list, edit and delete.
- `apps/server/src/routes/comments.ts` (new): API-COMMENT-LIST, API-COMMENT-CREATE, API-COMMENT-UPDATE and API-COMMENT-DELETE under `/api/workspaces/:ws/comments`, and the limit of writes per user.
- `apps/server/src/auth/roles.ts`: the four endpoints need `viewer`.
- `apps/server/src/config.ts`, `apps/server/src/app.ts`: `HUB_COMMENT_RATE_LIMIT` (default 30).
- `apps/web/src/portal/api.ts`: the client functions.

## Choices

- **Target keys**: a guide or API Reference page uses its key in `doc_audiences`. That table has no notebooks, so a notebook uses its own id, which a collection rename keeps.
- **Deleted first comment**: its stored text is erased. The author's name and the times stay.
- **Rate limit**: creating, editing and deleting all count, refused requests included. It counts per hub process, as the public site's limit does.
- **Length**: 10 000 characters are counted as code points, so an emoji counts once.
- **Group readers** get 403 until US-H6.4. Every thread is stored as `open` and `members`; US-H6.3 and US-H6.4 change those.

## Outside touches

- `apps/server/src/storage/audience.ts`: `keyOf`, so comments and audiences share one resolver (AC1).
- `apps/server/src/storage/history.ts`: exports `stamp`, whose times only go up, to keep comments in order (AC2).
- `apps/server/src/main.ts`: passes `HUB_COMMENT_RATE_LIMIT` to the app (AC5).
- `apps/server/test/hub.ts`: empties the two tables between Postgres tests (AC6).
- `apps/web/src/portal/comments/CommentText.tsx` and its test: renders a comment without raw HTML (AC5). No screen uses it before US-H6.6.
- `README.md`, `.env.example`: document `HUB_COMMENT_RATE_LIMIT` (AC5).

## Quick gate

Run on 2026-12-15:

- `pnpm --filter @beepost-hub/server typecheck`: passed (exit 0), tests included.
- `pnpm --filter @beepost-hub/server build`: passed (exit 0).
- `pnpm --filter @beepost-hub/web typecheck`: passed (exit 0), tests included.
- `pnpm --filter @beepost-hub/web build`: passed (exit 0), with Vite's chunk-size warning.
- Lint: the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are written and have not been run. Unless named otherwise they are in `apps/server/test/comments.test.ts`.

- **AC1** "US-H6.1/AC1": a thread and a reply on a guide, an API, a tag folder, an endpoint and a notebook; bad targets answer 400, missing pages and threads 404.
- **AC2** "US-H6.1/AC2": order, names, created and edited times, an empty list, and an offboarded user's name.
- **AC3** "US-H6.1/AC3": the author edits; an editor, an owner and an org admin get 403.
- **AC4** "US-H6.1/AC4": who may delete, the first comment shown as deleted with its replies kept, and the thread removed with its last comment.
- **AC5** "US-H6.1/AC5": empty and too long texts, and the 31st write in a minute. `CommentText.test.tsx` checks that raw HTML is not rendered.
- **AC6** `apps/server/test/roles.test.ts`: the four `ACCESS` rows and `X-Api-Id` for every caller. Running it on SQLite and on Postgres proves the tables on both.

## Verify

The last command starts a temporary Postgres container, so it needs Docker and the free port 55432.

- `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` — US-H6.1/AC1, US-H6.1/AC2, US-H6.1/AC3, US-H6.1/AC4, US-H6.1/AC5
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentText.test.tsx` — US-H6.1/AC5
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H6.1/AC6
- `docker run -d --rm --name hub-verify-h61 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h61 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts; s=$?; docker stop hub-verify-h61; exit $s)` — US-H6.1/AC6

## Left out and follow-ups

- Threads don't follow a moved guide or a re-synced endpoint yet: US-H6.3. A thread doesn't store its endpoint's operationId, which US-H6.3/AC3 will need.
- The spec's target of 100 ms for a page with 200 comments was not measured. The list is one indexed query after the page lookup.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 13:09: a batch of 3 built stories (US-H6.1, US-H6.2, US-H6.3), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 7.9s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 7.9s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 7.9s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 7.9s
- **AC5** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 7.9s; [V2](#v2) `pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentText.test.tsx` pass · exit 0 · 2s
- **AC6** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 8s; [V4](#v4) `docker run -d --rm --name hub-verify-h61 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h61 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts; s=$?; docker stop hub-verify-h61; exit $s)` pass · exit 0 · 34.8s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` — pass · exit 0 · 7.9s · proves US-H6.1/AC1, US-H6.1/AC2, US-H6.1/AC3, US-H6.1/AC4, US-H6.1/AC5 · also named by US-H6.3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/comments.test.ts (24 tests) 3770ms
   ✓ US-H6.3/AC3 an OpenAPI re-sync > follows an endpoint by operationId, else by method and path, and orphans the threads of a removed one  447ms
   ✓ US-H6.3/AC4 the trash > orphans a guide's threads, puts them back with it, and deletes them with it  309ms

 Test Files  1 passed (1)
      Tests  24 passed (24)
   Start at  13:09:00
   Duration  7.09s (transform 705ms, setup 0ms, collect 3.04s, tests 3.77s, environment 0ms, prepare 75ms)
```

### V2

`pnpm --filter @beepost-hub/web exec vitest run src/portal/comments/CommentText.test.tsx` — pass · exit 0 · 2s · proves US-H6.1/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/comments/CommentText.test.tsx (2 tests) 46ms

 Test Files  1 passed (1)
      Tests  2 passed (2)
   Start at  13:09:08
   Duration  1.33s (transform 27ms, setup 227ms, collect 140ms, tests 46ms, environment 526ms, prepare 65ms)
```

### V3

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 8s · proves US-H6.1/AC6 · also named by US-H6.3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (484 tests) 5703ms

 Test Files  1 passed (1)
      Tests  484 passed (484)
   Start at  13:09:10
   Duration  7.27s (transform 362ms, setup 0ms, collect 1.28s, tests 5.70s, environment 0ms, prepare 92ms)
```

### V4

`docker run -d --rm --name hub-verify-h61 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h61 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts; s=$?; docker stop hub-verify-h61; exit $s)` — pass · exit 0 · 34.8s · proves US-H6.1/AC6

```text
a11afc418c0d83371d6eb80a264efa393e5333b9fcca20cb4fda1d0509da8787
127.0.0.1:5432 - no response (×4)
127.0.0.1:5432 - accepting connections

 RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (484 tests) 16564ms
   ✓ US-H1.3/AC5 permission matrix: routes outside a workspace > API-USER-WORKSPACES: anonymous 401, member 403, org admin 200, API token 403  301ms
   ✓ US-H1.3/AC5 permission matrix: routes outside a workspace > API-USER-OFFBOARD: anonymous 401, member 403, org admin 404, API token 403  1099ms
 ✓ test/comments.test.ts (24 tests) 7547ms
   ✓ US-H6.3/AC3 an OpenAPI re-sync > follows an endpoint by operationId, else by method and path, and orphans the threads of a removed one  641ms
   ✓ US-H6.3/AC4 the trash > orphans a guide's threads, puts them back with it, and deletes them with it  485ms
   ✓ US-H6.3/AC4 the trash > does the same for a notebook  382ms
   ✓ US-H6.3/AC4 the trash > does the same for the pages of a collection, but not for a notebook trashed before it  946ms
   ✓ US-H6.1/AC5 writes a minute per user > answers 429 to a user's 31st write, not to reads nor to another user  1328ms

 Test Files  2 passed (2)
      Tests  508 passed (508)
   Start at  13:09:23
   Duration  27.11s (transform 455ms, setup 0ms, collect 2.52s, tests 24.11s, environment 0ms, prepare 103ms)

hub-verify-h61
[outdiet: generic, 25 → 23 lines; the full output was not kept]
```
