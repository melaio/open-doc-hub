---
id: US-H4.3
title: Guide and doc cell tools
fr: FR-H4.3
persona: DEV
priority: M
status: done
after: [US-H4.2]
touches: [apps/server/src/mcp/tools/guides.ts, apps/server/test/mcp-guides.test.ts, apps/server/src/app.ts, apps/server/src/auth/hook.ts, apps/server/src/auth/envsetup.ts, packages/format/src/notebook.ts]
---
# US-H4.3 — Guide and doc cell tools

> [H4](spec.md) · **FR-H4.3 Writing** — the AI writes the docs.

## User story

As a developer, I want my assistant to write and update our guides and the doc cells of notebooks, so that docs stay in step with the API.

## Acceptance criteria

- [x] **AC1** `create_guide` (API-GUIDE-SAVE with If-None-Match `*`) writes a new Markdown guide at a path in a group; an existing path returns a tool error "already exists".
- [x] **AC2** `update_guide` (API-GUIDE-SAVE) needs the `version` from `read_guide`; a changed guide returns a tool error with the current version and no write.
- [x] **AC3** `edit_notebook_doc` (API-NOTEBOOK-SAVE) replaces the Markdown of one doc cell by its index with `editDocInNotebookText`, keeping every other byte of the file, and needs the notebook's `version`.
- [x] **AC4** A saved guide or doc is searchable within 2 s and shows the token's user as last editor.
- [x] **AC5** A viewer token gets no guide-writing tool in `tools/list`, and a call by name is refused with "forbidden".

## Required tests

- `apps/server/test/mcp-guides.test.ts` (AC1–AC5)
