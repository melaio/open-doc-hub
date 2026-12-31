---
id: H15
title: Folder editors — each team edits its own service's docs
status: approved
---
# H15 — Folder editors — each team edits its own service's docs

Let an owner say which groups may edit a guide folder, so a workspace that holds the docs of very many services doesn't let every editor, or every editor's AI tool, change all of them. Today an editor can change any page of the workspace.

**Done when:** an owner limits `services/billing` to the group "Billing team"; an editor in that group edits it on the web and over MCP; an editor outside it still reads it, sees no Edit button there, is refused by the API and by the MCP tools, and edits every other folder as before.

The behaviour is in [UC-004](../../docs/domain/UC-004-limit-who-edits-a-folder.md); the technical design is in [design.md](design.md).

## Non-functional requirements

- **One check:** the web, the HTTP API and MCP go through the same check, so no route or tool can miss it.
- **Nothing changes by itself:** a folder with no limit is edited as today.
- **Storage:** works on SQLite and Postgres.
- **Correlation IDs:** new endpoints get IDs and rows in `ACCESS`. Design: [design.md](design.md).

## Items

- [H15.1](H15.1-editing-limited-to-a-folder-s-groups.md) Editing limited to a folder's groups
- [H15.2](H15.2-the-same-limit-on-mcp-moves-files-and-restores.md) The same limit on MCP, moves, files and restores
- [H15.3](H15.3-set-and-see-a-folder-s-editors-on-the-content-screen.md) Set and see a folder's editors on the content screen

## Out of scope

- Giving edit rights to someone who isn't an editor of the workspace: a group only narrows, it never adds.
- Limits on collections, notebooks, environments, runs or API documents.
- Rights in the git repository itself: a push from a laptop follows the git host's rules.
- Approval of a change before it is published.

## Decisions

- 2026-12-30 · Which of the three parts are wanted? → All of them; this one comes after H14.
- 2026-12-30 · Does a group give edit rights? → Assumed: no; it only narrows who among the workspace's editors may edit, so H5's rule that groups never give edit rights holds.
- 2026-12-30 · Which limit counts when folders are inside each other? → Assumed: the nearest one, as for audiences.
- 2026-12-30 · What if the only group of a folder is deleted? → Assumed: only owners edit it, so deleting a group never opens a folder.
- 2026-12-30 · Does the limit cover API documents and notebooks? → Assumed: no, guides only.
- 2026-12-30 · Does it stop a push made to the git repository? → Assumed: no; the git host's own rules do that.
- 2026-12-30 · Approved by MACALLAN-BE-Duke
