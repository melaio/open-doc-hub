# Report — US-H3.8 Secret reveal history

The story's code was already in the repository when this report was written, on 2026-12-29. It was read against the acceptance criteria and checked with the commands below; no code was changed.

## What is built

- `apps/server/src/db/schema.ts`: the `secret_reveals` table, for SQLite and Postgres, with an index on workspace and time. It has no column for the value.
- `apps/server/src/routes/secrets.ts`: API-SECRET-REVEAL writes a row (user, time, collection, env, profile, variable) as well as the server log line. API-SECRET-HISTORY (`GET /api/workspaces/:ws/env/history?variable=&user=`) returns the rows.
- `apps/server/src/secrets/service.ts`: `recordReveal`, `revealHistory` (newest first, filtered by exact variable name and by user email) and `forgetReveals` (drops rows older than 90 days).
- `apps/server/src/app.ts`: the purge job calls `forgetReveals` at start-up and once a day.
- `apps/server/src/auth/roles.ts`: API-SECRET-HISTORY for owners only.
- `apps/web/src/api.ts`: `secretHistory`, with its API-* comment.
- `apps/web/src/screens/WorkspaceEnv.tsx`: SCR-WORKSPACE-ENV shows owners a History tab with the rows and filters by variable and user email.

## Quick gate

Run on 2026-12-29 in the main checkout, with its other uncommitted changes in place.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web build`: exit 0, with warnings about chunks over 500 kB and a dynamic import that is also static
- Lint: the project has no lint script.

The story's screen test, against a mocked hub, was also run once, apart from the gate:

- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx`: 5 passed (1 for this story, 3 for US-H3.5, 1 for US-H3.6)

The server tests under Verify are integration tests, so they were not run for this report.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/reveal-history.test.ts` — US-H3.8/AC1, US-H3.8/AC2, US-H3.8/AC3
- `pnpm --filter @beepost-hub/server exec vitest run test/secrets-roles.test.ts` — US-H3.8/AC1 (the server log line)
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H3.8/AC2 (owners only)
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` — US-H3.8/AC4

## Not covered

- AC2: an answer holds at most the 500 newest matching rows (`REVEAL_LIMIT`). Neither the answer nor the History tab says when older ones are left out.
- AC3: the test calls `forgetReveals` directly. That the start-up and daily job call it was checked only by reading `app.ts`.
- AC4: no test checks that editors and viewers don't get the History tab; the condition was checked by reading the screen. The user filter has no screen test, only a server one.

## Verify results

verify: pass · commit 2782c748 · diff c6d2e97a · round 0 · by spec-manager · 2026-12-29 22:43

Run by Melaio, not by a model, on 2026-12-29 22:43: a batch of 8 built stories (US-H3.1, US-H3.2, US-H3.3, US-H3.4, US-H3.5, US-H3.6, US-H3.7, US-H3.8), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC2** ticked by Verify — [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.9s; [V15](#v15) `pnpm --filter @beepost-hub/server exec vitest run test/reveal-history.test.ts` pass · exit 0 · 2.7s
- **AC4** ticked by Verify — [V11](#v11) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` pass · exit 0 · 3.7s
- **AC1** ticked by Verify — [V15](#v15) `pnpm --filter @beepost-hub/server exec vitest run test/reveal-history.test.ts` pass · exit 0 · 2.7s; [V16](#v16) `pnpm --filter @beepost-hub/server exec vitest run test/secrets-roles.test.ts` pass · exit 0 · 2.3s
- **AC3** ticked by Verify — [V15](#v15) `pnpm --filter @beepost-hub/server exec vitest run test/reveal-history.test.ts` pass · exit 0 · 2.7s

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.9s · proves US-H3.8/AC2 · also named by US-H3.1, US-H3.2, US-H3.3, US-H3.5, US-H3.6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 10203ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:43:23
   Duration  12.27s (transform 592ms, setup 0ms, collect 1.81s, tests 10.20s, environment 0ms, prepare 57ms)
```

### V11

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` — pass · exit 0 · 3.7s · proves US-H3.8/AC4 · also named by US-H3.5, US-H3.6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/WorkspaceEnv.test.tsx (5 tests) 618ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
   Start at  22:44:13
   Duration  2.75s (transform 190ms, setup 260ms, collect 321ms, tests 618ms, environment 698ms, prepare 157ms)
```

### V15

`pnpm --filter @beepost-hub/server exec vitest run test/reveal-history.test.ts` — pass · exit 0 · 2.7s · proves US-H3.8/AC1, US-H3.8/AC2, US-H3.8/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/reveal-history.test.ts (3 tests) 604ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  22:44:27
   Duration  2.17s (transform 424ms, setup 0ms, collect 1.37s, tests 604ms, environment 0ms, prepare 45ms)
```

### V16

`pnpm --filter @beepost-hub/server exec vitest run test/secrets-roles.test.ts` — pass · exit 0 · 2.3s · proves US-H3.8/AC1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/secrets-roles.test.ts (7 tests) 264ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:44:29
   Duration  1.78s (transform 417ms, setup 0ms, collect 1.31s, tests 264ms, environment 0ms, prepare 39ms)
```
