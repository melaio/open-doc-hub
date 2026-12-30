# Report — US-H6.4 Comments under H5 audiences

## What changed

- `apps/server/src/auth/roles.ts`: the five API-COMMENT-* endpoints take `reader` instead of `viewer`.
- `apps/server/src/storage/audience.ts`: `keyOf` takes the caller's sight and checks the page's effective audience. A group reader gets the same 404 for a hidden page and a missing one.
- `apps/server/src/storage/comments.ts`: every call takes the caller's sight, also those that name a thread or a comment by id. Members-only threads are left out in the query.
- `apps/server/src/routes/comments.ts`: API-COMMENT-CREATE takes `visibility`, `members` (default) or `shared`, on a new thread. API-COMMENT-LIST returns it.
- `apps/server/test/comments-access.test.ts` (new): AC1 to AC5.

## Choices

- **Confirmed by duke on 2026-12-15, counts**: no endpoint returns a count yet, so AC3 and AC5 are proved on the number of threads API-COMMENT-LIST returns. US-H6.6 builds API-COMMENT-COUNTS on the same filter. Since then US-H6.6 has added it, so AC3 is now proved on its counts too.
- **Confirmed by duke on 2026-12-15, public pages**: a non-member comments only where the audience is `groups` and names one of their groups. On a public page comments are for members only. So a page that goes from `groups` to `public` hides its threads from that group.
- **APIs and tag folders**: the audience must name the reader's group, and they must read at least one endpoint in it. An API with every endpoint hidden answers 404.
- **Anchors on an API's overview**: a reader's overview lists fewer endpoints than a member's. They get the text around a quote from their own overview, and `anchor: null` when the quote isn't in it. They can only anchor to text they read.
- **A reader who sends `visibility: "members"`** gets a shared thread, not an error.
- **Visibility is set when the thread is opened**: no criterion asks to change it later.

## Outside touches

- `apps/server/test/roles.test.ts`: the five rows expect `reader`, since that test compares itself with `ACCESS` (AC2).

## Quick gate

Run again on 2026-12-15 in the main checkout, after Verify round 1:

- `pnpm --filter @beepost-hub/server typecheck`: passed (exit 0), tests included.
- `pnpm --filter @beepost-hub/server build`: passed (exit 0).
- Lint: not run, the project has no lint script.

Run again on 2026-12-16, after the tests of AC2, AC4 and AC5 were widened, in a temporary copy of the project with those changes: the same typecheck and build both passed.

Round 1 failed only on the Postgres command: OrbStack, which provides Docker here, wasn't running, so no test ran. The code didn't change; the command now starts OrbStack itself (see Verify).

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are in `apps/server/test/comments-access.test.ts`. They passed on SQLite in Verify round 1. On 2026-12-16 the whole file passed on SQLite and on Postgres 16 (7 tests each).

- **AC1** "AC1": eight hidden pages, each compared with a missing one on list and create; reply, resolve, edit and delete compared with a missing id. Both must be 404 with the same body, once the page's name or the id is swapped. Run on 2026-12-16: passed on SQLite and on Postgres 16 (`-t 'AC1:'`, 1 passed). The two endpoints added by later stories have the same comparison in their own tests, passed on SQLite the same day: API-COMMENT-COUNTS in "US-H6.6/AC4" (same file), API-MENTION-SUGGEST in "AC1" of `apps/server/test/notifications.test.ts`.
- **AC2** "AC2" (two tests): a reader creates, replies, resolves and lists on a guide, an API, a tag folder and an endpoint; refused on a notebook and a public page; nothing of a hidden endpoint in an anchor. Added on 2026-12-16: a guide and an API shared with another group only answer 404 to list, create, reply and resolve, until their audience names the reader's group too. Reply and resolve on a notebook's thread are refused in "AC1". Run on 2026-12-16 in a temporary copy of the project with that addition: both tests passed on SQLite and on Postgres 16 (`-t 'AC2:'`, 2 passed), typecheck passed.
- **AC3** "AC3": the default, a shared thread, a reader's thread (shared even when they send `members`), and the lists of both, resolved threads included. Counts: "US-H6.6/AC4" in the same file, where API-COMMENT-COUNTS gives the member 2 and the reader 1 on a guide and on an endpoint that each have one shared and one members-only thread. Run on 2026-12-16 in the main checkout: both tests passed on SQLite and on Postgres 16 (`-t 'AC3:|US-H6.6/AC4:'`, 2 passed).
- **AC4** "AC4": on a public guide and a public API endpoint page, each with a shared thread, 401 from all seven endpoints (list, create or reply, resolve, edit, delete, API-COMMENT-COUNTS, API-MENTION-SUGGEST); no comment text, id or thread list in the page's HTML, JSON or Markdown, nor in the public page tree. The last two endpoints and the API page were added to the test on 2026-12-16. Run that day in a temporary copy of the project with that addition: passed on SQLite and on Postgres 16 (`-t 'AC4: a signed-out'`, 1 passed); `roles.test.ts` passed on SQLite (504 tests); typecheck passed.
- **AC5** "AC5": a guide and a tag folder set to members, listed and counted again, then set back; and a reader who leaves the group. The reader goes from 2 threads and a count of 2 to a 404 on the list and no count (the guide is left out of API-COMMENT-COUNTS; the API, with no endpoint left to read, answers 404), and back to 2 when the audience is set back. The member keeps 2 after the audience narrows. The counts were added to the test on 2026-12-16. Run that day in a temporary copy of the project with that addition: passed on SQLite and on Postgres 16.

