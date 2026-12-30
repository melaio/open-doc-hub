# Report — US-H5.2 Audiences on categories and pages

## What changed

- `apps/server/src/db/schema.ts`: table `doc_audiences` (workspace FK with cascade, `kind` guide or apiref, `path`, `audience`, `group_ids` JSON, `op_key`, `updated_by`, `updated_at`; primary key workspace + kind + path), in the SQLite and Postgres schemas and in `DDL`.
- `apps/server/src/storage/audience.ts`: `AudienceStore`.
  - Keys:
    - guide page: `path`; guide folder: `path/`;
    - API: the collection's id; tag folder: `<id>/tags/<folder>`; endpoint: `<id>/ops/<METHOD /path>`, with its operation key.
  - `get` and `set`: `set` runs DELETE and INSERT in one transaction.
  - `moveChanges` and `movedGuide`, for API-GUIDE-MOVE.
  - `resynced`: runs after an OpenAPI apply.
  - `guideMarks` and `refMarks`: the tree marks.
- `apps/server/src/routes/audience.ts`:
  - API-AUDIENCE-GET (viewer): returns the view plus `publicDocs` and `canSet`.
  - API-AUDIENCE-SET (editor route, then `HUB_PUBLISH_ROLE`).
- `apps/server/src/auth/publish.ts` and `roles.ts` (`publishRoleOf`): `HUB_PUBLISH_ROLE`, owner by default or editor; any other value stops the start-up. `HUB_PUBLIC_DOCS` is off by default. Both are read in `config.ts`, passed by `main.ts` and documented in `.env.example` and `README.md`.
- `apps/server/src/storage/guides.ts` and `routes/guides.ts`:
  - API-GUIDE-MOVE (`POST /api/workspaces/:ws/guides/move`, editor) renames a page or folder under a lock. The audiences move first and revert if the rename fails; the `.editors.json` keys and the search index follow.
  - A move that would change the effective audience needs the publish role (403 otherwise).
  - API-GUIDE-TREE also returns `audiences` (the marks).
- `apps/server/src/storage/openapi.ts`: `OpenApiSync.apply()` calls `AudienceStore.resynced()`. `apiref.ts` exports `endpointId`. `routes/apiref.ts`: API-APIREF-GET also returns `audiences: { api, tags, ops }`.
- `apps/server/src/auth/groups.ts`: deleting a group removes it from every audience. An audience that named only that group becomes `members` (US-H5.1/AC3).
- `apps/server/src/app.ts`: builds `Publish` and `AudienceStore`, then passes them to the guide, OpenAPI, audience and API Reference routes.
- Web:
  - `portal/AudienceDialog.tsx` (SCR-AUDIENCE-DIALOG) offers Inherit, Members, Members and these groups (with a group picker) and Public.
    - Public is disabled, with the reason, while `HUB_PUBLIC_DOCS` is off.
    - The dialog shows where the inherited audience comes from, and is read-only below the publish role.
  - `portal/MoreMenu.tsx` is the ⋯ menu.
  - `SideTree.tsx` and `GuideDetail.tsx`: marks plus ⋯ menus (Who can read…, Move…) on folders and pages.
  - `apiref/ApiSide.tsx` and `ApiRefPage.tsx`: marks plus ⋯ Who can read… on the API, its tag folders and endpoints.
  - `portal/api.ts` and `apiref/api.ts`: the client functions and types. `portal.css`: styles for the menu, the marks and the dialog.

## Verification

| AC | Evidence |
|---|---|
| AC1 | `audience.test.ts` › "AC1: an owner sets …": public, groups, members and inherit on a folder, a page, an API, a tag folder and an endpoint (200, `API-AUDIENCE-SET`). 400 for empty, unknown or bad groups, an unknown audience and two targets; 404 for each kind of missing target. › "AC1: below HUB_PUBLISH_ROLE …": editor 403 by default, 200 with `publishRole: editor`; public with `HUB_PUBLIC_DOCS` off 409 naming the variable; `canSet` false for the editor; an invalid role throws. `roles.test.ts`: rows for API-AUDIENCE-GET (viewer), API-AUDIENCE-SET (owner by default) and API-GUIDE-MOVE (editor). |
| AC2 | `audience.test.ts` › "AC2, AC3 …": the full view `{ target, own, effective, from, publicDocs, canSet }`, with `X-Api-Id: API-AUDIENCE-GET`. |
| AC3 | Same test. Guides, three levels: a public folder `start`, the inheriting `start/more`, a members page `start/more/secret` beside an inheriting `start/more/page`. API: a groups tag folder under a public API, with the endpoints inheriting from either; an endpoint's own members setting wins. No setting anywhere → members, `from: null`. |
| AC4 | `audience.test.ts` › "AC4: settings follow a page or folder moved …": page and folder moves keep their own and nested settings; old paths 404; bad moves 400, 404 and 409; an editor's move that keeps who reads it 200, one that would change it 403. › "AC4: an OpenAPI re-sync …": `listInvoices` moved to `/bills` keeps its setting by operationId; `GET /status` keeps it by method and path; the removed `POST /refunds` loses its setting. |
| AC5 | `AudienceDialog.test.tsx` (4 tests): the inherited-from line, Public disabled with the reason, a groups save (PUT body); read-only below the publish role; the guide tree's marks and the folder ⋯ opening Who can read…; the API sidebar's marks and its ⋯ menus on the endpoint, tag folder and API passing `{api, endpoint}`, `{api, tag}`, `{api}`. `audience.test.ts` › "AC5: API-APIREF-GET marks …": tag and endpoint marks, then everything public once the API is public, the endpoint's own groups setting kept. |

