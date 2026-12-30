# US-H2.5 — Built-in doc search: report

Status: every AC has code and a passing test (run 2026-12-03); story set to `review`.

## Evidence

- **AC1** The dialog opens on any portal page and Esc returns focus:
  - `apps/web/e2e/search.spec.ts` › "AC1: ⌘K, / and the Search docs button open SCR-DOC-SEARCH; Esc returns focus": the top-bar button opens SCR-DOC-SEARCH; Esc hides it and leaves focus on the button; `⌘K`/`Ctrl+K` opens it again; `/` opens it too.
  - `apps/web/src/portal/search/SearchDialog.test.tsx` › "US-H2.5/AC1 the dialog": the same focus return from the button, with no stale dialog left behind.
- **AC2** Results arrive after the 150 ms debounce, grouped with counts and highlighted:
  - `apps/server/test/search.test.ts` › "US-H2.5/AC2 groups, counts and highlights": API-SEARCH-QUERY answers with `X-Api-Id: API-SEARCH-QUERY`; the groups are guide, endpoint, notebook in that order; the guide count is positive and `total` equals the sum; `titleHtml` contains `<mark>` and the endpoint breadcrumb is highlighted.
  - `SearchDialog.test.tsx` › "US-H2.5/AC2 results": no request before 150 ms, one `q=refund` after it, the three group headings appear and the title contains a `<mark>`.
- **AC3** Guides are indexed per heading, endpoints by their request surface, notebooks by their content:
  - `search.test.ts` › "US-H2.5/AC3 where the content is found": the "Chargebacks" guide hit has `section: "chargebacks"` and a URL ending `#chargebacks`.
  - The endpoint is found by `/v1/refunds`, "Create a refund" and `idempotencyKey`.
  - The notebook is found by "Chargeback flow", `v1/chargebacks` and the Markdown cell "Reverses".
- **AC4** Scope chips, `in:` prefixes and the workspace picker narrow the query, and counts follow:
  - `search.test.ts` › "US-H2.5/AC4 scopes, prefixes and the workspace picker": `scope=guides` returns only the guide group; `in:api refund` reports `scope: "api"` and only the endpoint group; `ws=w` returns 0 for another workspace's word and `ws=w2` returns 1.
  - `SearchDialog.test.tsx` › "US-H2.5/AC4, AC5 scope, workspace and preview": the API Reference chip sends `scope=api`, and the workspace select sends `ws=team2`.
- **AC5** The keyboard and the preview work together:
  - `apps/web/e2e/search.spec.ts` › "AC5, AC6: ↑/↓ selects, ↵ opens the anchor, recents, the spelling hint and widening the scope": `↓` then `↑` move the `.on` class, and `↵` opens the guide at `#chargebacks`.
  - `SearchDialog.test.tsx` › "US-H2.5/AC5 the keyboard": `↓` moves the selection and `⌘↵` calls `window.open(url, "_blank", "noopener")`.
  - `SearchDialog.test.tsx` › the scope test above: the preview shows `POST`, `/v1/refunds`, `idempotencyKey` and response `201`.
- **AC6** Recents, the spelling hint and scope widening:
  - `SearchDialog.test.tsx` › "US-H2.5/AC6 recents, the spelling hint and widening": opening a hit stores `["chargeback"]` in `beepost-hub.recent-searches`; reopening shows the recent button; "chargebak" shows "No results", "Did you mean" refetches "chargeback"; the API Reference scope shows no results and "Search all scopes" returns "Chargebacks".
  - `apps/web/e2e/search.spec.ts` › the AC5+AC6 test exercises the same recents, spelling hint and widening against the hub Playwright starts.
- **AC7** A word from a workspace the caller is not in gives nothing back:
  - `search.test.ts` › "US-H2.5/AC7 only the caller's workspaces": as a viewer of `w`, "zanzibarium" (only in `w2`) is `total: 0`, every group count is 0 and there is no suggestion; the misspelling "zanzibariu" also has no suggestion.
- **AC8** Writes refresh the index, start-up indexes on-disk files and an org admin can rebuild:
  - `search.test.ts` › "US-H2.5/AC8 freshness and rebuild": a saved guide is searchable in under 2 s; API-SEARCH-REINDEX returns 200 with `indexed > 0` for an admin and 403 for a member.
  - `search.test.ts` › "US-H2.5 start-up indexing": a guide file written to disk before the hub starts is found by `q=lodestone`.
  - Notebook imports and OpenAPI applies are immediately searchable in the AC3 fixtures (no wait), and `routes/guides.ts`, `routes/notebooks.ts` and `routes/openapi.ts` refresh after each successful write.
- **NFR benchmark** `search.test.ts` › "US-H2.5 benchmark": 20 000 sections answer 30 queries with p95 under 150 ms on both SQLite and Postgres.

## What changed

