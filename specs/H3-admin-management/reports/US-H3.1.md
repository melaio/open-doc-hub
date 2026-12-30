# Report — US-H3.1 Workspace settings: rename and transfer ownership

The story's code was already in the repository when this report was written, on 2026-12-29. It was read against the acceptance criteria and checked with the commands below; no code was changed.

## What is built

- `apps/server/src/routes/workspaces.ts`: API-WORKSPACE-UPDATE, API-COLLECTION-UPDATE and API-WORKSPACE-TRANSFER. A rename also moves the search entries.
- `apps/server/src/storage/store.ts`: `renameWorkspace` and `renameCollection` check the name, take the locks of the old and the new name, move the folder, then update the row.
- `apps/server/src/auth/service.ts`: `transfer` makes the member an owner and the caller an editor in one UPDATE. A target who is not a member, or is the caller, answers 400.
- `apps/server/src/auth/roles.ts`: the three endpoints are owner only.
- `apps/web/src/api.ts`: the client functions of the three endpoints.
- `apps/web/src/screens/WorkspaceSettings.tsx`: SCR-WORKSPACE-SETTINGS, with the name form, the collections with rename, and Transfer ownership, which waits for the workspace's name.
- `apps/web/src/screens/WorkspaceList.tsx`: SCR-WORKSPACE-LIST links the settings for owners only.

## Quick gate

Run on 2026-12-29 in the main checkout, with its other uncommitted changes in place.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0, with a warning about chunks over 500 kB
- Lint: the project has no lint script.

The story's tests were also run once, apart from the gate:

- `workspace-settings.test.ts`: 6 passed
- `roles.test.ts`: 825 passed
- `WorkspaceSettings.test.tsx`: 10 passed

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/workspace-settings.test.ts` — US-H3.1/AC1, US-H3.1/AC2, US-H3.1/AC3, US-H3.1/AC4, US-H3.1/AC6
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H3.1/AC1, US-H3.1/AC3, US-H3.1/AC4
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` — US-H3.1/AC5

## Not covered

- `workspace-settings.test.ts` has no case where the database fails during a rename, so moving the folder back (an implementation note, not a criterion) is not proven by it.

## Verify results

verify: pass · commit 2782c748 · diff 044ec2cd · round 0 · by spec-manager · 2026-12-29 22:43

Run by Melaio, not by a model, on 2026-12-29 22:43: a batch of 8 built stories (US-H3.1, US-H3.2, US-H3.3, US-H3.4, US-H3.5, US-H3.6, US-H3.7, US-H3.8), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/workspace-settings.test.ts` pass · exit 0 · 5.2s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.9s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/workspace-settings.test.ts` pass · exit 0 · 5.2s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/workspace-settings.test.ts` pass · exit 0 · 5.2s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.9s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/workspace-settings.test.ts` pass · exit 0 · 5.2s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.9s
- **AC6** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/workspace-settings.test.ts` pass · exit 0 · 5.2s
- **AC5** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` pass · exit 0 · 2.6s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/workspace-settings.test.ts` — pass · exit 0 · 5.2s · proves US-H3.1/AC1, US-H3.1/AC2, US-H3.1/AC3, US-H3.1/AC4, US-H3.1/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/workspace-settings.test.ts (6 tests) 1947ms
   ✓ US-H3.1 workspace settings > AC1: an owner renames the workspace: its folder, row and search entries move together  435ms
   ✓ US-H3.1 workspace settings > AC1: an editor or a viewer gets 403, a non-member 404  332ms
   ✓ US-H3.1 workspace settings > AC6: after a rename the old URL answers 404 and the new one opens the same content  392ms

 Test Files  1 passed (1)
      Tests  6 passed (6)
   Start at  22:43:18
   Duration  4.45s (transform 670ms, setup 0ms, collect 2.13s, tests 1.95s, environment 0ms, prepare 71ms)
```

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.9s · proves US-H3.1/AC1, US-H3.1/AC3, US-H3.1/AC4 · also named by US-H3.2, US-H3.3, US-H3.5, US-H3.6, US-H3.8

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 10203ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:43:23
   Duration  12.27s (transform 592ms, setup 0ms, collect 1.81s, tests 10.20s, environment 0ms, prepare 57ms)
```

### V3

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` — pass · exit 0 · 2.6s · proves US-H3.1/AC5 · also named by US-H3.2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/WorkspaceSettings.test.tsx (10 tests) 569ms

 Test Files  1 passed (1)
      Tests  10 passed (10)
   Start at  22:43:36
   Duration  2.03s (transform 111ms, setup 230ms, collect 214ms, tests 569ms, environment 529ms, prepare 106ms)
```
