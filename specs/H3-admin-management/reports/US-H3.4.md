# Report — US-H3.4 API token screen

The story's code was already in the repository when this report was written, on 2026-12-29. It was read against the acceptance criteria and checked with the commands below; no code was changed.

## What is built

- `apps/web/src/screens/AccountTokens.tsx`: SCR-ACCOUNT-TOKENS. It lists the user's tokens with name, workspace, role, creation date and last use. It creates a token for one workspace, with a role no higher than the user's there, and shows its value once with Copy and a warning. Revoke asks for a confirm first.
- `apps/web/src/api.ts`: `listTokens`, `createToken` and `deleteToken`, with the API-TOKEN-LIST, API-TOKEN-CREATE and API-TOKEN-DELETE comments.
- `apps/web/src/App.tsx`: the route `/account/tokens`.
- `apps/web/src/Layout.tsx`: the **API tokens** link in the top bar, for every signed-in user.
- `apps/server/src/auth/service.ts`: a request with a token records its last use, and API-TOKEN-LIST returns it as `lastUsedAt`. The story expected no server change; AC1 needs this one.

## Quick gate

Run on 2026-12-29 in the main checkout, with its other uncommitted changes in place.

- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/web build`: exit 0, with a warning about chunks over 500 kB
- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- Lint: the project has no lint script.

The story's screen test was also run once, apart from the gate:

- `AccountTokens.test.tsx`: 4 passed

The server tests under Verify are integration tests, so they were not run for this report.

## Verify

- `pnpm --filter @beepost-hub/web exec vitest run src/screens/AccountTokens.test.tsx` — US-H3.4/AC1, US-H3.4/AC2, US-H3.4/AC3, US-H3.4/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` — US-H3.4/AC1
- `pnpm --filter @beepost-hub/server exec vitest run test/tokens.test.ts` — US-H3.4/AC3

## Not covered

- AC1: the creation date is on the screen, but `AccountTokens.test.tsx` does not check it.
- AC3: the screen test uses a mocked hub, so the 401 after a revoke is checked only by `tokens.test.ts`.
- AC4: the app has no user menu; the link is in the top bar of `Layout.tsx`. The guide portal has its own shell, without a link to the screen. The API-TOKEN-* comments were checked by reading `api.ts`, not by a test.

## Verify results

verify: pass · commit 2782c748 · diff c6fc5a2e · round 0 · by spec-manager · 2026-12-29 22:43

Run by Melaio, not by a model, on 2026-12-29 22:43: a batch of 8 built stories (US-H3.1, US-H3.2, US-H3.3, US-H3.4, US-H3.5, US-H3.6, US-H3.7, US-H3.8), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` pass · exit 0 · 6s; [V8](#v8) `pnpm --filter @beepost-hub/web exec vitest run src/screens/AccountTokens.test.tsx` pass · exit 0 · 5.8s
- **AC2** ticked by Verify — [V8](#v8) `pnpm --filter @beepost-hub/web exec vitest run src/screens/AccountTokens.test.tsx` pass · exit 0 · 5.8s
- **AC3** ticked by Verify — [V8](#v8) `pnpm --filter @beepost-hub/web exec vitest run src/screens/AccountTokens.test.tsx` pass · exit 0 · 5.8s; [V9](#v9) `pnpm --filter @beepost-hub/server exec vitest run test/tokens.test.ts` pass · exit 0 · 6.8s
- **AC4** ticked by Verify — [V8](#v8) `pnpm --filter @beepost-hub/web exec vitest run src/screens/AccountTokens.test.tsx` pass · exit 0 · 5.8s

### V6

`pnpm --filter @beepost-hub/server exec vitest run test/user-admin.test.ts` — pass · exit 0 · 6s · proves US-H3.4/AC1 · also named by US-H3.3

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

### V8

`pnpm --filter @beepost-hub/web exec vitest run src/screens/AccountTokens.test.tsx` — pass · exit 0 · 5.8s · proves US-H3.4/AC1, US-H3.4/AC2, US-H3.4/AC3, US-H3.4/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/AccountTokens.test.tsx (4 tests) 985ms
   ✓ US-H3.4 SCR-ACCOUNT-TOKENS > AC1: lists the caller's tokens with name, workspace and last use, never a secret  432ms
   ✓ US-H3.4 SCR-ACCOUNT-TOKENS > AC2: a new token is shown once, with Copy and a warning; a reload no longer shows it  447ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  22:43:54
   Duration  4.32s (transform 221ms, setup 577ms, collect 525ms, tests 985ms, environment 1.13s, prepare 168ms)
```

### V9

`pnpm --filter @beepost-hub/server exec vitest run test/tokens.test.ts` — pass · exit 0 · 6.8s · proves US-H3.4/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/tokens.test.ts (4 tests) 1479ms
   ✓ US-H1.3/AC6 API tokens > is scoped to one workspace, with a role no higher than the user's there  410ms
   ✓ US-H1.3/AC6 API tokens > works as Authorization: Bearer in its workspace, up to its role, with no CSRF token  453ms
   ✓ US-H1.3/AC6 API tokens > follows the user's role and membership, and stops once revoked  323ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  22:44:00
   Duration  5.00s (transform 965ms, setup 0ms, collect 3.02s, tests 1.48s, environment 0ms, prepare 115ms)
```
