# Report — US-H3.3 User detail and offboarding for admins

The story's code was already in the repository when this report was written, on 2026-12-29. Its main parts were read against the acceptance criteria and checked with the commands below; no code was changed.

## What is built

- `apps/server/src/routes/users.ts`: API-USER-WORKSPACES, API-USER-OFFBOARD, and `email` in API-USER-UPDATE.
- `apps/server/src/auth/service.ts`: `userAccess` returns the workspaces with the role and the token count. `updateUser` checks a new email and deletes the user's sessions when it changes. `offboard` disables the user and deletes their sessions, API tokens and memberships in one database batch; it answers 409 for the only owner of a workspace, with `workspaces`, and for the last active admin.
- `apps/server/src/auth/roles.ts`: the endpoints are for org admins only.
- `apps/web/src/api.ts`: the client functions of the endpoints.
- `apps/web/src/screens/AdminUserDetail.tsx`: SCR-ADMIN-USER-DETAIL, with the workspaces and roles, the email form, the Org admin toggle, Reset password, Disable/Enable, and Offboard, which waits for the user's email.
- `apps/web/src/screens/AdminUsers.tsx`: SCR-ADMIN-USERS links each row to the detail.

`offboard` also deletes the user's group memberships (US-H5.1) and forge accounts (US-H11.7); those parts belong to their own stories.

## Quick gate

Run on 2026-12-29 in the main checkout, with its other uncommitted changes in place.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0, with warnings about chunks over 500 kB and a dynamic import of `save.ts`
- Lint: the project has no lint script.

The story's tests were also run once, apart from the gate:

- `user-admin.test.ts`: 7 passed (5 are this story's, the others are US-H3.4's and US-H11.7's)
- `roles.test.ts`: 825 passed
- `AdminUserDetail.test.tsx`: 4 passed

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` — US-H3.3/AC1, US-H3.3/AC2, US-H3.3/AC3, US-H3.3/AC4, US-H3.3/AC5
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H3.3/AC1
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/AdminUserDetail.test.tsx` — US-H3.3/AC6

## Not covered

- AC3: no test makes the database fail during an offboarding, so the rollback of the batch is not proven by a test.
- AC6: Reset password and Disable/Enable are on SCR-ADMIN-USER-DETAIL, but `AdminUserDetail.test.tsx` does not click them.

## Verify results

verify: pass · commit 2782c748 · diff 71b2ede0 · round 0 · by spec-manager · 2026-12-29 22:43

Run by Melaio, not by a model, on 2026-12-29 22:43: a batch of 8 built stories (US-H3.1, US-H3.2, US-H3.3, US-H3.4, US-H3.5, US-H3.6, US-H3.7, US-H3.8), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.9s; [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` pass · exit 0 · 6s
- **AC2** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` pass · exit 0 · 6s
- **AC3** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` pass · exit 0 · 6s
- **AC4** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` pass · exit 0 · 6s
- **AC5** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` pass · exit 0 · 6s
- **AC6** ticked by Verify — [V7](#v7) `pnpm --filter @beepost-hub/web exec vitest run src/screens/AdminUserDetail.test.tsx` pass · exit 0 · 3.1s

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.9s · proves US-H3.3/AC1 · also named by US-H3.1, US-H3.2, US-H3.5, US-H3.6, US-H3.8

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 10203ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:43:23
   Duration  12.27s (transform 592ms, setup 0ms, collect 1.81s, tests 10.20s, environment 0ms, prepare 57ms)
```

### V6

`pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` — pass · exit 0 · 6s · proves US-H3.3/AC1, US-H3.3/AC2, US-H3.3/AC3, US-H3.3/AC4, US-H3.3/AC5 · also named by US-H3.4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/user-admin.test.ts (7 tests) 1883ms
   ✓ US-H3.3 user admin > AC1: an admin sees the user's workspaces with their roles and their token count; others get 403  308ms
   ✓ US-H11.7/AC5 offboarding and the forge accounts > deletes the user's forge tokens, which don't come back when the user is enabled again  462ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:43:45
   Duration  4.93s (transform 891ms, setup 0ms, collect 2.69s, tests 1.88s, environment 0ms, prepare 87ms)
```

### V7

`pnpm --filter @beepost-hub/web exec vitest run src/screens/AdminUserDetail.test.tsx` — pass · exit 0 · 3.1s · proves US-H3.3/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/AdminUserDetail.test.tsx (4 tests) 494ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  22:43:51
   Duration  2.20s (transform 213ms, setup 257ms, collect 411ms, tests 494ms, environment 519ms, prepare 76ms)
```
