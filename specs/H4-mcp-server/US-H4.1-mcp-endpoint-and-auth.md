---
id: US-H4.1
title: MCP endpoint and token auth
fr: FR-H4.1
persona: DEV
priority: M
status: done
after: []
touches: [apps/server/src/mcp/server.ts, apps/server/src/mcp/tools.ts, apps/server/src/routes/mcp.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/src/config.ts, apps/server/package.json, apps/server/test/mcp.test.ts, apps/server/test/roles.test.ts, .env.example, apps/server/src/main.ts, pnpm-lock.yaml]
---
# US-H4.1 — MCP endpoint and token auth

> [H4](spec.md) · **FR-H4.1 Connecting** — one MCP server inside the hub, reached over Streamable HTTP.

## User story

As a developer, I want to point my AI assistant at `https://hub/mcp` with an API token, so that it works on my workspace with exactly the rights that token has.

## Acceptance criteria

- [x] **AC1** `POST /mcp` (API-MCP-ENDPOINT, ACCESS `user`) speaks MCP Streamable HTTP through `@modelcontextprotocol/sdk`: `initialize` returns the server name `beepost-hub` and its version; `GET /mcp` and `DELETE /mcp` follow the SDK's session handling.
- [x] **AC2** A request without a valid `Authorization: Bearer` API token gets 401; a session cookie alone is not accepted.
- [x] **AC3** `tools/list` returns only the tools whose wrapped `API-…` ID the token's role allows: a viewer token sees no write, delete or import tool.
- [x] **AC4** A tool call is checked with the same ACCESS table as its route; a call naming another workspace, or a collection or file that doesn't exist in the token's workspace, returns the same tool error "not found".
- [x] **AC5** A `HubError` becomes an MCP tool result with `isError: true` and its message and status; no stack trace reaches the client.
- [x] **AC6** Each write, delete, run and import call writes one audit log line with user, token id, tool, workspace and target, without argument values.
- [x] **AC7** With `HUB_MCP=off` `/mcp` answers 404 and is not registered.

## Implementation notes

- A tool registry `apps/server/src/mcp/tools.ts`: each tool declares `name`, description (naming its `API-…`), zod input schema, `apiId` and handler; AC3 and AC4 read `ACCESS[apiId]`.
- Stateless mode (no server-side MCP session store) is fine for a single container.

## Required tests

- `apps/server/test/mcp.test.ts`: initialize, 401, tools/list per role, cross-workspace not found, error mapping, `HUB_MCP=off` (AC1–AC7)
- `apps/server/test/roles.test.ts`: row for API-MCP-ENDPOINT
