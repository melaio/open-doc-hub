# Report — US-H3.2 Trash for workspaces and collections

The story's code was already in the repository when this report was written, on 2026-12-29. Its main parts were read against the acceptance criteria and checked with the commands below; no product code was changed. After review round 1, two AC1 cases were added to `apps/server/test/trash.test.ts`: the API reference's 404, and guides and endpoints leaving search.

## What is built

- `apps/server/src/routes/workspaces.ts`: API-WORKSPACE-DELETE and API-COLLECTION-DELETE send the item to the trash.
- `apps/server/src/routes/trash.ts`: API-TRASH-LIST, API-TRASH-RESTORE and API-TRASH-PURGE, keyed by the item's id. Someone who may not see an item gets 404.
- `apps/server/src/storage/store.ts`: `trashWorkspace` and `trashCollection` move the folder to `.trash/<id>`, mark the row deleted and free its name. `restoreTrash` puts it back, or answers 409 with `name` when the name is taken. `purgeTrash` and `purgeExpired` remove the rows, the secrets and the folder.
- `apps/server/src/db/schema.ts`: `deleted_at` and `trashed_name` on `workspaces` and `collections`, for SQLite and Postgres.
- `apps/server/src/search/index.ts`: a trashed workspace or collection leaves the results.
- `apps/server/src/config.ts`, `main.ts` and `app.ts`: `HUB_TRASH_DAYS` (default 30), with a purge at start-up and every 24 hours.
- `apps/server/src/auth/roles.ts`: the rows of the five endpoints.
- `apps/web/src/api.ts`: the client functions of the five endpoints.
- `apps/web/src/screens/WorkspaceSettings.tsx`: SCR-WORKSPACE-SETTINGS deletes the workspace or a collection after its name is typed.
- `apps/web/src/screens/WorkspaceTrash.tsx`: SCR-WORKSPACE-TRASH lists the trashed items with Restore and Delete forever.

The trash also holds single notebooks and guides; that part belongs to US-H4.6.

## Quick gate

Run again on 2026-12-29 for review round 1, in the main checkout with its other uncommitted changes and the new cases of `trash.test.ts` in place.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0, with a warning about chunks over 500 kB
- Lint: the project has no lint script.

The story's tests were also run, apart from the gate. `trash.test.ts` was rerun for round 1 with its new cases, in the same checkout; the other three are from the first run:

- `trash.test.ts`: 9 passed
- `roles.test.ts`: 825 passed
- `WorkspaceTrash.test.tsx`: 5 passed
- `WorkspaceSettings.test.tsx`: 10 passed

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts` — US-H3.2/AC1, US-H3.2/AC2, US-H3.2/AC3, US-H3.2/AC4, US-H3.2/AC5
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H3.2/AC1
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceTrash.test.tsx` — US-H3.2/AC6
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` — US-H3.2/AC6

## Not covered

- AC5: the tests call `purgeExpired` and restart the hub; the 24-hour timer that calls it is not exercised.
- `trash.test.ts` has no case where the database fails during a delete or a restore, so moving the folder back is not proven by it.

## Verify results

verify: pass · commit 2782c748 · diff 11e9678f · round 0 · by spec-manager · 2026-12-29 22:43

Run by Melaio, not by a model, on 2026-12-29 22:43: a batch of 8 built stories (US-H3.1, US-H3.2, US-H3.3, US-H3.4, US-H3.5, US-H3.6, US-H3.7, US-H3.8), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.9s; [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts` pass · exit 0 · 3.6s
- **AC6** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` pass · exit 0 · 2.6s; [V5](#v5) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceTrash.test.tsx` pass · exit 0 · 2.3s
- **AC2** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts` pass · exit 0 · 3.6s
- **AC3** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts` pass · exit 0 · 3.6s
- **AC4** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts` pass · exit 0 · 3.6s
- **AC5** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts` pass · exit 0 · 3.6s

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.9s · proves US-H3.2/AC1 · also named by US-H3.1, US-H3.3, US-H3.5, US-H3.6, US-H3.8

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 10203ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:43:23
   Duration  12.27s (transform 592ms, setup 0ms, collect 1.81s, tests 10.20s, environment 0ms, prepare 57ms)
```

### V3

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` — pass · exit 0 · 2.6s · proves US-H3.2/AC6 · also named by US-H3.1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/WorkspaceSettings.test.tsx (10 tests) 569ms

 Test Files  1 passed (1)
      Tests  10 passed (10)
   Start at  22:43:36
   Duration  2.03s (transform 111ms, setup 230ms, collect 214ms, tests 569ms, environment 529ms, prepare 106ms)
```

### V4

`pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts` — pass · exit 0 · 3.6s · proves US-H3.2/AC1, US-H3.2/AC2, US-H3.2/AC3, US-H3.2/AC4, US-H3.2/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/trash.test.ts (7 tests) 1285ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:43:38
   Duration  3.07s (transform 426ms, setup 0ms, collect 1.56s, tests 1.28s, environment 0ms, prepare 46ms)
```

### V5

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceTrash.test.tsx` — pass · exit 0 · 2.3s · proves US-H3.2/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/WorkspaceTrash.test.tsx (5 tests) 304ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
   Start at  22:43:42
   Duration  1.60s (transform 171ms, setup 227ms, collect 341ms, tests 304ms, environment 354ms, prepare 75ms)
```
