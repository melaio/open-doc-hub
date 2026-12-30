---
id: US-H2.3
title: API Reference pages generated from OpenAPI
fr: FR-H2.2
persona: USER
priority: M
status: done
after: [US-H2.1, US-H2.2]
touches: [apps/server/src/routes/apiref.ts, apps/web/src/portal/apiref, packages/openapi/src/reference.ts, packages/openapi/src/markdown.ts, packages/openapi/src/samples.ts, packages/openapi/src/convert.ts, packages/openapi/src/index.ts, packages/openapi/test/reference.test.ts, packages/openapi/test/fixtures.ts, apps/server/src/storage/apiref.ts, apps/server/src/storage/openapi.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/test/apiref.test.ts, apps/server/test/roles.test.ts, apps/web/src/portal/ApiReference.tsx, apps/web/src/portal/portal.css, apps/web/src/App.tsx, apps/web/src/collections/ImportOpenApi.tsx, apps/web/src/collections/ImportOpenApi.test.tsx, apps/web/src/collections/api.ts, apps/web/e2e/apiref.spec.ts, specs/H2-docs-portal/reports/US-H2.3.md]
---
# US-H2.3 — API Reference pages generated from OpenAPI

> [H2](spec.md) · **FR-H2.2 API Reference** — browse every API of the hub by category and read each endpoint's reference, then try it.

## User story

As a developer using my company's APIs, I want a reference page for each API and each endpoint, grouped like the API itself, so that I can find what to call and try it without leaving the docs.

## Acceptance criteria

- [x] **AC1** The API picker lists the APIs of the user's workspaces grouped by category (the collection's `category`), each with its version; choosing one opens SCR-APIREF-OVERVIEW.
- [x] **AC2** SCR-APIREF-OVERVIEW shows the API's description, base URLs (servers), authentication and the sidebar tree: Overview, Authentication, Errors, then the tag groups and tags of US-H2.2/AC3 with endpoint counts, folded and unfolded.
- [x] **AC3** SCR-APIREF-ENDPOINT shows method and path, authorizations, path/query/header parameters, request body and each response with its schema, with required fields marked and `$ref` schemas expanded.
- [x] **AC4** Code samples (cURL, JavaScript, Python, Go) are generated from the operation with `{{baseUrl}}` and the example body; each has a copy button.
- [x] **AC5** Run in Beepost opens the endpoint's request in Beepost (Melaio) through the one-time melaio:// link of API-MELAIO-OPEN; a viewer can use it. (Until 2026-12-13: Try it ran it on the hub and opened SCR-RUN-RESULT, now retired.)
- [x] **AC6** Download OpenAPI (API-APIREF-SPEC) returns the stored document's bytes; the page footer shows its sync time.
- [x] **AC7** The page content (API-APIREF-GET) is built from the stored document, not from the notebooks, so a team's edits to a notebook never change the reference.

## Implementation notes

- Reuse the portal shell and outline of US-H2.1; the outline lists Parameters › Path / Query / Body and Responses.
- Render pages on the server from `packages/openapi` so the Markdown view (US-H2.4) and the search index (US-H2.5) read the same text.

## Required tests

- Vitest snapshots of the endpoint page for a fixture with `$ref`, `oneOf` and arrays (AC3, AC4)
- `apps/server/test/apiref.test.ts` (AC1, AC6, AC7)
- Playwright: open an endpoint, see its code panel, Run in Beepost gets a melaio:// link (AC2, AC5)

## Decisions

- 2026-12-02 · US-H2.3/AC1 nhóm các API theo "`category` của collection", nhưng collection hiện chưa có trường `category` nào (không có cột trong bảng `collections`, cũng không có trong file `.openapi.json` của US-H2.2). Lưu category ở đâu và ai đặt nó? → Trong .openapi.json