## Required tests and project checks

Run on 2026-12-16 in the main checkout, with every test change of this story in place.

- Required test on SQLite, `pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts`: exit 0.

  ```text
  ✓ test/comments-access.test.ts (7 tests) 3643ms
  Test Files  1 passed (1)
       Tests  7 passed (7)
  ```

- The same test on Postgres 16, with `HUB_DATABASE_URL` set to a temporary container as in the last command under Verify: exit 0.

  ```text
  ✓ test/comments-access.test.ts (7 tests) 8113ms
  Test Files  1 passed (1)
       Tests  7 passed (7)
  ```

- `pnpm --filter @beepost-hub/server typecheck`: exit 0. `pnpm --filter @beepost-hub/server build`: exit 0.
- Server suite, `pnpm --filter @beepost-hub/server test`: **exit 1**, one test of US-H6.6 fails. `comments-access.test.ts`, `roles.test.ts` (504 tests) and `notifications.test.ts` (9 tests) pass in it.

  ```text
  FAIL  test/comments.test.ts > US-H6.6/AC4 API-COMMENT-COUNTS > counts the open threads of every guide in one call, not comments nor resolved and outdated threads
  AssertionError: {"error":"a guide starts with a frontmatter that has a title (---, title: …, ---)"}: expected 422 to be 200
  Test Files  1 failed | 40 passed (41)
       Tests  1 failed | 894 passed (895)
  ```

  Not caused by US-H6.4: the test (`apps/server/test/comments.test.ts:489`) saves a guide without the title that `apps/server/src/storage/guides.ts:155` requires. Left for US-H6.6, whose test it is.
- The checks of the other packages (web, CLI, runner, format, openapi) were not run: this story changes only the server.

## Verify

The last command starts a temporary Postgres container, so it needs Docker and the free port 55432. It proves the same criteria on Postgres. If Docker is down it starts OrbStack and waits up to 60 s for Docker to answer; it ignores the exit code of `orb start`, which can time out although Docker comes up.

