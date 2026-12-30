# Report — US-H5.6 Publish history

## What changed

- `apps/server/src/db/schema.ts`: the new table `publish_events` (SQLite and Postgres, with an index on workspace and time).
- `apps/server/src/storage/history.ts` (new):
  - `publishEntries()` builds one change's row. A change that leaves the value as it was writes none.
  - Times only go up, so changes in one millisecond keep their order.
  - `PublishHistory.list()` reads a page of 50, newest first. It names groups at read time and joins users.
- Where entries are written:
  - `storage/audience.ts`: API-AUDIENCE-SET, in its transaction.
  - `storage/slugs.ts`: API-SITE-SLUG-SET in its transaction; API-PAGE-SLUG-SET for pages, folders and APIs, right after its change.
  - A local `now` in `setSlug` that shadowed `now()` was renamed before any run.
- `routes/audience.ts`, `app.ts`, `auth/roles.ts`: API-PUBLISH-HISTORY, `GET /api/workspaces/:ws/publish/history?page=`, owner in `ACCESS`.
- `storage/store.ts`: a purged workspace takes its history with it. `test/hub.ts` empties the table between Postgres tests.
- Web:
  - `api.ts`: `publishHistory()`.
  - `screens/PublishHistory.tsx`: SCR-PUBLISH-HISTORY, a section of SCR-WORKSPACE-SETTINGS for owners. It shows a table of who, what, from and to, with Newer and Older buttons.

## Verification

| AC | Evidence |
|---|---|
| AC1 | `publish-history.test.ts` › "AC1 …": checks the user, time, target and old and new values of each change, newest first: a folder made public, a page given a groups audience and then set to inherit, a page slug, an API slug and the site slug. Setting the same value again, a 409 site slug and a 400 audience write no entry. |
| AC2 | › "AC2 …": 55 changes come back as 50 on page 1 (`next: 2`) and 5 on page 2 (`next: null`), with distinct times newest first. Page 3 is empty, `page` values 0, x and 1.5 answer 400, and an editor and a viewer get 403. The `roles.test.ts` row has API-PUBLISH-HISTORY as owner. |
| AC3 | Server side, in › "AC1 …": a deleted group comes back with `name: null`, and an offboarded user keeps their email and name with `disabled: true`. `WorkspaceSettings.test.tsx` › "US-H5.6/AC3: SCR-PUBLISH-HISTORY lists the changes …" checks "deleted group", "Ann (offboarded)", "quick (default)", and that Older asks for page 2 and shows an unknown user. › "… an editor or a viewer gets no publish history" checks that it never asks for it. |

## Quick gate

Run on 2026-12-29 in the working tree, which also holds other stories' uncommitted changes.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0, with Vite's warning about chunks over 500 kB
- Lint: not run, the project has no lint script and no linter config.

The story's test files were also run once, with the commands under Verify: `publish-history.test.ts` 2 passed, `roles.test.ts` 825 passed, `WorkspaceSettings.test.tsx` 10 passed; 0 failed.

Not run: the full server and web suites, e2e, and Postgres.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/publish-history.test.ts` — US-H5.6/AC1, US-H5.6/AC2, US-H5.6/AC3
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H5.6/AC2
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` — US-H5.6/AC3

## Left out and follow-ups

- These changes are not recorded:
  - when deleting a group drops it from an audience (US-H5.1/AC3);
  - slugs and redirects that a guide move or collection rename carries along;
  - the site slug that a workspace rename pins.
  None of them makes a page public.
- A page, folder or API slug entry is written right after its change, not in the same transaction. A crash between the two would lose the entry, not the change.
- History is kept until the workspace is purged; there is no 90-day purge as for secret reveals. Add one if the table grows.
- Only SQLite was run; the Postgres run (`HUB_DATABASE_URL`) is still to do.

## Verify results

verify: pass · commit 2782c748 · diff 331c70d2 · round 0 · by spec-manager · 2026-12-29 22:44

Run by Melaio, not by a model, on 2026-12-29 22:44: a batch of 6 built stories (US-H5.1, US-H5.2, US-H5.3, US-H5.4, US-H5.5, US-H5.6), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC2** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.4s; [V18](#v18) `pnpm --filter @beepost-hub/server exec vitest run test/publish-history.test.ts` pass · exit 0 · 2.9s
- **AC3** ticked by Verify — [V17](#v17) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` pass · exit 0 · 2.3s; [V18](#v18) `pnpm --filter @beepost-hub/server exec vitest run test/publish-history.test.ts` pass · exit 0 · 2.9s
- **AC1** ticked by Verify — [V18](#v18) `pnpm --filter @beepost-hub/server exec vitest run test/publish-history.test.ts` pass · exit 0 · 2.9s

### V6

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.4s · proves US-H5.6/AC2 · also named by US-H5.2, US-H5.4, US-H5.5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 9922ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:45:14
   Duration  11.81s (transform 520ms, setup 0ms, collect 1.65s, tests 9.92s, environment 0ms, prepare 49ms)
```

### V17

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` — pass · exit 0 · 2.3s · proves US-H5.6/AC3 · also named by US-H5.5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/WorkspaceSettings.test.tsx (10 tests) 553ms

 Test Files  1 passed (1)
      Tests  10 passed (10)
   Start at  22:47:27
   Duration  1.73s (transform 120ms, setup 203ms, collect 218ms, tests 553ms, environment 370ms, prepare 86ms)
```

### V18

`pnpm --filter @beepost-hub/server exec vitest run test/publish-history.test.ts` — pass · exit 0 · 2.9s · proves US-H5.6/AC1, US-H5.6/AC2, US-H5.6/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/publish-history.test.ts (2 tests) 746ms
   ✓ US-H5.6 publish history > AC1: each audience, slug and site change records the user, time, target and old and new values; no change, no entry  327ms
   ✓ US-H5.6 publish history > AC2: newest first, 50 a page; an editor and a viewer get 403  419ms

 Test Files  1 passed (1)
      Tests  2 passed (2)
   Start at  22:47:29
   Duration  2.36s (transform 456ms, setup 0ms, collect 1.38s, tests 746ms, environment 0ms, prepare 44ms)
```
