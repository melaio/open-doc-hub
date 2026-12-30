# Report — US-H6.3 Resolve threads and follow page changes

## What changed

- `apps/server/src/db/schema.ts`: `comment_threads` gets `resolved_by`, `resolved_at` and `op_key`, all nullable, in new and existing databases.
- `apps/server/src/storage/threads.ts` (new): the statements that orphan, reopen, move and delete threads.
- `apps/server/src/storage/comments.ts`, `apps/server/src/routes/comments.ts`: API-COMMENT-RESOLVE, `PATCH /api/workspaces/:ws/comments/threads/:id` with `{ resolved: true | false }`; API-COMMENT-LIST takes `?resolved=1` and returns `resolvedBy` and `resolvedAt`.
- `apps/server/src/storage/audience.ts`: threads follow guide moves, guide trash and restore, and OpenAPI re-syncs in the same transaction as audiences.
- `apps/server/src/storage/store.ts`: threads of notebooks and collections across trash, restore and purge.
- `apps/server/src/auth/roles.ts`: API-COMMENT-RESOLVE needs `viewer`.
- `apps/web/src/portal/api.ts`: the client function and types.

`storage/guides.ts` and `storage/openapi.ts` are in `touches` but needed no change: they already call the audience hooks.

## Choices

- **Confirmed by duke on 2026-12-15**: the three new columns; and a thread that was resolved before its page went to the trash comes back resolved, not open.
- **Orphaned threads** can't be resolved or reopened (409).
- **Notebooks**: their threads hang on the notebook's id. The hub has no endpoint that renames one notebook, so a path changes only by a collection rename or a restore under another name.
- **Returning endpoint**: when a later re-sync has a removed endpoint again, its threads reopen.
- **Collections**: trashing one orphans the threads on its notebooks and API Reference pages. Restoring it reopens them, except on notebooks trashed before it.
- **Notebook deleted by a re-sync**: it skips the trash, so its threads are kept as orphaned.
- **Older threads** have no `op_key`: their first re-sync finds them by method and path, then stores it.

## Outside touches

- `apps/server/src/db/schema.ts`: stores who resolved a thread and when, and an endpoint's operation key (AC1, AC3).
- `apps/server/src/storage/threads.ts`: one place for the thread statements that `store.ts` and `audience.ts` both run (AC2–AC4).
- `apps/server/src/storage/audience.ts`: the rename and re-sync hooks of US-H5.2/AC4 (AC2–AC4).
- `apps/web/src/portal/api.ts`: the client function AGENTS.md asks for with a new endpoint (AC1). No screen uses it before US-H6.6.
- `apps/server/test/roles.test.ts`: the `ACCESS` row of API-COMMENT-RESOLVE (AC1).

## Quick gate

Run on 2026-12-15, all passed:

