---
id: US-H4.7
title: OpenAPI import tools
fr: FR-H4.3
persona: DEV
priority: S
status: done
after: [US-H4.4]
touches: [apps/server/src/mcp/tools/openapi.ts, apps/server/test/mcp-openapi.test.ts, apps/server/src/app.ts]
---
# US-H4.7 — OpenAPI import tools

> [H4](spec.md) · **FR-H4.3 Writing** — the AI imports and re-syncs an API the way an editor does.

## User story

As a developer, I want my assistant to import our OpenAPI document into a collection and re-sync it later, so that requests and API Reference stay current without the import screen.

## Acceptance criteria

- [x] **AC1** `openapi_preview` (API-OPENAPI-PREVIEW) takes a collection and `url` or `text` and returns the API name, version and the operations to add, change and remove.
- [x] **AC2** `openapi_apply` (API-OPENAPI-APPLY) applies the same document with the operation keys to remove; without a `remove` list nothing is removed.
- [x] **AC3** A re-sync keeps the docs and tests written in the notebooks, as US-H2.2 does.
- [x] **AC4** A `url` goes through the SSRF allowlist and the 10 MB limit (H2 NFR).

## Required tests

- `apps/server/test/mcp-openapi.test.ts` (AC1–AC4)
