# US-H2.2 — Import and re-sync an OpenAPI document into a collection: report

Status: every AC has code and a passing test (run 2026-12-02); story set to `review`.

## What changed

- `packages/openapi` (`@beepost-hub/openapi`):
  - `parse.ts`: JSON or YAML, validated by swagger-parser for OpenAPI 3.0, 3.1 and Swagger 2.0. No external `$ref` is followed (no file read, no URL fetched). Errors are `OpenApiError(path, message)`.
  - `convert.ts`: one request per operation, ported from Melaio's `beequest/openapi.ts`. Folders come from `x-tagGroups` → tags → sub-tags (`Payments/Refunds`); an untagged operation goes to `Other`. `notebookFor` builds the Melaio notebook with `packages/format`.
  - `sync.ts`: plans a re-import (new, changed, unchanged, removed) and edits the beepost data.
- `apps/server/src/routes/openapi.ts`: API-OPENAPI-PREVIEW and API-OPENAPI-APPLY, body `{ url }` or `{ text }` (+ `remove` on apply).
- `apps/server/src/storage/openapi.ts`: `OpenApiSync`. It fetches a URL through the runner's `NetGuard` (30 s, 10 MB) and validates before any write. Notebooks are written through `HubStore`. The document is stored as `openapi.yaml` or `openapi.json`, plus the sync record `.openapi.json`.
- `apps/web/src/collections/`: SCR-COLLECTION-IMPORT-OPENAPI (`ImportOpenApi.tsx`, `api.ts`).

## Decisions taken while building

- **Source URL and sync time:** kept in a hidden `<w>/<c>/.openapi.json` (`document`, `source`, `syncedAt`, `title`, `version`, `spec`), not in new `collections` columns. The database schema is unchanged, the same choice as US-H2.1's `.editors.json`.
- **Swagger 2.0:** not converted to 3.x as a separate step. The ported converter reads Swagger 2.0's `body`/`formData` parameters, `consumes` and `securityDefinitions` as their 3.x equivalents, so the hub and Melaio make the same requests. swagger-parser still validates every version.
- **Matching on re-import:** each notebook's beepost cell keeps `openapi: { op, sig }`. `op` is the operationId, else `METHOD path`. `sig` is the fingerprint of the request at import.
- **What "changed" means:** the operation's new fingerprint differs from `sig`. A request edited by hand in the hub is left as it is until the API changes it.
- **What a change rewrites:** method, URL, parameters, headers, body and auth. Other keys (the pre-request script) are kept, and only the data object's bytes change (`editBeepostData`).
- **"Not in the API":** `openapi.gone: true` in the beepost cell. A later import that has the operation again counts it as changed and clears the mark.
- **A changed operation stays in its file,** even if its tag moved.
- **Apply reads the source again** (a URL is fetched again). The ticks from the preview are matched by operation key.
- **Fetch errors:** a URL the guard blocks, an unreachable URL and a non-2xx answer all give 422 with the reason. A body over 10 MB gives 413. An invalid document gives 422 `{ error, path, message }`.

## Outside touches

- `apps/server/src/storage/openapi.ts`: the sync logic behind the route (AC2-AC6).
- `apps/server/src/storage/store.ts`:
  - `collectionDir()`: the sync needs the collection's folder (AC6).
  - The start-up scan skips a root `openapi.json`, so the stored document isn't read as a notebook (AC6).
- `apps/server/src/auth/roles.ts`: API-OPENAPI-PREVIEW and API-OPENAPI-APPLY need at least editor (AC7).
- `apps/server/src/app.ts`: registers the routes with the SSRF guard (AC1).
- `apps/server/package.json`, `pnpm-lock.yaml`: the dependency on `@beepost-hub/openapi` (AC1).
- `apps/server/test/openapi-sync.test.ts`: the story's required server test (AC1-AC7).
- `apps/server/test/roles.test.ts`: the two routes in the permission matrix, which must cover ACCESS (AC7).
- `apps/web/src/App.tsx`: route `/w/:ws/c/:col/openapi` (AC1).
- `apps/web/src/screens/CollectionDetail.tsx`: an "Import OpenAPI" button for editors, so the screen can be reached (AC1).
- `Dockerfile`: copies `packages/openapi/package.json` in both stages. Without it, `pnpm install --frozen-lockfile` and the image's production dependencies miss the new package (AC1).
- `.github/workflows/ci.yml`: CI runs the package's typecheck and the required `convert.test.ts` (AC1, AC3).

## Evidence per AC

All of the tests below passed on 2026-12-02.

