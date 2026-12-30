# Report — US-H5.1 Org-wide user groups

## What changed

- `apps/server/src/db/schema.ts`: tables `user_groups` (`name_key`, the lower-case name, is UNIQUE so names are unique without regard to case) and `user_group_members` (primary key group + user, index on `user_id`), in the SQLite and Postgres schemas and in `DDL`.
- `apps/server/src/auth/groups.ts`: `GroupService` — list (member counts on request), create, get, rename, remove (group and memberships in one batch), setMember, removeMember. Names are 1–60 characters once trimmed.
- `apps/server/src/routes/groups.ts`: API-GROUP-LIST, API-GROUP-GET, API-GROUP-CREATE, API-GROUP-UPDATE, API-GROUP-DELETE, API-GROUP-MEMBER-SET (`PUT /api/groups/:id/members/:email`), API-GROUP-MEMBER-REMOVE.
- `apps/server/src/auth/roles.ts`: ACCESS rows — API-GROUP-LIST `user`, the six others `admin`.
- `apps/server/src/app.ts`: registers the routes.
- `apps/server/src/auth/service.ts`: API-USER-OFFBOARD also deletes the user's `user_group_members` rows, in the same transaction.
- `apps/web/src/api.ts`: client functions with their `API-…` comments.
- `apps/web/src/screens/AdminGroups.tsx`: SCR-ADMIN-GROUPS at `/admin/groups` (`App.tsx`), linked as "Admin · Groups" in the side bar for org admins (`Layout.tsx`).

## Verification

| AC | Evidence |
|---|---|
| AC1 | `groups.test.ts` › "AC1 …": create answers 201 `{ id, name, members: 0 }` with `X-Api-Id: API-GROUP-CREATE`; ` partners ` after `Partners` 409; `""`, `"   "`, `42` and 61 characters 400; 60 characters 201; a member's session 403. |
| AC2 | `groups.test.ts` › "AC2 …": Bob, in no workspace, is added (200, `API-GROUP-MEMBER-SET`) and adding again changes nothing; an unknown user or group 404; a non-admin 403 on both routes; remove 204 (`API-GROUP-MEMBER-REMOVE`), then 404. |
| AC3 | `groups.test.ts` › "AC3 …": rename 200 (`API-GROUP-UPDATE`), another group's name in another case 409, the group's own name in another case 200; delete 204 (`API-GROUP-DELETE`), then GET 404 and the name is free again. `audience.test.ts` › "US-H5.1/AC3 …" (with US-H5.2): under a public folder, a page whose audience named only the deleted group gets `members` (own and effective), never public; a page that named two groups keeps the other one. |
| AC4 | `groups.test.ts` › "AC4 …": after API-USER-OFFBOARD the group lists only Carol and Bob's session gets 401; after Carol is disabled her open session gets 401 on the next request (her membership stays, shown `disabled: true`). |
| AC5 | `groups.test.ts` › "AC5 …": a member's API-GROUP-LIST has only `{ id, name }`; the admin's adds `members` counts; API-GROUP-GET 403 for a member, 200 with the members for the admin, 404 for an unknown id. `roles.test.ts` rows: API-GROUP-LIST 200 for member, admin and API token; the other six 403 for a member and a token, 401 anonymous. |
| AC6 | `AdminGroups.test.tsx`: the screen has `data-screen-id="SCR-ADMIN-GROUPS"` and lists "1 member" / "0 members"; Create sends POST `/api/groups`; Rename sends PATCH; Add member sends PUT `/api/groups/g1/members/carol%40hub.test`; Remove sends DELETE for bob; Delete group stays disabled for `partners` and is enabled only for `Partners`, then sends DELETE. |

### Commands and results

- `pnpm --filter ./apps/server exec vitest run test/groups.test.ts test/roles.test.ts test/user-admin.test.ts`: 3 files passed, **371 passed, 0 failed** (`groups.test.ts` 5, `roles.test.ts` 360, `user-admin.test.ts` 6).
- `pnpm --filter ./apps/web exec vitest run src/screens/AdminGroups.test.tsx`: **3 passed, 0 failed**.
- `pnpm -r exec tsc --noEmit`: no errors.

## Quick gate

Run on 2026-12-29, all passed:

- `pnpm -r typecheck`: exit 0, no errors in any package
- `pnpm --filter ./apps/server build`: exit 0
- `pnpm --filter ./apps/web build`: exit 0, with Vite's chunk size warning
- Lint: not run, the project has no lint script and no linter config.

## Verify

- `pnpm --filter ./apps/server exec vitest run test/groups.test.ts` — US-H5.1/AC1, US-H5.1/AC2, US-H5.1/AC3, US-H5.1/AC4, US-H5.1/AC5
- `pnpm --filter ./apps/server exec vitest run test/roles.test.ts` — US-H5.1/AC1, US-H5.1/AC2, US-H5.1/AC5
- `pnpm --filter ./apps/server exec vitest run test/audience.test.ts` — US-H5.1/AC3
- `pnpm --filter ./apps/web exec vitest run src/screens/AdminGroups.test.tsx` — US-H5.1/AC6