- `pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` — US-H6.4/AC1, US-H6.4/AC2, US-H6.4/AC3, US-H6.4/AC4, US-H6.4/AC5
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H6.4/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/notifications.test.ts -t 'AC1'` — US-H6.4/AC1
- `(docker info >/dev/null 2>&1 || { orb start; for i in $(seq 60); do docker info >/dev/null 2>&1 && break; sleep 1; done; }); docker run -d --rm --name hub-verify-h64 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h64 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts; s=$?; docker stop hub-verify-h64; exit $s)` — US-H6.4/AC1, US-H6.4/AC2, US-H6.4/AC3, US-H6.4/AC4, US-H6.4/AC5

## Left out and follow-ups

- Done in US-H6.6: `apps/web/src/portal/api.ts` has `visibility`.
- Open, for US-H6.6: its counts test in `apps/server/test/comments.test.ts:489` fails, see Required tests and project checks.
- Done in US-H6.6: API-COMMENT-COUNTS has its own test that a group reader gets no count of members-only threads or hidden pages ("US-H6.6/AC4" in `apps/server/test/comments-access.test.ts`).

## Verify results

Run by Melaio, not by a model, on 2026-12-15 14:35: a batch of 3 built stories (US-H6.4, US-H6.5, US-H6.6), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** not ticked: Verify failed — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` pass · exit 0 · 5.6s; [V3](#v3) `docker run -d --rm --name hub-verify-h64 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h64 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts; s=$?; docker stop hub-verify-h64; exit $s)` fail · exit 1 · 50ms
- **AC2** not ticked: Verify failed — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` pass · exit 0 · 5.6s; [V3](#v3) `docker run -d --rm --name hub-verify-h64 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h64 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts; s=$?; docker stop hub-verify-h64; exit $s)` fail · exit 1 · 50ms
- **AC3** not ticked: Verify failed — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` pass · exit 0 · 5.6s; [V3](#v3) `docker run -d --rm --name hub-verify-h64 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h64 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts; s=$?; docker stop hub-verify-h64; exit $s)` fail · exit 1 · 50ms
- **AC4** not ticked: Verify failed — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` pass · exit 0 · 5.6s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 6.4s; [V3](#v3) `docker run -d --rm --name hub-verify-h64 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h64 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts; s=$?; docker stop hub-verify-h64; exit $s)` fail · exit 1 · 50ms
- **AC5** not ticked: Verify failed — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` pass · exit 0 · 5.6s; [V3](#v3) `docker run -d --rm --name hub-verify-h64 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h64 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts; s=$?; docker stop hub-verify-h64; exit $s)` fail · exit 1 · 50ms

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts` — pass · exit 0 · 5.6s · proves US-H6.4/AC1, US-H6.4/AC2, US-H6.4/AC3, US-H6.4/AC4, US-H6.4/AC5 · also named by US-H6.6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/comments-access.test.ts (7 tests) 3235ms
   ✓ US-H6.4 comments under audiences > AC1: a page the caller may not read answers every comment endpoint the 404 of a missing one  702ms
   ✓ US-H6.4 comments under audiences > AC2: a group reader comments only on pages shared with their group  504ms
   ✓ US-H6.4 comments under audiences > AC2: an anchor on an API's overview tells a group reader nothing of a hidden endpoint  356ms
   ✓ US-H6.4 comments under audiences > AC3: a member's thread is members-only unless shared, a group reader's always shared  401ms
   ✓ US-H6.4 comments under audiences > US-H6.6/AC4: a group reader gets counts of the shared threads on the pages they comment on only  418ms
   ✓ US-H6.4 comments under audiences > AC4: a signed-out visitor gets 401 from every comment endpoint, and a public page holds no comment data  410ms
   ✓ US-H6.4 comments under audiences > AC5: when an audience narrows, the threads are gone at once for who lost access  445ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  14:35:26
   Duration  4.90s (transform 348ms, setup 0ms, collect 1.45s, tests 3.24s, environment 0ms, prepare 57ms)
```

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 6.4s · proves US-H6.4/AC4 · also named by US-H6.5, US-H6.6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (504 tests) 4803ms

 Test Files  1 passed (1)
      Tests  504 passed (504)
   Start at  14:35:31
   Duration  5.92s (transform 259ms, setup 0ms, collect 944ms, tests 4.80s, environment 0ms, prepare 38ms)
```

### V3

`docker run -d --rm --name hub-verify-h64 -e POSTGRES_PASSWORD=hub -p 127.0.0.1:55432:5432 postgres:16-alpine && (for i in $(seq 60); do docker exec hub-verify-h64 pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done; HUB_DATABASE_URL=postgres://postgres:hub@127.0.0.1:55432/postgres pnpm --filter @beepost-hub/server exec vitest run test/comments-access.test.ts; s=$?; docker stop hub-verify-h64; exit $s)` — fail · exit 1 · 50ms · proves US-H6.4/AC1, US-H6.4/AC2, US-H6.4/AC3, US-H6.4/AC4, US-H6.4/AC5

```text
failed to connect to the docker API at unix:///Users/duke/.orbstack/run/docker.sock; check if the path is correct and if the daemon is running: dial unix /Users/duke/.orbstack/run/docker.sock: connect: no such file or directory
```
