---
id: US-H4.2
title: Read tools
fr: FR-H4.2
persona: DEV
priority: M
status: done
after: [US-H4.1]
touches: [apps/server/src/mcp/tools/read.ts, apps/server/test/mcp-read.test.ts, apps/server/src/app.ts, packages/format/src/schema.ts, packages/format/src/index.ts]
---
# US-H4.2 — Read tools

> [H4](spec.md) · **FR-H4.2 Reading** — the AI learns what is in the workspace before it writes.

## User story

As a developer, I want my assistant to read our collections, notebooks, guides and API Reference, so that what it writes fits what is already there.

## Acceptance criteria

- [x] **AC1** `list_collections` (API-COLLECTION-LIST) and `list_notebooks` (API-NOTEBOOK-LIST) return names, paths, kinds (request, flow, env), last editor and version.
- [x] **AC2** `read_notebook` (API-NOTEBOOK-GET) returns the notebook JSON and its `version`; in an env notebook every secret variable is `{ name, secret: true, set }`, never a value.
- [x] **AC3** `guide_tree` (API-GUIDE-TREE) and `read_guide` (API-GUIDE-GET) return the guide groups and a guide's Markdown with its `version`.
- [x] **AC4** `list_api_reference` (API-APIREF-LIST) and `read_api_page` (API-PAGE-MARKDOWN) return the API overview and an endpoint page as Markdown, as the `.md` views of US-H2.4.
- [x] **AC5** `search` (API-SEARCH-QUERY) returns the top hits of the token's workspace with kind, title, path and snippet.
- [x] **AC6** `notebook_format` returns a short description and a JSON Schema of request, flow and env notebooks taken from `packages/format`, so the AI can write valid ones.

## Implementation notes

- Results are JSON text content; large notebooks are returned whole up to the route's size limit.

## Required tests

- `apps/server/test/mcp-read.test.ts`: each tool for a viewer token; an env notebook with a secret never contains its value (AC1–AC6)
