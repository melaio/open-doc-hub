# Report — US-H3.5 Env and secrets screen per workspace

The story's code was already in the repository when this report was written, on 2026-12-29. It was read against the acceptance criteria and checked with the commands below; no code was changed.

## What is built

- `apps/server/src/routes/secrets.ts`: API-ENV-LIST (`GET /api/workspaces/:ws/env`) and API-SECRET-DELETE (`DELETE /api/workspaces/:ws/collections/:col/secrets/*?name=&profile=`).
- `apps/server/src/storage/store.ts`: `envList` reads every env notebook in the workspace's live collections and returns its profiles, its variables (name, secret or plain, set or not) and its stale secrets, never a value. It skips an env file it can't read. `deleteSecret` removes one stored value and answers 404 when none is stored; it does not touch the file.
- `apps/server/src/secrets/service.ts` and `apps/server/src/secrets/env.ts`: `remove`, `envVariables` and `envProfiles`, which the two endpoints use.
- `apps/server/src/auth/roles.ts`: API-ENV-LIST for viewers and up, API-SECRET-DELETE for editors and up.
- `apps/web/src/api.ts`: `listEnvs` and `deleteSecret`, with their API-* comments.
- `apps/web/src/screens/WorkspaceEnv.tsx`: SCR-WORKSPACE-ENV. It shows one card per env notebook, with its collection, and one table per profile. Unset secrets are marked. Editors get Set, Reveal and Delete on secrets, and Delete on stale ones; viewers see names and status only.

The same screen also holds the workspace variables of US-H3.6 and the History tab of US-H3.8.

## Quick gate

Run on 2026-12-29 in the main checkout, with its other uncommitted changes in place.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web build`: exit 0, with a warning about chunks over 500 kB
- Lint: the project has no lint script.

The story's screen test was also run once, apart from the gate:

- `WorkspaceEnv.test.tsx`: 5 passed (3 for this story, 1 for US-H3.6, 1 for US-H3.8)

The server tests under Verify are integration tests, so they were not run for this report.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/env-list.test.ts` — US-H3.5/AC1, US-H3.5/AC2, US-H3.5/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H3.5/AC2
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` — US-H3.5/AC3, US-H3.5/AC4

## Not covered

- AC1 and AC3: the tests use one collection with one env notebook, so a list across several collections was checked only by reading `envList` and the screen.
- AC3: the screen test uses a mocked hub; the real endpoints are checked only by the server tests.
- Deleting a secret asks for a plain confirm, not for typing its name. The Safety requirement in `spec.md` asks for a typed name on "delete, offboard, transfer" and does not say whether one secret's value counts.

## Verify results

verify: pass · commit 2782c748 · diff 6eac7f29 · round 0 · by spec-manager · 2026-12-29 22:43

Run by Melaio, not by a model, on 2026-12-29 22:43: a batch of 8 built stories (US-H3.1, US-H3.2, US-H3.3, US-H3.4, US-H3.5, US-H3.6, US-H3.7, US-H3.8), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC2** ticked by Verify — [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.9s; [V10](#v10) `pnpm --filter @beepost-hub/server exec vitest run test/env-list.test.ts` pass · exit 0 · 6.5s
- **AC1** ticked by Verify — [V10](#v10) `pnpm --filter @beepost-hub/server exec vitest run test/env-list.test.ts` pass · exit 0 · 6.5s
- **AC4** ticked by Verify — [V10](#v10) `pnpm --filter @beepost-hub/server exec vitest run test/env-list.test.ts` pass · exit 0 · 6.5s; [V11](#v11) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` pass · exit 0 · 3.7s
- **AC3** ticked by Verify — [V11](#v11) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` pass · exit 0 · 3.7s

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.9s · proves US-H3.5/AC2 · also named by US-H3.1, US-H3.2, US-H3.3, US-H3.6, US-H3.8

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 10203ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:43:23
   Duration  12.27s (transform 592ms, setup 0ms, collect 1.81s, tests 10.20s, environment 0ms, prepare 57ms)
```

### V10

`pnpm --filter @beepost-hub/server exec vitest run test/env-list.test.ts` — pass · exit 0 · 6.5s · proves US-H3.5/AC1, US-H3.5/AC2, US-H3.5/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/env-list.test.ts (3 tests) 1062ms
   ✓ US-H3.5 env list > AC1: a member gets every env notebook with its profiles and which variables are set, never a value  317ms
   ✓ US-H3.5 env list > AC2: an editor deletes a stored value; the file keeps the variable and the list shows it not set; a viewer gets 403  303ms
   ✓ US-H3.5 env list > AC4: a stored secret the file no longer names is listed as stale and can be deleted  440ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  22:44:06
   Duration  5.45s (transform 1.17s, setup 0ms, collect 4.00s, tests 1.06s, environment 0ms, prepare 101ms)
```

### V11

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceEnv.test.tsx` — pass · exit 0 · 3.7s · proves US-H3.5/AC3, US-H3.5/AC4 · also named by US-H3.6, US-H3.8

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/WorkspaceEnv.test.tsx (5 tests) 618ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
   Start at  22:44:13
   Duration  2.75s (transform 190ms, setup 260ms, collect 321ms, tests 618ms, environment 698ms, prepare 157ms)
```