### Commands and results

- `pnpm --filter ./apps/server exec vitest run`: 26 files, **590 passed, 0 failed** (`audience.test.ts` 7).
- `pnpm --filter ./apps/web exec vitest run src/portal`: 4 files, **35 passed, 0 failed**.
- `pnpm -r exec tsc --noEmit`: no errors.

## Quick gate

Run on 2026-12-29 in the main checkout, on the working tree as it was, with the uncommitted work of other stories in it.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0, with Vite's warning about chunks over 500 kB
- Lint: the project has no lint script and no linter config.

The story's test files were also run once: `audience.test.ts` 7 passed, `roles.test.ts` 825 passed, `AudienceDialog.test.tsx` 6 passed; 0 failed.

Not run this time: the full server and web suites, e2e, and Postgres.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` — US-H5.2/AC1, US-H5.2/AC2, US-H5.2/AC3, US-H5.2/AC4, US-H5.2/AC5
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H5.2/AC1
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx` — US-H5.2/AC5

## Left out and follow-ups

- Setting an audience doesn't yet change who can read: the read-side checks are US-H5.3 (groups) and US-H5.4 and US-H5.5 (public). Until then every page stays members-only, so nothing is exposed.
- Lookups use one query per call; no per-request cache yet (implementation note in the story).
- Move… asks for the new path with `window.prompt`; a proper dialog can come with the portal's editing work.
- An endpoint listed under several tags gets the mark of the folder it sits in (`page.folder`), the same folder its audience inherits from.
- The suite was run on SQLite only; the Postgres run (`HUB_DATABASE_URL`) was not part of this check.

## Verify results

verify: pass · commit 2782c748 · diff 6011c038 · round 0 · by spec-manager · 2026-12-29 22:44

Run by Melaio, not by a model, on 2026-12-29 22:44: a batch of 6 built stories (US-H5.1, US-H5.2, US-H5.3, US-H5.4, US-H5.5, US-H5.6), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 6.3s; [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.4s
- **AC2** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 6.3s
- **AC3** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 6.3s
- **AC4** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 6.3s
- **AC5** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 6.3s; [V7](#v7) `pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx` pass · exit 0 · 2.2s

### V5

`pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` — pass · exit 0 · 6.3s · proves US-H5.2/AC1, US-H5.2/AC2, US-H5.2/AC3, US-H5.2/AC4, US-H5.2/AC5 · also named by US-H5.5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/audience.test.ts (7 tests) 3758ms
   ✓ US-H5.2 audiences > AC1: an owner sets members, groups or public on each kind of target and inherit clears it; bad input 400, missing 404  629ms
   ✓ US-H5.2 audiences > AC1: below HUB_PUBLISH_ROLE 403 (owner by default, editor when set); public while HUB_PUBLIC_DOCS is off 409  637ms
   ✓ US-H5.2 audiences > AC2, AC3: the effective audience is the nearest ancestor's, else members, with the target it comes from  482ms
   ✓ US-H5.2 audiences > AC4: settings follow a page or folder moved with API-GUIDE-MOVE; a move that changes who reads it needs the publish role  941ms
   ✓ US-H5.2 audiences > AC4: an OpenAPI re-sync keeps an endpoint's setting by operationId, else by method and path, and drops removed ones  542ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:45:08
   Duration  5.69s (transform 552ms, setup 0ms, collect 1.67s, tests 3.76s, environment 0ms, prepare 61ms)
```

### V6

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.4s · proves US-H5.2/AC1 · also named by US-H5.4, US-H5.5, US-H5.6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 9922ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:45:14
   Duration  11.81s (transform 520ms, setup 0ms, collect 1.65s, tests 9.92s, environment 0ms, prepare 49ms)
```

### V7

`pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx` — pass · exit 0 · 2.2s · proves US-H5.2/AC5 · also named by US-H5.5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/AudienceDialog.test.tsx (6 tests) 404ms

 Test Files  1 passed (1)
      Tests  6 passed (6)
   Start at  22:45:27
   Duration  1.62s (transform 109ms, setup 275ms, collect 215ms, tests 404ms, environment 426ms, prepare 58ms)
```
