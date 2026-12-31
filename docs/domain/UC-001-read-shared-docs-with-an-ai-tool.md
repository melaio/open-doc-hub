---
id: UC-001
name: Read shared docs with an AI tool
scope: [apps/server/src/mcp/server.ts, apps/server/src/mcp/tools/read.ts, apps/web/src/screens/AccountTokens.tsx]
serves: [BR-001]
---
# UC-001 — Read shared docs with an AI tool

## Intent
- Actor: Group reader
- Trigger: they want their AI tool to answer from the docs a workspace shares with them
- Goal: the AI tool reads what they may read, and nothing else

## Preconditions
- They have a hub account, and a workspace shares docs with one of their groups or with the public.

## Main flow
1. The reader creates a shared-only token for the workspace and is shown it once, with the MCP address and how to connect.
2. They add both to their AI tool.
3. The AI tool lists, searches and reads the shared guides and API pages.

## Alternative flows
1a. A workspace member or an org admin creates a shared-only token: it reads what the audiences share with their groups and the public, not what their role would let them read.

## Exceptions
E1. The AI tool asks for a page that isn't shared: it gets the same "not found" as for a page that doesn't exist.
E2. Nothing is shared with the reader any more: the next call finds no tools and answers "not found"; sharing again makes the same token work.
E3. The token is used to write, comment, run a request, or read notebooks, environments or members: it is refused and nothing changes.
E4. The reader asks for a token of a workspace that shares nothing with them, or for more than shared-only without being a member: no token is made.

## Postconditions
- The workspace's content, comments and members are unchanged.

## Business rules
- **RULE-01** A shared-only token reads a page only when the page's effective audience names one of its user's groups, or is public while the hub publishes public docs.
- **RULE-02** A shared-only token never writes or runs anything, whatever role its user has.
- **RULE-03** What a shared-only token reads is decided at each call, from the audiences and groups as they are then.
- **RULE-04** Tokens with the viewer, editor or owner role read and write as they did before shared-only tokens.

## Acceptance criteria
- **AC1** (main, RULE-01) **Given** a user only in Partners and a workspace that shares one folder and one API with Partners **When** their AI tool lists the guides and the APIs **Then** it gets only that folder's pages and that API
- **AC2** (main, RULE-01) **Given** the same user **When** their AI tool searches a word that is in a shared page and in a hidden one **Then** the hits, the total and the suggested word come from the shared page only
- **AC3** (1a, RULE-01) **Given** an owner of the workspace who is in no group **When** they use a shared-only token **Then** it reads only the public pages, and none while public docs are off
- **AC4** (E1) **Given** a hidden page and a path that doesn't exist **When** the AI tool reads each one **Then** both answers are the same "not found"
- **AC5** (E2, RULE-03) **Given** a working shared-only token **When** its user is removed from the group **Then** the next call has no tools and answers "not found", and it works again once they are back
- **AC6** (E3, RULE-02) **Given** a shared-only token of an editor **When** it calls a tool that writes, runs or reads notebooks **Then** the call is refused, the tool is not in the list and nothing changes
- **AC7** (E3, RULE-02) **Given** a shared-only token **When** it is used on the HTTP API to comment, count a view, list groups or read members **Then** each answers 403 and nothing changes
- **AC8** (main, RULE-01) **Given** a shared-only token **When** it reads guides, API pages, search and llms.txt on the HTTP API **Then** it gets the same pages as over MCP
- **AC9** (E4) **Given** a user in no group **When** they ask for a shared-only token of a workspace with nothing shared or public **Then** they get the "not found" of a missing workspace; a group reader who asks for a viewer token is refused; no token is made
- **AC10** (main) **Given** a group reader on SCR-ACCOUNT-TOKENS **When** they pick the workspace **Then** "Shared docs only" is the one kind offered, and the new token is shown once with the MCP address and a setup to copy
- **AC11** (1a) **Given** a workspace member on SCR-ACCOUNT-TOKENS **When** they pick the workspace **Then** they can choose "Shared docs only" beside the roles they may give, and the list shows which kind each token is
- **AC12** (RULE-04) **Given** viewer, editor and owner tokens **When** they list and call the MCP tools **Then** the tools and their answers are the same as before