Run on 2026-12-29, the three server files in one command: `groups.test.ts` 5 passed, `roles.test.ts` 825 passed, `audience.test.ts` 7 passed, `AdminGroups.test.tsx` 3 passed; 0 failed.

## Left out and follow-ups

- AC3's audience cleanup was built with US-H5.2: `GroupService.remove()` rewrites or resets the `doc_audiences` rows naming the group in the same batch as the deletes (report US-H5.2).
- The suite was run on SQLite only; the Postgres run (`HUB_DATABASE_URL`) was not part of this check.

## Verify results

verify: pass · commit 2782c748 · diff befd98c5 · round 0 · by spec-manager · 2026-12-29 22:44

Run by Melaio, not by a model, on 2026-12-29 22:44: a batch of 6 built stories (US-H5.1, US-H5.2, US-H5.3, US-H5.4, US-H5.5, US-H5.6), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter ./apps/server exec vitest run test/groups.test.ts` pass · exit 0 · 3.7s; [V2](#v2) `pnpm --filter ./apps/server exec vitest run test/roles.test.ts` pass · exit 0 · 18.6s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter ./apps/server exec vitest run test/groups.test.ts` pass · exit 0 · 3.7s; [V2](#v2) `pnpm --filter ./apps/server exec vitest run test/roles.test.ts` pass · exit 0 · 18.6s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter ./apps/server exec vitest run test/groups.test.ts` pass · exit 0 · 3.7s; [V3](#v3) `pnpm --filter ./apps/server exec vitest run test/audience.test.ts` pass · exit 0 · 7.2s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter ./apps/server exec vitest run test/groups.test.ts` pass · exit 0 · 3.7s
- **AC5** ticked by Verify — [V1](#v1) `pnpm --filter ./apps/server exec vitest run test/groups.test.ts` pass · exit 0 · 3.7s; [V2](#v2) `pnpm --filter ./apps/server exec vitest run test/roles.test.ts` pass · exit 0 · 18.6s
- **AC6** ticked by Verify — [V4](#v4) `pnpm --filter ./apps/web exec vitest run src/screens/AdminGroups.test.tsx` pass · exit 0 · 2.8s

### V1

`pnpm --filter ./apps/server exec vitest run test/groups.test.ts` — pass · exit 0 · 3.7s · proves US-H5.1/AC1, US-H5.1/AC2, US-H5.1/AC3, US-H5.1/AC4, US-H5.1/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/groups.test.ts (5 tests) 772ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
   Start at  22:44:35
   Duration  3.03s (transform 668ms, setup 0ms, collect 1.95s, tests 772ms, environment 0ms, prepare 79ms)
```

### V2

`pnpm --filter ./apps/server exec vitest run test/roles.test.ts` — pass · exit 0 · 18.6s · proves US-H5.1/AC1, US-H5.1/AC2, US-H5.1/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 13816ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:44:39
   Duration  17.95s (transform 1.48s, setup 0ms, collect 3.86s, tests 13.82s, environment 0ms, prepare 64ms)
```

### V3

`pnpm --filter ./apps/server exec vitest run test/audience.test.ts` — pass · exit 0 · 7.2s · proves US-H5.1/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/audience.test.ts (7 tests) 4447ms
   ✓ US-H5.2 audiences > AC1: an owner sets members, groups or public on each kind of target and inherit clears it; bad input 400, missing 404  696ms
   ✓ US-H5.2 audiences > AC1: below HUB_PUBLISH_ROLE 403 (owner by default, editor when set); public while HUB_PUBLIC_DOCS is off 409  667ms
   ✓ US-H5.2 audiences > AC2, AC3: the effective audience is the nearest ancestor's, else members, with the target it comes from  798ms
   ✓ US-H5.2 audiences > AC4: settings follow a page or folder moved with API-GUIDE-MOVE; a move that changes who reads it needs the publish role  708ms
   ✓ US-H5.2 audiences > AC4: an OpenAPI re-sync keeps an endpoint's setting by operationId, else by method and path, and drops removed ones  691ms
   ✓ US-H5.2 audiences > AC5: API-APIREF-GET marks the API, tag folders and endpoints whose effective audience is not members  385ms
   ✓ US-H5.2 audiences > US-H5.1/AC3: deleting a group drops it from every audience; one that named only it falls back to members  500ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:44:58
   Duration  6.56s (transform 574ms, setup 0ms, collect 1.84s, tests 4.45s, environment 0ms, prepare 83ms)
```

### V4

`pnpm --filter ./apps/web exec vitest run src/screens/AdminGroups.test.tsx` — pass · exit 0 · 2.8s · proves US-H5.1/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/AdminGroups.test.tsx (3 tests) 507ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  22:45:05
   Duration  2.16s (transform 170ms, setup 359ms, collect 292ms, tests 507ms, environment 566ms, prepare 102ms)
```
