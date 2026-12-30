# Report — US-H1.3 Local users, roles and API tokens

## What changed

- `apps/server/src/auth/`:
  - `secrets.ts`: argon2id (`@node-rs/argon2`, 19 MiB, 2 passes) for passwords and token secrets; random 256-bit session ids and CSRF tokens.
  - `service.ts`: `AuthService`. It covers the first org admin or the one-time setup token, users, server-side sessions (the stored id is the sha256 of the cookie's), and the login limiter (10 failures in 15 min per account give 429; kept in memory). It also covers CSRF, workspace roles and members (at least one owner), and API tokens (`bph_<id>_<secret>`, one workspace, capped by the user's current role).
  - `roles.ts`: `ACCESS`, the one route → minimum-access table, keyed by each route's `API-…` ID.
  - `hook.ts`: the one `preHandler` that reads that table, plus an `onRoute` guard that refuses a route with no rule.
  - `routes.ts`: `API-AUTH-SETUP`, `API-AUTH-LOGIN`, `API-AUTH-LOGOUT`, `API-AUTH-ME`, `API-TOKEN-CREATE`, `API-TOKEN-LIST`, `API-TOKEN-DELETE`.
- `apps/server/src/routes/users.ts`: `API-USER-LIST`, `API-USER-CREATE`, `API-USER-UPDATE` (disable, reset, rename, admin flag).
- `apps/server/src/routes/members.ts`: `API-MEMBER-LIST`, `API-MEMBER-SET`, `API-MEMBER-REMOVE`.
- `apps/server/test/`: `auth.test.ts`, `roles.test.ts`, `tokens.test.ts`.

## Outside touches

- `apps/server/src/db/schema.ts`: the tables `users`, `sessions`, `members` and `api_tokens` (approved before the change). They are additive (`CREATE TABLE IF NOT EXISTS`), with the same SQL on SQLite and Postgres; the existing tables are unchanged.
- `apps/server/src/app.ts`: builds the `AuthService`, creates the first admin or logs the setup URL (AC1), installs the access check before any route, and registers the new routes. `logger` also accepts Fastify logger options, so a test can read the log.
- `apps/server/src/config.ts`, `apps/server/src/main.ts`: `HUB_ADMIN_EMAIL`, `HUB_ADMIN_PASSWORD` (AC1) and `HUB_PUBLIC_URL` (the base of the setup link).
- `apps/server/src/routes/workspaces.ts`: a workspace's creator becomes its owner (decision of 2026-12-01: any user creates a workspace; the org admin acts as owner everywhere). `API-WORKSPACE-LIST` shows only the caller's workspaces (AC5: "non-member gets 404").
- `apps/server/package.json`, `pnpm-lock.yaml`: `@node-rs/argon2` (prebuilt binaries, no build step in Docker).
- `apps/server/test/hub.ts`: `startHub()` creates the admin and signs `app.inject` with the admin's session, so the US-H1.2 tests keep their calls. It also empties the new tables on Postgres and adds the helpers `login`, `withSession`, `bearer`, `addUser`, `setRole`.

## Notes

- AC5 "viewer can … run": no run route exists yet (US-H1.5). Its route must have an `apiId` in `ACCESS` (`viewer`), or the hub refuses to start.
- AC5 "owner can manage … the workspace": the only workspace route today is creation, which any signed-in user may do (see decision above). No rename or delete route exists yet.
- AC5 "editor can … delete … collections": US-H1.2 added no collection delete route. When one is added, it must go into `ACCESS` as `editor` (the `onRoute` guard enforces this).
- The setup link points to `/setup`; that page is SCR-AUTH-LOGIN's job in US-H1.6. The API it calls, `API-AUTH-SETUP`, is in place.

## Verification