- `apps/server/src/search/index.ts`: one search interface over SQLite FTS5 and Postgres `tsvector`:
  - Results keep the page's own heading before its sections; exact path/route/method, then a title hit, then a page (`heading = ''`), then `bm25`/`ts_rank`.
  - Postgres stores one `search_vector` per row and a `path_text` copy split on non-alphanumerics, with a GIN index, so `/v1/refunds` tokens match and ranking does not build five vectors per candidate.
  - Each answer runs one counts query and one page per kind, four queries at most.
  - SQLite upserts in chunks of 50 rows to stay under its 999 bound variables.
- `apps/server/src/routes/search.ts`: API-SEARCH-QUERY and API-SEARCH-REINDEX.
- `apps/web/src/portal/search/`: the SCR-DOC-SEARCH dialog, its API client (`search`/`reindex`) and the tests. Recents are `localStorage` only.
- `apps/server/src/db/index.ts`: raw `exec`/`query` on both database clients for the search backend.
- `apps/server/src/storage/apiref.ts`: the endpoint list the index reads.
- `apps/server/src/routes/guides.ts`, `routes/notebooks.ts`, `routes/openapi.ts`: refresh straight after a write; an index error never fails the saved content.
- `apps/server/src/app.ts`: builds the index before registering the notebook, guide and OpenAPI routes, passes it to them, and starts indexing before `ready`.

## Decisions taken while building

- One backend call per answer, with counts for all scopes at once, keeps a keystroke to at most four SQL queries instead of one full search per group.
- A page (`heading = ''`) comes before its sections, and a title hit before a heading-only hit. This fixed "Refund states" outranking "Refund policy" for the query `refund`.
- Postgres needs `path_text`: the text parser keeps `/v1/refunds` as one URL token, so the route and path are split into words before indexing.
- The index refresh is best-effort: a save or an import succeeds even if indexing does. The next start-up's full rebuild repairs it.
- Start-up rebuilds the index from the files and database (`replaceAll`), which also covers the story's "files missing from the index" case.

## Outside touches

- `apps/server/src/app.ts`: order and wiring of the index (AC8); notebook routes now need `search`.
- `apps/server/src/auth/roles.ts`: API-SEARCH-QUERY is `user`, API-SEARCH-REINDEX is `admin` (AC7, AC8).
- `apps/server/src/db/index.ts`: `exec`/`query` for the search tables and index statements.
- `apps/server/src/storage/apiref.ts`: endpoint documents for the API Reference group (AC3).
- `apps/server/src/routes/guides.ts`, `apps/server/src/routes/notebooks.ts`, `apps/server/src/routes/openapi.ts`: index after each write (AC8).
- `apps/server/test/hub.ts`: `startHub(dir)` so the start-up and benchmark tests can put a guide on disk first.
- `apps/web/src/Layout.tsx`, `apps/web/src/portal/PortalShell.tsx`: DocSearch in the signed-in frame and in the portal top bar (AC1).
- `apps/web/src/portal/portal.css`: the dialog, result, preview and keyboard styles (AC1, AC2, AC5, AC6).
- `apps/server/test/roles.test.ts`: the two new IDs in the permission matrix, which must cover ACCESS.
- `apps/web/e2e/search.spec.ts`: the story's required keyboard-only Playwright test (AC1, AC5, AC6).

## Test commands

| Command | Result |
|---|---|
| `pnpm --filter @beepost-hub/server exec vitest run test/search.test.ts` | 12 passed, 0 failed (SQLite), benchmark included |
| `HUB_DATABASE_URL=postgres://hub:hub@127.0.0.1:55432/hub pnpm --filter @beepost-hub/server exec vitest run test/search.test.ts` | 12 passed, 0 failed (Postgres), benchmark included |
| `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` | 249 passed, 0 failed |
| `pnpm --filter @beepost-hub/server exec vitest run test/guides.test.ts test/apiref.test.ts test/markdown.test.ts test/openapi-sync.test.ts` | 36 passed, 0 failed |
| `pnpm --filter @beepost-hub/web exec vitest run src/portal/search/SearchDialog.test.tsx` | 5 passed, 0 failed |
| `cd apps/web && npx playwright test search` | 2 passed, 0 failed |
| `pnpm --filter @beepost-hub/server typecheck`, `pnpm --filter @beepost-hub/web typecheck` | clean |

The Postgres run used a temporary local `pgvector/pgvector:pg16` container on host port 55432; it is not part of the repository's test setup.

## Left out, follow-ups

- Start-up rebuilds the whole index rather than only the missing files. It is fast at the benchmarked size (20 000 sections), but an incremental start-up would matter for a much larger hub.
- The spelling hint offers one close word, not multi-word or per-field corrections.
- The preview pane is hidden below 760 px, where the result list takes the dialog's width.
- Recents stay in one browser's `localStorage`; they are not part of the user's account.