- `pnpm --filter @beepost-hub/server typecheck`: exit 0, tests included
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/web build`: exit 0, with Vite's chunk size warning
- Lint: not run, the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are written and have not been run. Unless named otherwise they are in `apps/server/test/comments.test.ts`.

- **AC1** "US-H6.3/AC1": a viewer resolves another user's thread, the list with and without `?resolved=1`, reopening, and refused requests. `roles.test.ts` checks every role.
- **AC2** "US-H6.3/AC2": a moved guide page, a moved folder with nested pages, and a notebook in a renamed collection.
- **AC3** "US-H6.3/AC3": an endpoint followed by operationId and by method and path, a removed one orphaned, and one that returns.
- **AC4** "US-H6.3/AC4": a guide, a notebook and a collection trashed, restored and purged.

## Verify

The last command starts a temporary Postgres container, so it needs Docker and the free port 55432. It proves the same criteria on Postgres.

- `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` — US-H6.3/AC1, US-H6.3/AC2, US-H6.3/AC3, US-H6.3/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H6.3/AC1
- `docker run -d --rm --name hub-verify-h63 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h63 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts; s=$?; docker stop hub-verify-h63; exit $s)` — US-H6.3/AC1, US-H6.3/AC2, US-H6.3/AC3, US-H6.3/AC4

## Left out and follow-ups

- A thread on a tag folder that a re-sync removes keeps its state: AC3 names endpoints only.
- No endpoint lists orphaned threads before US-H6.7. A trashed guide's threads have the key `~<trash id>`, a removed endpoint's `~<collection id>/ops/<METHOD /path>`.
- A guide moved or deleted on disk, not through the hub, leaves its threads at the old path.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 13:09: a batch of 3 built stories (US-H6.1, US-H6.2, US-H6.3), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 7.9s; [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 8s; [V7](#v7) `docker run -d --rm --name hub-verify-h63 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h63 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts; s=$?; docker stop hub-verify-h63; exit $s)` pass · exit 0 · 41.4s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 7.9s; [V7](#v7) `docker run -d --rm --name hub-verify-h63 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h63 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts; s=$?; docker stop hub-verify-h63; exit $s)` pass · exit 0 · 41.4s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 7.9s; [V7](#v7) `docker run -d --rm --name hub-verify-h63 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h63 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts; s=$?; docker stop hub-verify-h63; exit $s)` pass · exit 0 · 41.4s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` pass · exit 0 · 7.9s; [V7](#v7) `docker run -d --rm --name hub-verify-h63 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h63 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts; s=$?; docker stop hub-verify-h63; exit $s)` pass · exit 0 · 41.4s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts` — pass · exit 0 · 7.9s · proves US-H6.3/AC1, US-H6.3/AC2, US-H6.3/AC3, US-H6.3/AC4 · also named by US-H6.1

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

### V3

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 8s · proves US-H6.3/AC1 · also named by US-H6.1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (484 tests) 5703ms

 Test Files  1 passed (1)
      Tests  484 passed (484)
   Start at  13:09:10
   Duration  7.27s (transform 362ms, setup 0ms, collect 1.28s, tests 5.70s, environment 0ms, prepare 92ms)
```

### V7

`docker run -d --rm --name hub-verify-h63 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h63 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments.test.ts test/roles.test.ts; s=$?; docker stop hub-verify-h63; exit $s)` — pass · exit 0 · 41.4s · proves US-H6.3/AC1, US-H6.3/AC2, US-H6.3/AC3, US-H6.3/AC4

```text
e1d19e8a720f412117bd51ed916a4d998dc0c40ccb9d7b48b23c7fe3e6565102
127.0.0.1:5432 - no response (×4)
127.0.0.1:5432 - accepting connections

 RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (484 tests) 20858ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-WORKSPACE-DELETE as owner (API token) → 200  423ms
   ✓ US-H1.3/AC5 permission matrix: routes outside a workspace > API-USER-WORKSPACES: anonymous 401, member 403, org admin 200, API token 403  1248ms
   ✓ US-H1.3/AC5 permission matrix: routes outside a workspace > API-APIREF-LIST: anonymous 401, member 200, org admin 200, API token 200  680ms
   ✓ US-H1.3/AC5 permission matrix: routes outside a workspace > API-LLMS-TXT: anonymous 401, member 200, org admin 200, API token 200  872ms
   ✓ US-H1.3/AC5 permission matrix: routes outside a workspace > API-MCP-ENDPOINT: anonymous 401, member 401, org admin 401, API token 200  331ms
   ✓ US-H1.3/AC5 permission matrix: routes outside a workspace > API-SEARCH-REINDEX: anonymous 401, member 403, org admin 200, API token 403  982ms
   ✓ US-H1.3/AC4 members > an owner sets members' roles; removing or demoting the last owner answers 409  684ms
 ✓ test/comments.test.ts (24 tests) 9543ms
   ✓ US-H6.1/AC1 API-COMMENT-CREATE > opens a thread on each kind of page and adds replies to it  316ms
   ✓ US-H6.1/AC4 API-COMMENT-DELETE > shows a first comment with replies as deleted, and drops the thread with its last comment  301ms
   ✓ US-H6.3/AC2 a moved page > keeps a guide page's threads  414ms
   ✓ US-H6.3/AC2 a moved page > keeps those of every page in a moved folder, and of no other folder  779ms
   ✓ US-H6.3/AC3 an OpenAPI re-sync > follows an endpoint by operationId, else by method and path, and orphans the threads of a removed one  1472ms
   ✓ US-H6.3/AC3 an OpenAPI re-sync > keeps the threads of a notebook the re-sync deletes, orphaned  401ms
   ✓ US-H6.3/AC4 the trash > orphans a guide's threads, puts them back with it, and deletes them with it  777ms
   ✓ US-H6.3/AC4 the trash > does the same for a notebook  348ms
   ✓ US-H6.3/AC4 the trash > does the same for the pages of a collection, but not for a notebook trashed before it  714ms
   ✓ US-H6.1/AC5 writes a minute per user > answers 429 to a user's 31st write, not to reads nor to another user  643ms

 Test Files  2 passed (2)
      Tests  508 passed (508)
   Start at  13:10:05
   Duration  33.92s (transform 404ms, setup 0ms, collect 2.76s, tests 30.40s, environment 0ms, prepare 187ms)

hub-verify-h63
[outdiet: generic, 35 → 33 lines; the full output was not kept]
```
