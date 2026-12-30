---
id: H4
title: MCP server — AI tools write guides, requests and flows
status: approved
after: [H1, H2, H3]
owner: duke
---
# H4 — MCP server: AI tools write guides, requests and flows

Goal: an AI assistant (Claude Code, Claude Desktop, Cursor, any MCP client) works on a hub through the Model Context Protocol: it reads a workspace's collections, notebooks, guides and API Reference, writes Markdown guides and request, flow and env notebooks, runs them through the server runner, imports OpenAPI documents and deletes to the trash — always as the user whose API token it holds, with that token's role, and never seeing a secret value.

**Done when:** a user creates an editor API token on SCR-ACCOUNT-TOKENS, adds the hub to Claude Code with `beepost mcp`, asks it to "import our openapi.yaml, write a getting-started guide and a login flow, then run it", and gets a collection, a guide and a flow notebook that a teammate opens in the web UI and in Melaio as plain notebook files, a run result with secrets masked, and a 409 instead of an overwrite when the teammate had edited the same file meanwhile.

## Functional requirements

### FR-H4.1 Connecting
- [US-H4.1](US-H4.1-mcp-endpoint-and-auth.md) (M) — Streamable HTTP endpoint `/mcp` (API-MCP-ENDPOINT), API token auth, tools filtered by the token's role
- [US-H4.8](US-H4.8-cli-stdio-bridge-and-setup.md) (S) — `beepost mcp` stdio bridge in the CLI and the client setup docs

### FR-H4.2 Reading
- [US-H4.2](US-H4.2-read-tools.md) (M) — list and read collections, notebooks, guides, API Reference, and search

### FR-H4.3 Writing
- [US-H4.3](US-H4.3-guide-tools.md) (M) — create and edit guides and the doc cells of notebooks
- [US-H4.4](US-H4.4-notebook-tools.md) (M) — create collections; create and edit request, flow and env notebooks
- [US-H4.6](US-H4.6-delete-to-trash.md) (M) — delete notebooks and guides to the trash
- [US-H4.7](US-H4.7-openapi-tools.md) (S) — preview and apply an OpenAPI import

### FR-H4.4 Running
- [US-H4.5](US-H4.5-run-tool.md) (M) — run a request or flow notebook on the server runner

## Non-functional requirements

- **Permissions:** a tool call is checked exactly as the API route it wraps (the ACCESS row of its `API-…` ID in `apps/server/src/auth/roles.ts`), with the token's workspace and role; tools above the role are not listed; a workspace, collection or file outside the token's workspace answers "not found", never a count or a name (H2 NFR).
- **Secrets:** no tool returns a secret value, sets one or reveals one; env notebooks come back with secret variables as `{ name, secret: true, set }` (`infoOf`); run output is masked as in US-H1.5.
- **No blind overwrite:** every edit carries the `version` the AI read (If-Match); a changed file gives a tool error with the new version, and a create of an existing file fails. Saves record the token's user as last editor.
- **Same code path:** tools call the same `HubStore`, guide, OpenAPI and runner services as the HTTP routes — no second data store, no duplicated validation; notebooks stay plain Melaio files (H2 compatibility).
- **Safety:** the same body limits as the wrapped routes; URL fetches and runs go through the SSRF allowlist of US-H1.5; Markdown written by AI is stored as is and rendered sanitized (US-H1.6).
- **Audit:** each write, delete, run and import tool call is logged with user, token id, tool, workspace and target path, never with argument values.
- **Correlation IDs:** every new endpoint and screen follows AGENTS.md; each tool's description names the `API-…` ID it wraps.

## Out of scope

- Creating, renaming, transferring or deleting a workspace, and managing members, users or tokens from MCP: API tokens reach one workspace, and these stay session-only.
- Setting, revealing or deleting secret values from MCP: people set them on SCR-ENV (US-H3.5).
- Drafts or a review queue for AI edits: writes save directly, protected by If-Match and the trash.
- MCP prompts, resource subscriptions and sampling: the server offers tools only.
- OAuth for MCP clients: bearer API tokens only.

## Decisions

- 2026-12-14 · Which transport? → Both: Streamable HTTP `/mcp` on the server, and `beepost mcp` in the CLI as a stdio bridge to it; tool logic lives only on the server.
- 2026-12-14 · Do AI writes save directly or as drafts? → Directly, with If-Match and editor role; deletes go to the trash.
- 2026-12-14 · Which tools beyond read, write docs/notebooks and run? → Delete notebooks and guides, create collections and workspaces, OpenAPI import/sync.
- 2026-12-14 · Which SDK? → Assumed: `@modelcontextprotocol/sdk` (TypeScript), with zod input schemas.
- 2026-12-14 · Create workspaces from MCP? → Assumed: not in H4 — an API token is bound to one workspace and API-WORKSPACE-CREATE is session-only (H1/H3); create_collection is included. An account-wide token would be a separate change to the auth model.
- 2026-12-14 · One MCP connection reaches how many workspaces? → Assumed: one, the token's; a user adds one server entry per workspace.
- 2026-12-14 · What does deleting a notebook or guide do? → Assumed: moves it to the H3 trash (new item kinds), for MCP and for API-NOTEBOOK-DELETE alike, restorable for `HUB_TRASH_DAYS`.
- 2026-12-14 · Can MCP be turned off? → Assumed: `HUB_MCP=off` removes `/mcp`; on by default.
- 2026-12-15 · Approved by MACALLAN-BE-Duke · spec_hash 6d667d78cdf3
