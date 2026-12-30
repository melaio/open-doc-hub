# Report — US-H3.6 Workspace-shared env

The story's code was already in the repository when this report was written, on 2026-12-29. It was read against the acceptance criteria and checked with the commands below; no code was changed.

## What is built

- `apps/server/src/db/schema.ts`: the `workspace_env` table for SQLite and Postgres (workspace id, name, secret flag, plain or sealed value, key id), deleted with its workspace by cascade.
- `apps/server/src/secrets/service.ts`: `putShared`, `listShared`, `removeShared` and `sharedScope`. A secret value is sealed with the hub's key and bound to its workspace and name.
- `apps/server/src/routes/secrets.ts`: API-WSENV-LIST (`GET /api/workspaces/:ws/env/shared`), API-WSENV-SET (`PUT /api/workspaces/:ws/env/shared/:name`) and API-WSENV-DELETE (`DELETE` on the same path). The name is in the path; the body is `{ value, secret? }`. The list also returns a plain variable's value, never a secret's.
- `apps/server/src/routes/run.ts`: API-RUN-START puts the workspace variables under the chosen env and profile, which win on the same name. It does so with no env too, and passes the shared secret values to the runner to be masked.
- `apps/server/src/auth/roles.ts`: API-WSENV-LIST for viewers and up, API-WSENV-SET and API-WSENV-DELETE for editors and up.
- `apps/web/src/api.ts`: `listSharedVars`, `setSharedVar` and `deleteSharedVar`, with their API-* comments.
- `apps/web/src/screens/WorkspaceEnv.tsx`: the Workspace section of SCR-WORKSPACE-ENV, above the env notebooks, to add, set and delete shared variables. Viewers get no buttons.

The CLI (`apps/cli`) needed no change: with `--hub` the run goes through the hub, which resolves the shared variables; a local run uses local files only.

## Quick gate

Run on 2026-12-29 in the main checkout, with its other uncommitted changes in place.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web build`: exit 0, with a warning about chunks over 500 kB
- Lint: the project has no lint script.

The story's screen test, which uses a mocked hub, was also run once, apart from the gate:

- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx`: exit 0, 5 passed (1 for this story, 3 for US-H3.5, 1 for US-H3.8)

The server tests under Verify are integration tests, so they were not run for this report.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/workspace-env.test.ts` — US-H3.6/AC1, US-H3.6/AC2, US-H3.6/AC3, US-H3.6/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H3.6/AC2
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` — US-H3.6/AC5

## Not covered

- AC5: the screen test adds and deletes a shared variable; the Set button on an existing one was checked only by reading the code.
- The story's tests don't check that purging a workspace removes its shared variables; the cascade was checked only by reading the schema.

## Verify results

verify: pass · commit 2782c748 · diff 3a4220d4 · round 0 · by spec-manager · 2026-12-29 22:43

Run by Melaio, not by a model, on 2026-12-29 22:43: a batch of 8 built stories (US-H3.1, US-H3.2, US-H3.3, US-H3.4, US-H3.5, US-H3.6, US-H3.7, US-H3.8), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC2** ticked by Verify — [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.9s; [V12](#v12) `pnpm --filter @beepost-hub/server exec vitest run test/workspace-env.test.ts` pass · exit 0 · 4.3s
- **AC5** ticked by Verify — [V11](#v11) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` pass · exit 0 · 3.7s
- **AC1** ticked by Verify — [V12](#v12) `pnpm --filter @beepost-hub/server exec vitest run test/workspace-env.test.ts` pass · exit 0 · 4.3s
- **AC3** ticked by Verify — [V12](#v12) `pnpm --filter @beepost-hub/server exec vitest run test/workspace-env.test.ts` pass · exit 0 · 4.3s
- **AC4** ticked by Verify — [V12](#v12) `pnpm --filter @beepost-hub/server exec vitest run test/workspace-env.test.ts` pass · exit 0 · 4.3s

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.9s · proves US-H3.6/AC2 · also named by US-H3.1, US-H3.2, US-H3.3, US-H3.5, US-H3.8

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 10203ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:43:23
   Duration  12.27s (transform 592ms, setup 0ms, collect 1.81s, tests 10.20s, environment 0ms, prepare 57ms)
```

### V11

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` — pass · exit 0 · 3.7s · proves US-H3.6/AC5 · also named by US-H3.5, US-H3.8

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/WorkspaceEnv.test.tsx (5 tests) 618ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
   Start at  22:44:13
   Duration  2.75s (transform 190ms, setup 260ms, collect 321ms, tests 618ms, environment 698ms, prepare 157ms)
```

### V12

`pnpm --filter @beepost-hub/server exec vitest run test/workspace-env.test.ts` — pass · exit 0 · 4.3s · proves US-H3.6/AC1, US-H3.6/AC2, US-H3.6/AC3, US-H3.6/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/workspace-env.test.ts (4 tests) 508ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  22:44:17
   Duration  3.36s (transform 927ms, setup 0ms, collect 2.46s, tests 508ms, environment 0ms, prepare 69ms)
```
