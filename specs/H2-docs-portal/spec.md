---
id: H2
title: Docs portal — Guides, API Reference and search
status: approved
after: [H1]
owner: duke
---
# H2 — Docs portal: Guides, API Reference and search

Goal: on top of the H1 hub, each workspace publishes three kinds of content in one docs portal — **Guides** (hand-written Markdown pages), **API Reference** (pages generated from an OpenAPI/Swagger document) and **Collections** (the Beepost notebooks of H1) — arranged in categories several levels deep, readable by people and by AI tools, and found with a built-in search that needs no external service.

**Done when:** a team imports `openapi.yaml` into a collection, gets its requests in nested folders and its API Reference pages, writes a guide that links to an endpoint, finds both with ⌘K search (only in workspaces the user can access), copies a page as Markdown, and re-imports a changed `openapi.yaml` without losing the docs and tests they wrote.

## Functional requirements

### FR-H2.1 Guides
- [US-H2.1](US-H2.1-guides-and-portal-shell.md) (M) — Markdown guides in nested groups, the portal shell (top tabs, sidebar tree, On this page outline)

### FR-H2.2 API Reference
- [US-H2.2](US-H2.2-openapi-import-sync.md) (M) — import and re-sync OpenAPI 3.0/3.1 and Swagger 2.0 into a collection with nested folders
- [US-H2.3](US-H2.3-api-reference-pages.md) (M) — API overview and endpoint pages generated from the OpenAPI document, with Try it

### FR-H2.3 Reading and finding
- [US-H2.4](US-H2.4-copy-page-markdown.md) (S) — Copy page menu, `.md` view of every page, `llms.txt`
- [US-H2.5](US-H2.5-built-in-doc-search.md) (M) — ⌘K search across Guides, API Reference and Collections

## Non-functional requirements

- **Permissions:** every page, Markdown view, `llms.txt` entry and search result is filtered by the H1 workspace roles; a user never sees, even as a count or a suggestion, content from a workspace they are not a member of.
- **Search:** no external service; SQLite FTS5 when the hub runs on SQLite, Postgres full-text (`tsvector`) plus `pg_trgm` when it runs on Postgres, behind one module with the same results. p95 under 150 ms for 20 000 indexed sections; an edit is searchable within 2 s of its save.
- **Safety:** Markdown is rendered with raw HTML and scripts stripped (as in US-H1.6); an OpenAPI document fetched by URL goes through the H1 SSRF allowlist and is limited to 10 MB.
- **Compatibility:** collections and their folders stay plain Melaio notebook files on disk; the OpenAPI document is stored next to them unchanged.
- **Correlation IDs:** every new screen and endpoint follows AGENTS.md.

## Out of scope

- Asking AI questions inside the search dialog (answers generated from the docs): search returns matches only.
- Custom domains for docs sites. (Public, anonymous docs moved to [H5](../H5-docs-publishing/spec.md) on 2026-12-14.)
- Versioned docs (several versions of one guide side by side); the API picker shows the version the OpenAPI document declares.
- AsyncAPI, GraphQL and gRPC references.
- Search analytics and synonyms management.

## Decisions

- 2026-11-30 · What are the content kinds called? → Guides (hand-written), API Reference (generated from OpenAPI) and Collections (runnable Beepost notebooks), the names Algolia, Stripe and ReadMe use.
- 2026-11-30 · How deep can categories go? → Several levels: API picker categories, then OpenAPI tag groups → tags → sub-tags as nested folders; guides use nested folders.
- 2026-11-30 · Copy page and On this page? → A split Copy page button with a menu (Copy page, View as Markdown, Open in ChatGPT/Claude/Perplexity, Open in Melaio) and a sticky outline with reading progress, as drawn in SCR-GUIDE-DETAIL.
- 2026-12-01 · Hosted search (Algolia) or built-in? → Built-in, in the hub's own database, so a self-hosted hub keeps its private docs inside.
- 2026-12-01 · Approved
- 2026-12-13 · Is Collections a content kind of the portal? → No: the hub is a docs site (Guides and API Reference, Algolia-style); Beepost is only a touch point (Run in Beepost on an endpoint, Open in Melaio in Copy page), never a tab or a page. The Collections tab, its search chip and the notebook/run screens are removed; collections stay on disk as the API sources an editor imports OpenAPI into (Manage).
- 2026-12-14 · Are public (anonymous) docs still out of scope? → No: H5 (Docs publishing) adds user groups, per-page audiences and public pages at `/<site-slug>/…`; custom domains stay out of scope.
