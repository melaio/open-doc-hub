---
id: US-H2.2
title: Import and re-sync an OpenAPI document into a collection
fr: FR-H2.2
persona: USER
priority: M
status: done
after: []
touches: [packages/openapi, apps/server/src/routes/openapi.ts, apps/web/src/collections, apps/server/src/storage/openapi.ts, apps/server/src/storage/store.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/package.json, apps/server/test/openapi-sync.test.ts, apps/server/test/roles.test.ts, apps/web/src/App.tsx, apps/web/src/screens/CollectionDetail.tsx, Dockerfile, .github/workflows/ci.yml, pnpm-lock.yaml]
---
# US-H2.2 — Import and re-sync an OpenAPI document into a collection

> [H2](spec.md) · **FR-H2.2 API Reference** — turn an OpenAPI/Swagger document into a collection of request notebooks in nested folders, and keep it in sync.

## User story

As an API owner, I want to import my OpenAPI document and re-import it when the API changes, so that my team's collection and reference follow the API without me rewriting requests by hand.

## Acceptance criteria

- [x] **AC1** SCR-COLLECTION-IMPORT-OPENAPI accepts OpenAPI 3.0, 3.1 and Swagger 2.0, as JSON or YAML, from a URL, an uploaded file or pasted text; a URL is fetched by the hub through the SSRF allowlist.
- [x] **AC2** The preview (API-OPENAPI-PREVIEW) shows the API's name, version, operation and server counts, then every operation as new, changed, removed or unchanged compared with the collection; nothing is written yet.
- [x] **AC3** Applying (API-OPENAPI-APPLY) creates one request notebook per operation in folders built from `x-tagGroups` → tags → sub-tags (a tag `Payments/Refunds` nests `Refunds` under `Payments`); an operation without a tag goes to `Other`.
- [x] **AC4** On a re-import, a changed operation updates only the `beepost` cell (method, URL, parameters, body example); the Markdown and test cells the team wrote stay byte-identical.
- [x] **AC5** A removed operation is deleted only when the user ticks it in the preview; otherwise its notebook is kept and marked "not in the API".
- [x] **AC6** The document is stored unchanged as `<w>/<c>/openapi.yaml` (or `.json`) and the collection records its source URL and sync time; an invalid document returns 422 with the parser's path and message, and nothing is written.
- [x] **AC7** Only workspace editors and owners can preview or apply; a viewer gets 403.

## Implementation notes

- `packages/openapi`: parse and dereference (e.g. `@apidevtools/swagger-parser`), convert Swagger 2.0 to the 3.x shape, map operations to notebooks with `packages/format` so files stay Melaio-compatible.
- A request notebook keeps its operation's `operationId` (or `METHOD path`) in its metadata, which is how re-imports match it.
- Collections gain nested folders: `<w>/<c>/<folder>/<sub>/<file>.json`; US-H1.2's start-up scan walks them.

## Required tests

- `packages/openapi/test/convert.test.ts` with Swagger 2.0, OpenAPI 3.0 and 3.1 fixtures (AC1, AC3)
- `apps/server/test/openapi-sync.test.ts`: import, edit a doc cell, re-import a changed spec, compare bytes (AC2, AC4, AC5, AC6, AC7)
