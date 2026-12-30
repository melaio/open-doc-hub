---
id: US-H1.2
title: Workspaces, collections and notebooks storage
fr: FR-H1.1
persona: USER
priority: M
status: done
after: [US-H1.1]
touches: [apps/server/src/storage, apps/server/src/db, apps/server/src/routes/notebooks.ts, apps/server/src/routes/workspaces.ts, apps/server/src/app.ts, apps/server/src/main.ts, apps/server/src/config.ts, apps/server/package.json, apps/server/tsconfig.json, apps/server/vitest.config.ts, apps/server/test, .github/workflows/ci.yml, pnpm-lock.yaml, pnpm-workspace.yaml]
---
# US-H1.2 — Workspaces, collections and notebooks storage

> [H1](spec.md) · **FR-H1.1 Notebooks and storage** — notebooks live as `.json` files on disk; workspaces, collections and versions live in SQLite or Postgres.

## User story

As a team member, I want my team's notebooks organised in workspaces and collections, and I want to import and export them as Melaio files, so that we share one source of truth and can still open any notebook in Melaio.

## Acceptance criteria

- [x] **AC1** Creating workspace `w` and collection `c` (API-WORKSPACE-CREATE, API-COLLECTION-CREATE) creates the folder `$HUB_DATA_DIR/w/c/` and a metadata row for each; listing (API-WORKSPACE-LIST, API-COLLECTION-LIST) returns them.
- [x] **AC2** Importing a Melaio notebook (API-NOTEBOOK-IMPORT, raw JSON body or multipart file) validates it with `packages/format`, writes it unchanged to `w/c/<file>.json`, and returns its id `repo:<file>` and a version tag.
- [x] **AC3** An invalid notebook is rejected with 422 and the same message `packages/format` gives; nothing is written.
- [x] **AC4** Exporting (API-NOTEBOOK-EXPORT) returns the file's exact bytes with `Content-Type: application/json`; an imported then exported file is byte-identical to the input.
- [x] **AC5** Saving an edit (API-NOTEBOOK-SAVE) with an `If-Match` version tag that is no longer current returns 409 and leaves the file unchanged; with the current tag it writes and returns a new tag.
- [x] **AC6** Reading a notebook (API-NOTEBOOK-GET) returns the parsed notebook, its id and its version tag; a path containing `..` or an absolute path is rejected with 400.
- [x] **AC7** Deleting a notebook (API-NOTEBOOK-DELETE) removes the file and its metadata; a flow in the same collection that references it still loads and reports the missing request by id.
- [x] **AC8** The same test suite passes with `HUB_DATABASE_URL` set to SQLite and to Postgres.

## Implementation notes

- Writes are atomic: write to a temp file in the same folder, then rename. The version tag is the sha256 of the file bytes.
- Drizzle schema: `workspaces`, `collections`, `notebooks` (path, kind, name, sha, updated_by, updated_at). On start-up the hub scans `HUB_DATA_DIR` and adds files missing from the database, so a folder of Melaio `.json` files can be dropped in.
- Every route has its `API-…` comment (AGENTS.md).

## Required tests

- `apps/server/test/storage.test.ts` (AC1, AC6, AC7)
- `apps/server/test/import-export.test.ts` (AC2, AC3, AC4) — fixture bytes compared with `Buffer.equals`
- `apps/server/test/save-conflict.test.ts` (AC5)
- CI matrix: SQLite and Postgres service (AC8)
