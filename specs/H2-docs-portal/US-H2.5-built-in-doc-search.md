---
id: US-H2.5
title: Built-in doc search
fr: FR-H2.3
persona: USER
priority: M
status: done
after: [US-H2.1, US-H2.3]
touches: [apps/server/src/search, apps/server/src/routes/search.ts, apps/web/src/portal/search, apps/server/src/db/index.ts, apps/server/src/storage/apiref.ts, apps/server/src/routes/guides.ts, apps/server/src/routes/notebooks.ts, apps/server/src/routes/openapi.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/test/search.test.ts, apps/server/test/hub.ts, apps/web/src/portal/portal.css, apps/web/src/Layout.tsx, apps/web/src/portal/PortalShell.tsx, apps/web/e2e/search.spec.ts]
---
# US-H2.5 — Built-in doc search

> [H2](spec.md) · **FR-H2.3 Reading and finding** — one ⌘K search over Guides and API Reference (Collections left out of the UI since 2026-12-13), served by the hub's own database.

## User story

As a team member, I want to type a few words and jump to the right guide section, endpoint or notebook, so that I find things without knowing where they are filed.

## Acceptance criteria

- [x] **AC1** `⌘K` / `Ctrl+K`, `/` or the top-bar Search docs button opens SCR-DOC-SEARCH on any portal page; `Esc` closes it and returns focus to where it was.
- [x] **AC2** Results (API-SEARCH-QUERY) come as you type (debounced 150 ms), grouped Guides, API Reference, Collections, each with its count; matched words are highlighted in the title, a snippet and the breadcrumb.
- [x] **AC3** Guides are indexed per heading section, so a hit opens the page at that heading's anchor; endpoints are found by summary, description, path (`/v1/refunds`), method and parameter names; notebooks by name, URL and Markdown cells.
- [x] **AC4** Scope chips (All, Guides, API Reference; the Collections chip and the notebook group are no longer shown since 2026-12-13), the prefixes `in:guides`, `in:api`, `in:collections`, and a workspace picker narrow the results; the counts follow.
- [x] **AC5** `↑`/`↓` move the selection, `↵` opens it, `⌘↵` opens it in a new tab; the selected result is previewed on the right (an endpoint shows method, path, parameters and responses).
- [x] **AC6** Before typing, the dialog shows the user's last 5 searches and quick links; with no results it says so, offers a close spelling ("Did you mean chargeback?") and a way to widen the scope.
- [x] **AC7** Results include only content of workspaces the user belongs to; counts, suggestions and spelling hints never come from other workspaces.
- [x] **AC8** Saving a guide, saving a notebook or applying an OpenAPI sync updates the index within 2 s; on start-up the hub indexes files missing from the index, and an org admin can rebuild it (API-SEARCH-REINDEX).

## Implementation notes

- `apps/server/src/search`: one interface, two backends — SQLite FTS5 (`bm25`, `snippet`, `highlight`) and Postgres `tsvector` + `ts_rank` + `ts_headline`, `pg_trgm` for spelling hints; both return the same result shape.
- Ranking: title over headings over body; an exact path or method match first for endpoints.
- Recent searches are kept in the browser (localStorage), never on the server.
- The workspace filter is applied in the query (`workspace_id IN (…)`), not after it.

## Required tests

- `apps/server/test/search.test.ts`, run on SQLite and Postgres: ranking, highlights, scopes, prefixes (AC2, AC3, AC4)
- Permission test: a word that only appears in another workspace returns nothing, no count and no spelling hint (AC7)
- Index freshness: save, then query within 2 s (AC8)
- Playwright: keyboard only — open, type, move, open the result at its anchor (AC1, AC5, AC6)
- Benchmark: 20 000 sections, p95 under 150 ms (spec NFR)
