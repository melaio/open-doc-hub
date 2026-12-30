# Report — US-H4.1 MCP endpoint and token auth

## What changed

- `apps/server/src/mcp/tools.ts` (new): `tool()`, the format every MCP tool is declared in. It refuses, at start-up, a tool whose endpoint an API token can't call, whose description doesn't name its `API-…` ID, or that is audited and has no target. It adds an optional `workspace` argument to every tool.
- `apps/server/src/mcp/server.ts` (new): one MCP server per request, with `tools/list`, `tools/call`, the error mapping and the audit line.
- `apps/server/src/routes/mcp.ts` (new): API-MCP-ENDPOINT, `POST`, `GET` and `DELETE /mcp`.
- `apps/server/src/auth/roles.ts`: the API-MCP-ENDPOINT row (`user`), and `tokenMay()`, the `ACCESS` check for a token that the list and the calls share.
- `apps/server/src/app.ts`, `config.ts`, `.env.example`: `HUB_MCP`, and the `mcpTools` option the tests use.
- `apps/server/package.json`: `@modelcontextprotocol/sdk` and `zod` (the range `packages/format` already has).

## Choices

- **Stateless**, as the story's notes allow: each POST gets a fresh server and one JSON answer. `GET` and `DELETE` answer 405, as the SDK's own stateless example does; the SDK's client expects that answer.
- **Every 404 reads "not found"**, whatever the store's message was (AC4). Other errors keep their message, status and details, such as a conflict's version.
- **Refused calls are audited too**, with their status. The workspace logged is the token's; the target is left out when the arguments were never read.

## Outside touches

- `apps/server/src/main.ts`: passes `HUB_MCP` from the config to the app (AC7).
- `pnpm-lock.yaml`: the lock entries of the two new dependencies, written by `pnpm install` (AC1).

## Quick gate

Run on 2026-12-15, after `pnpm install` added `@modelcontextprotocol/sdk` 1.32.2 and `zod` 3.25.76:

- `pnpm --filter @beepost-hub/server typecheck`: passed, no errors (sources and tests).
- `pnpm --filter @beepost-hub/server build`: passed, `dist/main.mjs` written.
- Lint: the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are in `apps/server/test/mcp.test.ts` unless another file is named. They typecheck; Verify runs them.

- **AC1** "US-H4.1/AC1": `initialize` returns `beepost-hub` and the package's version; the SDK's own client connects over HTTP, lists the tools and calls one; a notification gets 202, `GET` and `DELETE` get 405.
- **AC2** "US-H4.1/AC2": 401 for no token, a wrong token, Basic auth, and a session with or without its CSRF token; also the API-MCP-ENDPOINT row of `roles.test.ts`.
- **AC3** "US-H4.1/AC3": the exact tool list for viewer, editor and owner tokens; a viewer sees no write, delete or import tool.
- **AC4** "US-H4.1/AC4": 403 above the role; one identical error for another workspace, a missing one, a missing collection and a missing file; no tools after the user leaves the workspace.
- **AC5** "US-H4.1/AC5": a HubError's message, status and details; "internal error" for anything else, with the message and stack only in the log.
- **AC6** "US-H4.1/AC6": one line each for import, run, OpenAPI import and delete, none for a read; neither an argument value nor the token is in the log.
- **AC7** "US-H4.1/AC7": with `HUB_MCP=off` no `/mcp` route exists and all three methods answer 404, with a web build served too.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/mcp.test.ts` — US-H4.1/AC1, US-H4.1/AC2, US-H4.1/AC3, US-H4.1/AC4, US-H4.1/AC5, US-H4.1/AC6, US-H4.1/AC7
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H4.1/AC2

## Left out and follow-ups

- The hub lists no tools of its own until US-H4.2; the tests use sample tools that wrap real `API-…` IDs.
- `mcp` is not a reserved site slug: the home page of a public site named `mcp` is hidden while MCP is on. Reserving it changes the slug rules of US-H5.5.
- `/mcp` keeps the app's body limit (`HUB_MAX_NOTEBOOK_BYTES`, 2 MB). US-H4.7 needs more for OpenAPI text of up to 10 MB, and US-H4.4 a little more for a notebook at the limit, since JSON escaping makes it longer.
- `HUB_MCP` is not in README's table of variables yet; US-H4.8 writes the README's MCP section.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 11:52: a batch of 3 built stories (US-H4.1, US-H4.2, US-H4.3), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp.test.ts` pass · exit 0 · 3s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp.test.ts` pass · exit 0 · 3s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 6.3s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp.test.ts` pass · exit 0 · 3s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp.test.ts` pass · exit 0 · 3s
- **AC5** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp.test.ts` pass · exit 0 · 3s
- **AC6** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp.test.ts` pass · exit 0 · 3s
- **AC7** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp.test.ts` pass · exit 0 · 3s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/mcp.test.ts` — pass · exit 0 · 3s · proves US-H4.1/AC1, US-H4.1/AC2, US-H4.1/AC3, US-H4.1/AC4, US-H4.1/AC5, US-H4.1/AC6, US-H4.1/AC7

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/mcp.test.ts (20 tests) 762ms

 Test Files  1 passed (1)
      Tests  20 passed (20)
   Start at  11:52:38
   Duration  2.42s (transform 267ms, setup 0ms, collect 1.46s, tests 762ms, environment 0ms, prepare 41ms)
```

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 6.3s · proves US-H4.1/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (430 tests) 4375ms

 Test Files  1 passed (1)
      Tests  430 passed (430)
   Start at  11:52:41
   Duration  5.71s (transform 266ms, setup 0ms, collect 1.10s, tests 4.38s, environment 0ms, prepare 79ms)
```
