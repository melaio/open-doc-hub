# Report — US-H4.7 OpenAPI import tools

## What changed

- `apps/server/src/mcp/tools/openapi.ts` (new): `openapi_preview` (API-OPENAPI-PREVIEW) and `openapi_apply` (API-OPENAPI-APPLY), over the `OpenApiSync` service of the HTTP routes.
- `apps/server/src/app.ts`: `/mcp` serves the tools.
- `apps/server/test/mcp-openapi.test.ts` (new): AC1–AC4, called with API tokens.

## Choices

- **`text` stays under the `/mcp` limit** (asked, 2026-12-15): `/mcp` keeps 2 MB (`HUB_MAX_NOTEBOOK_BYTES`), so a bigger document sent as `text` answers 413 and goes by `url`, up to 10 MB. This differs from the spec NFR "the same body limits as the wrapped routes".
- **Preview lists what changes**: operations with state `new`, `changed` or `removed`. Unchanged ones are only in `counts`, so a large API doesn't fill the assistant's context.
- **`remove` deletes for good**, not to the trash, as the import screen does (US-H2.2; US-H4.6 left it so). The tool's description says it and tells the assistant to ask the user first. A key that isn't a removed operation is ignored, as on the route.
- **One `OpenApiSync`** for the routes and the tools: its lock keeps two imports into the same collection apart.
- **Category**: the tool doesn't take the route's `category`, which no criterion asks for; a re-sync keeps the one the collection has.

## Outside touches

- `apps/server/src/app.ts`: gives the tools to `/mcp`; without it no client sees them (AC1–AC4).

## Quick gate

Run on 2026-12-15:

- `pnpm --filter @beepost-hub/server typecheck`: passed (exit 0, no errors), tests included.
- `pnpm --filter @beepost-hub/server build`: passed (exit 0).
- Lint: the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are in `apps/server/test/mcp-openapi.test.ts`. They have not been run yet; Verify runs them.

- **AC1** "US-H4.7/AC1": name, version and new operations from text and from a url; new, changed and removed ones against an imported collection; nothing written; bad calls refused.
- **AC2** "US-H4.7/AC2": the notebooks written and found by search; nothing removed without a `remove` list; only the named operation that left the document removed with one.
- **AC3** "US-H4.7/AC3": a notebook's added docs and test are unchanged after a re-sync that changes its request.
- **AC4** "US-H4.7/AC4": private, metadata and public addresses and a redirect are blocked; a 10 MB document is read and one byte more is a 413.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/mcp-openapi.test.ts` — US-H4.7/AC1, US-H4.7/AC2, US-H4.7/AC3, US-H4.7/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/openapi-sync.test.ts` — US-H4.7/AC3

The second command checks that the routes still import and re-sync as US-H2.2 asks, now that they share their service with the tools.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 12:26: a batch of 2 built stories (US-H4.7, US-H4.8), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-openapi.test.ts` pass · exit 0 · 4s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-openapi.test.ts` pass · exit 0 · 4s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-openapi.test.ts` pass · exit 0 · 4s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/openapi-sync.test.ts` pass · exit 0 · 3s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-openapi.test.ts` pass · exit 0 · 4s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/mcp-openapi.test.ts` — pass · exit 0 · 4s · proves US-H4.7/AC1, US-H4.7/AC2, US-H4.7/AC3, US-H4.7/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/mcp-openapi.test.ts (12 tests) 1731ms

 Test Files  1 passed (1)
      Tests  12 passed (12)
   Start at  12:26:48
   Duration  3.31s (transform 268ms, setup 0ms, collect 1.36s, tests 1.73s, environment 0ms, prepare 50ms)
```

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/openapi-sync.test.ts` — pass · exit 0 · 3s · proves US-H4.7/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/openapi-sync.test.ts (8 tests) 794ms

 Test Files  1 passed (1)
      Tests  8 passed (8)
   Start at  12:26:52
   Duration  2.50s (transform 284ms, setup 0ms, collect 1.47s, tests 794ms, environment 0ms, prepare 59ms)
```
