# US-H2.3 — API Reference pages generated from OpenAPI: report

Status: every AC has code and a passing test (run 2026-12-04); story set to `review`.

## Evidence

- **AC1** `GET /api/apiref` (API-APIREF-LIST) lists the APIs of the caller's workspaces with their category, version and sync time, sorted by category with uncategorised APIs last.
  - Server proof: `apps/server/test/apiref.test.ts` › "US-H2.3/AC1 the API picker". It covers the list and its order, and a category that is set on import, kept on a re-import without one, and cleared by an empty value.
  - UI proof: `e2e/apiref.spec.ts` › "AC1 + AC2". The picker (`/w/<ws>/api`) shows the region **Commerce** with Shop API `2.1.0`; clicking it opens the overview.
  - Setting the category: the Category field on SCR-COLLECTION-IMPORT-OPENAPI, tested in `ImportOpenApi.test.tsx` › "US-H2.3/AC1: a category typed before Apply is sent…".
- **AC2** The overview shows the description, the base URLs, the Authentication table and the Errors table.
  - The sidebar has Overview, Authentication and Errors, then the tag groups and tags with their counts.
  - `e2e/apiref.spec.ts` › "AC1 + AC2": Commerce `3` starts unfolded and Carts `2` starts folded. Unfolding Carts shows "POST Create a cart"; folding Commerce hides Carts.
  - The data is also tested in `packages/openapi/test/reference.test.ts` › "US-H2.3/AC2 the overview".
- **AC3** The endpoint page shows method and path, authorizations, Parameters › Path / Query / Header / Body, and Responses with their schemas. Required fields are marked and `$ref`s are expanded.
  - `reference.test.ts` › "AC3 the endpoint page" (3 tests), plus snapshots of `POST /v1/carts` and `GET /v1/carts/{cartId}/items` on the `STORE_30` fixture, which has `$ref`, `oneOf` and arrays.
  - E2E: the request body's `currency` is marked `required`; response 201 shows `array of Item`, with `sku` marked `required`; the outline lists Parameters, Body and Responses.
- **AC4** The cURL, JavaScript, Python and Go samples call `{{baseUrl}}` with the auth and the example body.
  - `reference.test.ts` › "AC4 code samples" (2 tests, plus the snapshots).
  - E2E: the cURL tab has `{{baseUrl}}/v1/carts` and a "Copy cURL" button. Each tab has its own copy button (`Samples.tsx`).
- **AC5** Try it runs the endpoint's request notebook with the chosen environment and profile through API-RUN-START, then opens SCR-RUN-RESULT.
  - `e2e/apiref.spec.ts` › "AC3-AC6 + AC5", run as a **viewer**: env Staging, profile Admin → `/run/…`, showing `env staging.json · profile admin · N ms`, one step with status 201 and the mock's `"method": "POST"`.
- **AC6** API-APIREF-SPEC answers the stored document's bytes, YAML or JSON, and API-APIREF-GET carries `syncedAt`.
  - Server proof: `apiref.test.ts` › "US-H2.3/AC6 Download OpenAPI and the sync time".
  - E2E: "⬇ Download OpenAPI" points to `/api/workspaces/apiref/collections/store/apiref/openapi`, and the footer shows "Synced …".
- **AC7** `apiref.test.ts` › "US-H2.3/AC7 the reference is built from the stored document": after a team edits a request notebook, the overview and the endpoint page are unchanged. `ApiRefStore` reads only the stored document; the notebooks are used only to find the file Try it runs.

## What changed

- `packages/openapi`:
  - `reference.ts`: builds the overview, the tree and the endpoint pages, with schemas expanded through `$ref`, `allOf`, `oneOf`/`anyOf` and arrays, and loops stopped.
  - `samples.ts`: the code samples.
  - `markdown.ts`: the same pages as Markdown, for US-H2.4 and US-H2.5.
- `apps/server`:
  - `storage/apiref.ts`, `routes/apiref.ts`: API-APIREF-LIST, API-APIREF-GET and API-APIREF-SPEC. A reference is built once per version of the document's bytes.
  - `storage/openapi.ts`: the `category` sent with an apply.
