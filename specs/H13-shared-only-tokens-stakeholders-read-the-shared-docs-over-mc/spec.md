---
id: H13
title: Shared-only tokens — stakeholders read the shared docs over MCP
status: approved
---
# H13 — Shared-only tokens — stakeholders read the shared docs over MCP

Let a stakeholder read, from their own AI tool, exactly the docs a workspace shares with them. Today an API token needs a workspace role and its MCP tools read the whole workspace, so the only way to give a stakeholder MCP is to make them a member who also sees notebooks and can run requests.

**Done when:** a user who is only in the group "Partners" creates a shared-only token on SCR-ACCOUNT-TOKENS, adds it to their AI tool, and `guide_tree`, `read_guide`, `search`, `list_api_reference` and `read_api_page` answer only what is shared with Partners; every other page answers "not found"; and nothing can be written or run with the token.

The behaviour is in [UC-001](../../docs/domain/UC-001-read-shared-docs-with-an-ai-tool.md); the technical design is in [design.md](design.md).

## Non-functional requirements

- **No leaks:** H5's rule holds over MCP: a hidden page never shows as a title, folder, count, search hit or "did you mean" word.
- **Existing tokens:** viewer, editor and owner tokens behave exactly as before.
- **Storage:** works on SQLite and Postgres. Design: [design.md](design.md).

## Items

- [H13.1](H13.1-shared-only-token-read-over-mcp.md) Shared-only token read over MCP
- [H13.2](H13.2-same-limits-on-the-http-api.md) Same limits on the HTTP API
- [H13.3](H13.3-create-a-shared-only-token-on-the-tokens-screen.md) Create a shared-only token on the tokens screen

## Out of scope

- Signing in to MCP with OAuth: an AI tool that can't send an Authorization header (some web chat connectors) can't connect yet.
- MCP for signed-out visitors, public pages included.
- One token for several workspaces: a stakeholder makes one per workspace.
- Expiry dates on tokens, and a screen where an owner sees other people's tokens.
- Reading or writing comments over MCP.

## Decisions

- 2026-12-30 · What do stakeholders read over MCP? → Only the part shared with them.
- 2026-12-30 · Which of the three parts are wanted? → All of them; this one comes first.
- 2026-12-30 · Who creates the token? → Assumed: the stakeholder, signed in with their own account, so removing them from the group is enough to stop it.
- 2026-12-30 · Can a member make a shared-only token too? → Assumed: yes; it reads what their groups and the public read, not what their role reads.
- 2026-12-30 · Does the token work on the HTTP API as well? → Assumed: yes, for reading the same docs; every other endpoint answers 403.
- 2026-12-30 · Is OAuth sign-in part of this? → Assumed: no; the AI tool must be able to send an Authorization header.
- 2026-12-30 · Approved by MACALLAN-BE-Duke
