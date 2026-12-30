# Report — US-H4.6 Delete notebooks and guides to the trash

## Review feedback

"needs the trash of US-H3.2": that trash is in the code now (US-H3.2 is `built`), and this story extends it. The story had no earlier report.

## What changed

- `apps/server/src/mcp/tools/delete.ts` (new): `delete_notebook` and `delete_guide`.
- `apps/server/src/storage/store.ts`: `trashNotebook`; the trash lists, restores and purges notebooks and guides.
- `apps/server/src/storage/guides.ts`: `trash` and `restore` for a guide.
- `apps/server/src/routes/guides.ts`: API-GUIDE-DELETE, and the code it shares with the tool and the restore.
- `apps/server/src/routes/notebooks.ts`: API-NOTEBOOK-DELETE moves to the trash.
- `apps/server/src/routes/trash.ts`: editors see and restore notebooks and guides.
- `apps/server/src/auth/roles.ts`: API-GUIDE-DELETE needs `editor`.
- `apps/web/src/screens/WorkspaceTrash.tsx`: the two new kinds and a "Deleted by" column.

## Choices

- **Where the trash data is** (asked, 2026-12-15): a new table `trash_items`. A trashed notebook keeps its row, and so its secrets, under the path `~<id>`.
- **`If-Match` on API-NOTEBOOK-DELETE** (asked, 2026-12-15): optional, so existing API clients keep working. The tools and API-GUIDE-DELETE always need the version.
- **Audience and slug**: they go to the trash with the guide. A new page at the same path doesn't inherit them, and a restore brings them back.
- **Delete forever**: owners only. An editor gets 403, and the screen hides the button (`canPurge`).
- **Restore under another path**: `name` in API-TRASH-RESTORE is the new path of a notebook or guide.
- **Env notebooks**: restoring one follows `HUB_ENV_SETUP_ROLE`, as deleting one does.
- **A notebook whose collection is in the trash** is not listed and can't be restored before its collection (409). It is purged with the collection.

## Outside touches

- `apps/server/src/db/schema.ts`: the `trash_items` table, approved before the change (AC1, AC3).
- `apps/server/src/storage/audience.ts`: a trashed guide no longer opens the workspace to its group or public readers (AC4).
- `apps/server/src/auth/service.ts`: checks that a caller is an editor by workspace id, as the trash routes need (AC3).
- `apps/server/src/app.ts`: gives the tools to `/mcp` and the guide services to the trash routes (AC1, AC3).
- `apps/web/src/api.ts`: the new item kinds in `TrashItem` (AC5).
- `apps/web/src/screens/WorkspaceTrash.test.tsx`: the screen test the story asks for (AC5).
- `README.md`: `HUB_TRASH_DAYS` also covers notebooks and guides (AC4).

## Quick gate

Run on 2026-12-15:

- `pnpm --filter @beepost-hub/server typecheck`: passed (exit 0), tests included.
- `pnpm --filter @beepost-hub/server build`: passed (exit 0).
- `pnpm --filter @beepost-hub/web typecheck`: passed (exit 0).
- `pnpm --filter @beepost-hub/web build`: passed (exit 0), with Vite's chunk-size warning.
- Lint: the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are written and have not been run. The server tests are in `apps/server/test/mcp-delete.test.ts`.

- **AC1** "US-H4.6/AC1": both tools move the file to the trash byte for byte; a stale version answers 409 and deletes nothing; an env's secret is revealed again after a restore; API-GUIDE-DELETE answers 428 without `If-Match`. `roles.test.ts` has its row.
- **AC2** "US-H4.6/AC2": the route and the tool leave the same trash item.
- **AC3** "US-H4.6/AC3": editors and owners see path, deleted by and purge date, viewers and outsiders nothing; a taken path answers 409, and another path works.
- **AC4** "US-H4.6/AC4": gone from lists, search (also after a reindex) and runs; kept at 29 days, purged at 31 with rows, secrets and files.
- **AC5** "US-H4.6/AC5" in `WorkspaceTrash.test.tsx`: both kinds listed with Restore, and restored.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/mcp-delete.test.ts` — US-H4.6/AC1, US-H4.6/AC2, US-H4.6/AC3, US-H4.6/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H4.6/AC1
- `pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts test/storage.test.ts` — US-H4.6/AC2, US-H4.6/AC4
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceTrash.test.tsx` — US-H4.6/AC5

## Left out and follow-ups

- No screen of the web UI has a delete button for a notebook or guide yet, so AC2 is tested on the route.
- An OpenAPI re-sync (API-OPENAPI-APPLY) still deletes the notebooks picked for removal for good. US-H4.7 gives that to AI tools: decide there whether they go to the trash.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 12:13: a batch of 3 built stories (US-H4.4, US-H4.5, US-H4.6), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-delete.test.ts` pass · exit 0 · 4.4s; [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 6.2s
- **AC2** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-delete.test.ts` pass · exit 0 · 4.4s; [V7](#v7) `pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts test/storage.test.ts` pass · exit 0 · 4.3s
- **AC3** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-delete.test.ts` pass · exit 0 · 4.4s
- **AC4** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-delete.test.ts` pass · exit 0 · 4.4s; [V7](#v7) `pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts test/storage.test.ts` pass · exit 0 · 4.3s
- **AC5** ticked by Verify — [V8](#v8) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceTrash.test.tsx` pass · exit 0 · 1.7s

### V5

`pnpm --filter @beepost-hub/server exec vitest run test/mcp-delete.test.ts` — pass · exit 0 · 4.4s · proves US-H4.6/AC1, US-H4.6/AC2, US-H4.6/AC3, US-H4.6/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/mcp-delete.test.ts (12 tests) 2724ms
   ✓ US-H4.6/AC1 the delete tools > editors and owners have them, viewers don't  324ms

 Test Files  1 passed (1)
      Tests  12 passed (12)
   Start at  12:13:29
   Duration  3.88s (transform 246ms, setup 0ms, collect 982ms, tests 2.72s, environment 0ms, prepare 36ms)
```

### V6

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 6.2s · proves US-H4.6/AC1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (439 tests) 4701ms

 Test Files  1 passed (1)
      Tests  439 passed (439)
   Start at  12:13:34
   Duration  5.77s (transform 241ms, setup 0ms, collect 898ms, tests 4.70s, environment 0ms, prepare 34ms)
```

### V7

`pnpm --filter @beepost-hub/server exec vitest run test/trash.test.ts test/storage.test.ts` — pass · exit 0 · 4.3s · proves US-H4.6/AC2, US-H4.6/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/trash.test.ts (7 tests) 1038ms
 ✓ test/storage.test.ts (11 tests) 659ms

 Test Files  2 passed (2)
      Tests  18 passed (18)
   Start at  12:13:40
   Duration  3.86s (transform 268ms, setup 0ms, collect 1.81s, tests 1.70s, environment 0ms, prepare 66ms)
```

### V8

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceTrash.test.tsx` — pass · exit 0 · 1.7s · proves US-H4.6/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/WorkspaceTrash.test.tsx (5 tests) 170ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
   Start at  12:13:44
   Duration  1.13s (transform 69ms, setup 200ms, collect 159ms, tests 170ms, environment 368ms, prepare 47ms)
```