| AC | Evidence |
| --- | --- |
| AC1 | `packages/openapi/test/convert.test.ts` › AC1: Swagger 2.0 YAML, OpenAPI 3.0 JSON and 3.1 YAML parse with their spec, title, version, operation and server counts, and the text is kept as it is. Each one gives the same operations written as JSON or as YAML. `openapi-sync.test.ts` › AC6: a URL on the test's own server (127.0.0.1, allowed) is fetched and applied. › AC1, AC6: `10.0.0.7`, `169.254.169.254` and a host resolving to a public address under `HUB_RUN_DENY_PUBLIC` answer 422 "blocked". › AC1: Swagger 2.0 pasted as YAML previews. `ImportOpenApi.test.tsx` › AC1: the screen sends `{ url }` for a URL, and `{ text }` with the exact text for an uploaded file or pasted text. |
| AC2 | `openapi-sync.test.ts` › AC2: API-OPENAPI-PREVIEW answers `{ title: "Payments API", version: "2026-11", spec: "OpenAPI 3.1.0", operations: 4, servers: 1 }`, then each operation (new) with its folder and file. Every file under the data folder is byte-identical before and after. › AC4: after a change, the preview shows new / changed / unchanged / removed. `ImportOpenApi.test.tsx` › AC2: the screen shows the name, version, "OpenAPI 3.1.0 · 4 operations · 1 server", the counts and each row's state, and makes no apply call. |
| AC3 | `convert.test.ts` › AC3: folders `Money/Payments` and `Money/Payments/Refunds` (x-tagGroups → tag → sub-tag), `Webhooks`, and `Other` for the untagged `GET /health`. URLs are `{{baseUrl}}/pets/{{petId}}`, with query and header parameters, body samples and bearer auth, for 2.0, 3.0 and 3.1. `notebookFor` gives a notebook `readNotebook` accepts: markdown, then beepost with `openapi: { op, sig }`. `openapi-sync.test.ts` › AC3: apply creates 4 notebooks at `Money/Payments/create-a-payment.json`, `Money/Payments/Refunds/refund-a-payment.json`, `Webhooks/send-a-test-webhook.json` and `Other/health.json`, listed by API-NOTEBOOK-LIST. |
| AC4 | `openapi-sync.test.ts` › AC4: the team adds a test cell and a doc paragraph, then re-imports a changed document. 1 created, 1 updated, 2 unchanged. Each Markdown and test cell's text, and its JSON string, is in the new file as before. The file with the beepost data object cut out is byte-identical. The beepost cell has the new `Idempotency-Key` header and body `{ amount: 990 }`. The unchanged operations' files are byte-identical. `convert.test.ts` › AC4, AC5: `syncedData` keeps the notebook's `pre` script. |
| AC5 | `openapi-sync.test.ts` › AC4: the removed `testWebhook` is kept (`kept: 1`). › AC5: its beepost cell has `openapi.gone: true`. The preview shows it `removed`, `gone: true`. A second apply without a tick keeps the file. With `remove: ["testWebhook"]`, the file and its row are deleted. A `remove` that isn't a list answers 400. `ImportOpenApi.test.tsx` › AC5: apply sends `remove: []`; after ticking "Delete Send a test webhook" it sends `remove: ["testWebhook"]`. |
| AC6 | `openapi-sync.test.ts` › AC6: `w/c/openapi.yaml` equals the text sent, and `w/shop/openapi.json` equals the bytes served at the URL. `.openapi.json` records `source` (null for text, the URL otherwise) and a `syncedAt` under 60 s old. › AC1, AC6: a 3.0 document without responses answers 422 with `path` containing `/paths` and the parser's `message`. Broken YAML gives 422 "not valid YAML", a non-OpenAPI JSON gives 422 with path `/`, and an empty body 400. Every file is byte-identical afterwards. `convert.test.ts` › AC6: path and message for each of these cases. |
| AC7 | `openapi-sync.test.ts` › AC7: a viewer gets 403 on preview and apply, nothing is written, and an editor gets 200. `roles.test.ts` matrix: API-OPENAPI-PREVIEW and API-OPENAPI-APPLY are 403 for a viewer (session and token), 200 for an editor and an owner, 404 for a non-member and 401 with no session. `ImportOpenApi.test.tsx` › AC7: a viewer sees a note and no form. |

## Test commands

| Command | Result |
| --- | --- |
| `pnpm install` | added yaml, @apidevtools/swagger-parser, openapi-types; lockfile updated |
| `pnpm --dir packages/openapi exec vitest run test/convert.test.ts` | 10 passed, 0 failed |
| `pnpm --dir apps/server exec vitest run test/openapi-sync.test.ts test/roles.test.ts` | 215 passed, 0 failed (8 in openapi-sync.test.ts) |
| `pnpm --dir apps/web exec vitest run src/collections/ImportOpenApi.test.tsx` | 7 passed, 0 failed |
| `pnpm --dir apps/web exec vitest run` (the changed `CollectionDetail.tsx`) | 27 passed, 0 failed |
| `pnpm --dir apps/server exec vitest run test/storage.test.ts test/import-export.test.ts` (the changed `store.ts`) | 49 passed, 0 failed |
| `tsc --noEmit` in packages/openapi, apps/server and apps/web | passed |
| `pnpm install --frozen-lockfile --offline` (what the Dockerfile and CI run) | lockfile up to date |

The server tests ran on SQLite; CI also runs them on Postgres.

## Left out, follow-ups

- No environment notebook is made from the document's servers (`{{baseUrl}}`); no AC asks for one. Melaio's importer makes one per server, so it could be added later.
- The collection screen doesn't flag notebooks marked "not in the API". The mark is in the file and the preview shows it.
- A document fetched by URL is decoded as UTF-8: a leading BOM is not kept.