- `apps/web/src/portal/apiref/`: SCR-APIREF-OVERVIEW and SCR-APIREF-ENDPOINT (`ApiRefPage.tsx`), the sidebar (`ApiSide.tsx`), schemas (`Schema.tsx`), samples (`Samples.tsx`), Try it (`TryIt.tsx`) and the client (`api.ts`).

## Decisions taken while building

- **Category** (the story's Decision: stored in `.openapi.json`): API-OPENAPI-APPLY takes an optional `category` of at most 64 characters.
  - Left out: the collection keeps its own. An empty value clears it. Anything else gives 400.
  - The import screen sends it only when it has changed.
  - `/` nests it in the picker (`Payments/Cards` → "Payments › Cards"), following the spec decision of 2026-11-30.
- **Screen ID `SCR-APIREF-PICKER`** for the picker (`/w/<ws>/api`). The spec named no ID for it.
- **URLs:** `/w/<ws>/c/<col>/api` for the overview and `/w/<ws>/c/<col>/api/<METHOD>/<path>` for an endpoint.
  - `/w/<ws>/api/<METHOD>/<path>` (US-H2.1/AC7, `api:` links in guides) redirects to the endpoint's reference page when its collection has an OpenAPI document. Otherwise it shows the US-H2.1 page that opens the request notebook. `{{var}}` in a notebook path becomes `{var}`.
- **Try it** finds the request notebook by its US-H2.2 mark (`openapi.op`), never by its content. An endpoint without one shows a note instead of the button.

## Outside touches

- `packages/openapi/src/convert.ts`: exports 5 helpers that already existed (`deref`, `mediaSample`, `OPS`, `operationsOf`, `pickType`…). This lets the reference read the document exactly as the import does (AC3, AC4).
- `packages/openapi/src/index.ts`: exports `reference`, `samples` and `markdown` (AC2-AC4).
- `packages/openapi/test/fixtures.ts`: the `STORE_30` fixture with `$ref`, `oneOf` and arrays, for the required snapshots (AC3, AC4).
- `apps/server/src/storage/openapi.ts`: `category` in the sync record and on apply (AC1).
- `apps/server/src/auth/roles.ts`: access for the 3 endpoints. The list is for any signed-in caller; the pages and the document need viewer or above (AC1, AC6).
- `apps/server/src/app.ts`: registers `apirefRoutes` (AC1-AC7).
- `apps/server/test/roles.test.ts`: the 3 endpoints in the permission matrix, which must cover ACCESS (AC1, AC6).
- `apps/web/src/portal/ApiReference.tsx`: the picker, plus the redirect of `api:` links to the reference page (AC1).
- `apps/web/src/App.tsx`: routes `/w/:ws/c/:col/api` and `/w/:ws/c/:col/api/*` (AC2, AC3).
- `apps/web/src/portal/portal.css`: styles for the API Reference pages (AC2-AC6).
- `apps/web/src/collections/ImportOpenApi.tsx`, `apps/web/src/collections/api.ts`, `apps/web/src/collections/ImportOpenApi.test.tsx`: the Category field and its test (AC1).
- `apps/web/e2e/apiref.spec.ts`: the story's required Playwright test (AC1-AC6).

## Tests run

| Command | Result |
|---|---|
| `pnpm --dir packages/openapi exec vitest run test/reference.test.ts test/convert.test.ts` | 18 passed (2 files), 4 snapshots written |
| `pnpm --dir apps/server exec vitest run test/apiref.test.ts test/openapi-sync.test.ts test/roles.test.ts` | 241 passed (3 files) |
| `pnpm --dir apps/web exec vitest run src/collections/ImportOpenApi.test.tsx src/portal/GuideDetail.test.tsx` | 19 passed (2 files) |
| `pnpm --dir apps/web exec playwright test e2e/apiref.spec.ts` | 2 passed |
| `pnpm --dir apps/web exec playwright test e2e/guides.spec.ts` (US-H2.1, the API Reference tab changed) | 3 passed |
| `pnpm --filter @beepost-hub/openapi typecheck`, `@beepost-hub/server typecheck`, `@beepost-hub/web typecheck` | clean |

The first `apiref.spec.ts` run failed: it looked for `data-screen-id`, which a production build (the e2e hub) doesn't have (US-H1.6/AC9). The spec now identifies each screen by its URL and content, and it passes.
