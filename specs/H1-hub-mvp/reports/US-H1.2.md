# Report — US-H1.2 Workspaces, collections and notebooks storage

## What changed

- `apps/server/src/db/`: Drizzle tables `workspaces`, `collections`, `notebooks` (path, kind, name, sha, updated_by, updated_at). There is one copy for SQLite (libsql) and one for Postgres (postgres.js), with the same columns. Both are created by the same `CREATE TABLE IF NOT EXISTS` statements. `HUB_DATABASE_URL` picks the database.
- `apps/server/src/storage/`:
  - name and path checks (`..`, absolute paths and drive paths give 400);
  - atomic writes (a temp file in the same folder, then rename) and sha256 version tags;
  - a per-file lock, so the If-Match check and the write can't race;
  - `HubStore`: import, export, get, save and delete, plus the start-up scan of `HUB_DATA_DIR`.
- `apps/server/src/routes/notebooks.ts`: `API-NOTEBOOK-IMPORT`, `API-NOTEBOOK-GET`, `API-NOTEBOOK-SAVE`, `API-NOTEBOOK-DELETE`, `API-NOTEBOOK-EXPORT`.
- `apps/server/test/`: `storage.test.ts`, `import-export.test.ts`, `save-conflict.test.ts` and the shared helpers `hub.ts`.

## Outside touches

- `apps/server/src/routes/workspaces.ts`: AC1's `API-WORKSPACE-CREATE/LIST` and `API-COLLECTION-CREATE/LIST`; kept out of `notebooks.ts` because they aren't notebook routes.
- `apps/server/src/app.ts`: builds the Fastify server, connects the database, runs the start-up scan, sends `X-Api-Id` in dev builds (AGENTS.md) and maps errors to status codes.
- `apps/server/src/main.ts`, `apps/server/src/config.ts`: start the server from env vars (`HUB_DATA_DIR`, `HUB_DATABASE_URL`, `HUB_MAX_NOTEBOOK_BYTES`, `HUB_PORT`).
- `apps/server/package.json`, `apps/server/tsconfig.json`: the new `apps/server` package and its dependencies (Fastify, @fastify/multipart, Drizzle, @libsql/client, postgres).
- `apps/server/vitest.config.ts`: the test files run one after another, because with `HUB_DATABASE_URL` set they share one database (AC8).
- `apps/server/test/hub.ts`: shared test helpers; it reuses `packages/format/test/cases.ts` (fixtures, `invalid()`) and doesn't copy them.
- `.github/workflows/ci.yml`: the SQLite + Postgres CI matrix that AC8 requires.
- `pnpm-lock.yaml`: the new dependencies.
- `pnpm-workspace.yaml`: `allowBuilds: esbuild: true`. Without it `pnpm install` exits 1 (`ERR_PNPM_IGNORED_BUILDS`), and the CI jobs AC8 needs would stop at install. Tried in a temporary copy of the repo: with it the install exits 0. US-H1.1 had left this for US-H1.8.

## Verification

| AC | Evidence |
|---|---|
| AC1 | `storage.test.ts` › "creates $HUB_DATA_DIR/w/c/ …": 201 for both creates, the folder `w/c` exists, one `workspaces` row and one `collections` row (linked by `workspace_id`), and the two lists return `w` and `c`. "refuses a duplicate …": 409 for a duplicate, 400 for the names `..`, `.`, `a/b`, empty and `42`, and for `..%2Fetc` or `%2E%2E%2Fetc` in the URL; 404 for an unknown workspace. (`%2E%2E` alone isn't tested: the test client turns it into `/api/collections` before it reaches the server.) |
| AC2 | `import-export.test.ts` › "imports %s (raw JSON) …" for each of the 10 `packages/format` fixtures: 201, `id` is `repo:<file>` and `version` is the sha256 of the input; the bytes on disk `Buffer.equals` the input; the `notebooks` row has the same sha. A multipart upload is stored under its filename with the same checks. Importing over an existing file gives 409 and keeps the file. |
| AC3 | `import-export.test.ts` › "rejects '%s' with 422 …" for the 12 invalid cases of `invalid()`. Both raw and multipart bodies give 422; the `error` equals `notebookSchema`'s first issue and Melaio's message in `golden/errors.json`. The collection folder stays empty and the `notebooks` table has no rows. Text that isn't JSON also gives 422 and writes nothing. |
| AC4 | `import-export.test.ts` › "exports %s byte-identical …" for the 10 fixtures: 200, `Content-Type: application/json`, and `rawPayload.equals(input)`. The same holds for a file with CRLF, odd spacing, `\\u`/`\\/` escapes and non-ASCII text, imported raw and as multipart. |
| AC5 | `save-conflict.test.ts` (5 tests). With the current tag: 200, the new tag is the sha256 of the edit, and the file and row are updated. With a stale tag: 409 with the current `version`; the file and row are unchanged. Two saves on the same tag at once give exactly one 200 and one 409. A save without If-Match gives 428; an invalid notebook gives 422 and the file is unchanged. No temp file is left. |
| AC6 | `storage.test.ts` › "returns the parsed notebook …": `notebook` equals `readNotebook` of the file, `id` is `repo:example-get.json`, and `version` and `ETag` are the sha256; the sub-folder file has the id `repo:env/example.json`. `rejects %s with 400 …` covers `../`, `sub/../../`, `..\\`, `/etc/passwd.json` and `C:\\`: GET, export, PUT, DELETE and import all answer 400, and no file is written anywhere in the data folder. |
| AC7 | `storage.test.ts` › "removes the file and its row …": DELETE gives 204, the file and its `notebooks` row are gone, and the flow `example.json` still answers 200 with `refs.missing = [{ node: "n1", ref: "repo:example-get.json" }]`. A later GET or DELETE of the file gives 404. |
| AC8 | The same three test files pass, 54/54, on SQLite (`HUB_DATABASE_URL=file:/tmp/hub-ac8.sqlite`) and on Postgres 16 (`HUB_DATABASE_URL=postgres://hub:hub@localhost:55432/hub`, `docker run postgres:16`). The CI matrix `.github/workflows/ci.yml` runs the same suite as `sqlite` and `postgres` (service `postgres:16`); it has not run on GitHub yet. |

### Commands and results

- `pnpm install --frozen-lockfile`: exit 0 with `allowBuilds: esbuild: true`. Before that setting it exited 1 on `ERR_PNPM_IGNORED_BUILDS`.
- `cd apps/server && npx tsc --noEmit`: no errors.
- `cd apps/server && npx vitest run test/storage.test.ts test/import-export.test.ts test/save-conflict.test.ts`, run 3 times:
  - default (SQLite file in the data folder): **54 passed, 0 failed**
    - `apps/server/test/storage.test.ts` (AC1, AC6, AC7): 11 passed, 0 failed
    - `apps/server/test/import-export.test.ts` (AC2, AC3, AC4): 38 passed, 0 failed
    - `apps/server/test/save-conflict.test.ts` (AC5): 5 passed, 0 failed
  - `HUB_DATABASE_URL=file:/tmp/hub-ac8.sqlite`: **54 passed, 0 failed**
  - `HUB_DATABASE_URL=postgres://hub:hub@localhost:55432/hub` (Postgres 16 in Docker): **54 passed, 0 failed**
- The first run, before the AC1 test fix, had 53 passed and 1 failed on all three. The failing assertion was `%2E%2E` in a workspace URL, which the test client rewrites (see AC1).