| AC | Evidence |
|---|---|
| AC1 | `auth.test.ts` › "reads HUB_ADMIN_EMAIL and HUB_ADMIN_PASSWORD" (`configFromEnv`). › "creates the first org admin from them on an empty database…": the admin logs in, `API-AUTH-ME` says `admin: true`, there is one `users` row with a `$argon2id$` hash, and no setup URL is logged. › "logs a one-time setup URL when they are not set…": the log has `https://hub.example/setup?token=…`; a wrong token gets 403, the logged token gets 201 (`API-AUTH-SETUP`), and the same token used again gets 403. › "does nothing on a database that already has users": after a restart with other env values, no setup URL and still one admin. |
| AC2 | `auth.test.ts` › "sets an HttpOnly session cookie…": 200, `Set-Cookie: hub_session=<43 chars>; …; HttpOnly; SameSite=Lax`; the `sessions` table holds only the sha256 of the id; no cookie gets 401; after logout the session gets 401. › "answers 401 to a wrong password and 429 after 10 failures…": 10× 401, then 429 even with the right password (and with the email in other case and spacing), no cookie; another account still logs in; 15 min later (fake clock) 200. |
| AC3 | `auth.test.ts` › "an org admin creates, lists, resets and disables users…": `API-USER-CREATE` 201 (email lower-cased, no hash in the answer), 409 duplicate, 400 bad email or short password. `API-USER-UPDATE` password reset: the old session gets 401 and the old password 401. Disable: the session, the Bearer token and login all get 401 at once; after enabling again, the old token stays revoked. › "only an org admin's session manages users": 401 anonymous, 403 for a member, an owner's token and the admin's own token. › "keeps one active org admin": disabling or demoting the last admin gets 409. |
| AC4 | `roles.test.ts` › "an owner sets members' roles; removing or demoting the last owner answers 409": `API-MEMBER-SET` 200; demoting or removing the only owner 409 (`API-MEMBER-REMOVE` too); bad role 400; unknown user 404; an editor setting roles 403; with two owners one can step down (200, 204); the last one can't (409). |
| AC5 | `roles.test.ts`: one table per kind of route. 10 workspace routes (collections, notebooks, members) × viewer, editor and owner, each by session and by API token, plus a non-member (session, and a token of another workspace): 90 cases, each checking the status and `X-Api-Id`, plus 401 without credentials. 12 routes outside a workspace × anonymous, member, org admin and token. › "the tables of this file cover ACCESS…": the tested IDs equal `ACCESS`'s keys, and each workspace route's minimum role is the one AC5 gives. › "refuses to register a route that has no access rule". › "API-WORKSPACE-LIST shows a caller only their workspaces". Scope: "run" (US-H1.5), collection delete and workspace rename/delete have no route yet (see Notes). |
| AC6 | `tokens.test.ts` › "is scoped to one workspace…": 201 at or below the user's role (`API-TOKEN-CREATE`); 403 above it; 404 for a workspace the user isn't a member of; 400 for a bad role or no workspace. › "is shown once and stored as an argon2id hash": `bph_<16 hex>_<43>`; `API-TOKEN-LIST` and the `api_tokens` row don't contain the secret; `secret_hash` starts with `$argon2id$`. › "works as Authorization: Bearer…": the viewer token reads 200 and gets 403 on save; the editor token saves and imports without a CSRF token; another workspace gets 404; a changed secret, `Bearer nonsense` or `Basic` get 401; a token can't create tokens (403). › "follows the user's role and membership…": a demoted user's token gets 403, a removed member's token 404, a revoked token (`API-TOKEN-DELETE` 204) 401. |
| AC7 | `auth.test.ts` › "refuses cookie-authenticated writes without the session's CSRF token…": a cookie with no token, a wrong token or another session's token gets 403 (POST and DELETE); the right token gets 201; a GET with the cookie only gets 200; a Bearer write with no CSRF token gets 201; refused writes created nothing. |

### Commands and results

Each required test file, run on its own from the repo root (SQLite):

| Required test | ACs | Command | Result |
|---|---|---|---|
| `apps/server/test/auth.test.ts` | AC1, AC2, AC3, AC7 | `pnpm --filter @beepost-hub/server exec vitest run test/auth.test.ts` | `Test Files 1 passed (1)` · `Tests 10 passed (10)` |
| `apps/server/test/roles.test.ts` | AC4, AC5 | `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` | `Test Files 1 passed (1)` · `Tests 106 passed (106)` |
| `apps/server/test/tokens.test.ts` | AC6 | `pnpm --filter @beepost-hub/server exec vitest run test/tokens.test.ts` | `Test Files 1 passed (1)` · `Tests 4 passed (4)` |

The whole run, with the US-H1.2 files:

- `pnpm install`: adds `@node-rs/argon2` 2.2.2; exits 0.
- `pnpm --filter @beepost-hub/server typecheck`: `tsc --noEmit` exits 0, with no errors.
- `cd apps/server && npx vitest run test/auth.test.ts test/roles.test.ts test/tokens.test.ts test/storage.test.ts test/import-export.test.ts test/save-conflict.test.ts` on SQLite:

  ```
  ✓ test/import-export.test.ts (38 tests)
  ✓ test/roles.test.ts (106 tests)
  ✓ test/auth.test.ts (10 tests)
  ✓ test/storage.test.ts (11 tests)
  ✓ test/tokens.test.ts (4 tests)
  ✓ test/save-conflict.test.ts (5 tests)
  Test Files  6 passed (6)
       Tests  174 passed (174)
  ```

  174 passed, 0 failed. The US-H1.2 files (54 tests) still pass now that every route needs a session or a token.
- Postgres (`HUB_DATABASE_URL`): not run locally, because this machine has no Postgres. The CI matrix from US-H1.2 runs the same files on Postgres; the new tables use the same SQL on both.
