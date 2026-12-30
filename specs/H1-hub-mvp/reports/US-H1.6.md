# US-H1.6 — report

Status: review. Every AC is ticked; all the tests below pass.

## What changed

- `apps/web` (new): React 19 + Vite 7 app. API client (`src/api.ts`, one `API-…` comment per call), session, `Screen` (dev-only badge and `data-screen-id`), and the screens SCR-AUTH-LOGIN, SCR-WORKSPACE-LIST, SCR-COLLECTION-DETAIL, SCR-NOTEBOOK-DETAIL, SCR-RUN-RESULT, SCR-WORKSPACE-MEMBERS and SCR-ADMIN-USERS. Forms are in `src/forms/`; import by picker and drag and drop is in `src/useImporter.tsx`. `scripts/check-prod.mjs` checks the production bundle; Playwright tests live in `e2e/`.
- Edits load the file's exact text (API-NOTEBOOK-EXPORT) and go through `editBeepostData` from `packages/format`, so only the beepost cell's bytes change.
- Server: API-NOTEBOOK-LIST, `role` in API-WORKSPACE-LIST, API-WEB-STATIC (see Outside touches).

## Acceptance criteria

| AC | Evidence |
|---|---|
| AC1 | `apps/web/e2e/hub.spec.ts` "AC1: SCR-AUTH-LOGIN refuses a wrong password and signs the admin in" and "AC1: SCR-WORKSPACE-LIST shows a member only their workspaces, with their role" (the viewer sees `payments` with the `viewer` pill, not `other`). Server: `test/web-ui-api.test.ts` "AC1: API-WORKSPACE-LIST gives the caller's role in each workspace". All pass. |
| AC2 | e2e "AC7 + AC2: import by file picker and drag and drop; kind, name, last editor; filter by name" (4 rows; `Create cart` shows `request` and last editor `Eddie Editor`; the filter `cart` leaves 2 rows, `check` leaves 1). Server: "AC2: API-NOTEBOOK-LIST gives each notebook's kind, name and last editor; a save changes the last editor". All pass. |
| AC3 | `apps/web/src/screens/NotebookDetail.test.tsx`: "request: Markdown rendered with raw HTML and scripts stripped; method, URL, headers, body and scripts" (no `<script>`, no `<b>`, no `javascript:` in the rendered Markdown), "flow: its steps in run order", "env: variables and profiles; a secret shows set or not set". All pass. |
| AC4 | Same file: "the save sends If-Match and changes only the beepost cell's bytes" (`If-Match: "v1"`; every byte before the beepost `data` equals the file's), "on a 409 the edits stay; Overwrite puts them on the latest version" (second save `If-Match: "v2"`, keeps their Markdown change and the user's URL), "on a 409, Reload theirs drops the edits". All pass. |
| AC5 | Same file: "sees the request form read-only, with no save, import or delete; export and run stay", "sees an env's secrets as set or not set, with no field to type a value". Both pass. |
| AC6 | e2e "AC6: a viewer runs a request with an env and a profile and sees SCR-RUN-RESULT" (state `ok`, `env staging.json · profile admin · N ms`, status 201, tests 2/2, body with `"user": "ann"`, header `x-mock`; the env's secret is nowhere in the page) and "AC6: a flow run shows one row per step, and runs again" (`ok · 0 of 2 steps failed`, rows createCart 201 and getCart 200). Both pass. |
| AC7 | e2e "AC7 + AC2 …" (3 files by the picker, 1 by a dropped `DataTransfer`) and "AC7: Export from SCR-COLLECTION-DETAIL and SCR-NOTEBOOK-DETAIL gives the file's bytes; Import from the notebook" (both downloads are byte-identical to the imported file; `ping.json` imported from the notebook screen opens). Both pass. |
| AC8 | e2e "AC8: SCR-ADMIN-USERS adds users; a disabled user can't sign in" and "AC8: SCR-WORKSPACE-MEMBERS adds members, changes a role and removes one" (the role change is still there after a reload). Both pass. |
| AC9 | Dev: `apps/web/src/Screen.test.tsx` "dev build: data-screen-id on the root and a badge with the ID" passes. Production: `pnpm --filter @beepost-hub/web check:prod` → `check-prod: ok, 3 files, none holds data-screen-id or screen-badge` (run on the final bundle). |

## Tests run

| Command | Result |
|---|---|
| `pnpm --filter @beepost-hub/web e2e` (Playwright 1.65.1, chromium, local hub + mock API) | 8 passed, 0 failed |
| `pnpm --filter @beepost-hub/web test` (Vitest + Testing Library) | 9 passed (2 files), 0 failed |
| `pnpm --filter @beepost-hub/web check:prod` | ok, 3 files |
| `pnpm --filter @beepost-hub/web typecheck`, `pnpm --filter @beepost-hub/server typecheck` | no errors |
| `pnpm --filter @beepost-hub/server exec vitest run test/web-ui-api.test.ts test/roles.test.ts test/import-export.test.ts test/save-conflict.test.ts` | 199 passed (4 files), 0 failed |
| `pnpm --filter @beepost-hub/format test` (CI) | 53 passed (3 files), 0 failed |
| `pnpm --filter @beepost-hub/runner typecheck` (CI) | no errors |
| `pnpm --filter @beepost-hub/runner test` (CI) | 52 passed (4 files), 0 failed |
| `pnpm --filter @beepost-hub/server test` (CI, whole suite, SQLite) | 250 passed (10 files), 0 failed |

The CI's Postgres leg (`HUB_DATABASE_URL=postgres://…`) was not run locally; CI runs it on every push.

The first e2e run failed 1 of 8 tests (6 skipped behind it): Sign out navigated to `/login` while the router's guard redirected there too, so SCR-AUTH-LOGIN mounted twice and emptied the form. `src/Layout.tsx` now leaves the redirect to the guard; the rerun above passes.

## Outside touches

- `apps/server/src/routes/notebooks.ts`: new API-NOTEBOOK-LIST (AC2); import and save pass the user so `updatedBy` (last editor) is set.
- `apps/server/src/storage/store.ts`: `listNotebooks`, the metadata joined with the last editor (AC2).
- `apps/server/src/routes/workspaces.ts`: API-WORKSPACE-LIST adds the caller's `role` (AC1).
- `apps/server/src/routes/web.ts`: new public API-WEB-STATIC serving the built UI from the same origin (implementation notes).
- `apps/server/src/auth/roles.ts`: access rules for API-NOTEBOOK-LIST (viewer) and API-WEB-STATIC (public); a route without one can't register.
- `apps/server/src/app.ts`, `config.ts`, `main.ts`: `webDir` option / `HUB_WEB_DIR` (default `apps/web/dist`).
- `apps/server/package.json`, `pnpm-lock.yaml`: `@fastify/static`, and the web app's dependencies.
- `apps/server/test/roles.test.ts`: the access-table test requires every ACCESS entry in its tables; adds the two new IDs.
- `apps/server/test/web-ui-api.test.ts`: tests of the three server changes.
- `.github/workflows/ci.yml`: runs the web typecheck, Vitest, `check:prod` (AC9) and, on the SQLite leg, Playwright.
- `.gitignore`: Playwright's `test-results/` and `playwright-report/`.

## Left out, and follow-ups

- The e2e tests run against a local hub (built server and web UI on SQLite, Playwright `webServer`), not against compose: compose arrives with US-H1.8, which should point `apps/web/e2e` at it (story decision of 2026-12-01).
- Markdown cells are rendered, not edited: AC3 asks only for the request/flow/env cell to be editable (`editDoc` is ready in `packages/format` when it is needed).
- A flow's form edits step names only; the canvas (positions, arrows, inline requests) is edited in Melaio.
