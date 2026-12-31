---
id: US-H7.2
title: Content tree and Markdown editor with preview
fr: FR-H7.1
persona: USER
priority: M
status: done
after: [US-H7.1, US-H8.5]
touches: [apps/web/src/manage/ContentScreen.tsx, apps/web/src/manage/ContentTree.tsx, apps/web/src/manage/MarkdownEditor.tsx, apps/web/src/manage/FrontmatterPanel.tsx, apps/web/src/portal/markdown.ts, apps/web/src/portal/api.ts, apps/server/src/routes/guides.ts, apps/server/src/storage/guides.ts, apps/server/src/auth/roles.ts, apps/server/test/guides.test.ts, apps/web/src/manage/ContentScreen.test.tsx, apps/web/src/manage/useUnsaved.ts, apps/web/src/App.tsx, apps/web/src/styles.css, apps/web/package.json, apps/server/package.json, apps/server/test/roles.test.ts, packages/odf/src/browser.ts, packages/odf/src/errors.ts, packages/odf/src/names.ts, packages/odf/src/write.ts, packages/odf/src/read.ts, packages/odf/src/index.ts, packages/odf/package.json, pnpm-lock.yaml, Dockerfile]
---
# US-H7.2 — Content tree and Markdown editor with preview

> [H7](spec.md) · **FR-H7.1 Admin shell and editor** — write a page and see it as readers will.

## User story

As an editor, I want a tree of the workspace's pages and a Markdown editor with a live preview, so that I write and organise the docs in the hub.

## Acceptance criteria

- [x] **AC1** SCR-MANAGE-CONTENT shows the guide tree (API-GUIDE-TREE) on the left of the centre and the selected page in a Markdown editor with a preview rendered by the portal's renderer (`portal/markdown.ts`), side by side or toggled.
- [x] **AC2** A frontmatter panel edits `title` and `order` through ODF's `setFrontmatter` (US-H8.5) and keeps every other frontmatter key and the body's bytes unchanged on save.
- [x] **AC3** Save calls API-GUIDE-SAVE with If-Match; a stale version shows "changed by <name>" with a reload or keep-mine choice; unsaved changes warn before leaving the page.
- [x] **AC4** New page and new folder create `<folder>/<slug>.md` (and `<folder>/index.md` for a folder, never `_group.md`) by ODF's `newPagePath`/`newFolderPath`; rename and drag to move use API-GUIDE-MOVE.
- [x] **AC5** Delete calls the new API-GUIDE-DELETE (editor), which removes the page or an empty folder and answers 404 for a missing one and 409 for a non-empty folder.
- [x] **AC6** A viewer opens the editor read-only with no save, create, move or delete; the same calls by a viewer answer 403.

## Implementation notes

- The block editor of Melaio's Docs space (ProseMirror) on the Markdown file, copied by `apps/web/scripts/port-docs-editor.mjs`; Write and Preview are toggled.
- A block nobody touched is written back byte for byte; an edited one is written as Markdown again. What the editor can't edit (HTML blocks, link definitions) keeps its source.
- Callouts, toggles, tabs and columns are not offered until the portal draws them (H16).

## Decisions

- 2026-12-17 · How does the web app get ODF's `setFrontmatter`, whose file imports Node modules? → Split `packages/odf/src/write.ts`; the Node-free part is exported as `@beepost-hub/odf/frontmatter`.
- 2026-12-17 · `newPagePath` and `newFolderPath` need the folder on disk: who calls them? → A new endpoint, API-GUIDE-CREATE (`POST /api/workspaces/:ws/guides`, editor).
- 2026-12-17 · API-GUIDE-DELETE exists since US-H4.6: what changes, and which folder is empty? → Pages keep `If-Match` and the trash. A folder with nothing but its own page (or a `_group.md`) is empty: its page goes to the trash and the folder is removed; anything else in it answers 409.

## Required tests

- `apps/server/test/guides.test.ts` (AC4, AC5, AC6 server side)
- `apps/web/src/manage/ContentScreen.test.tsx` (AC1–AC3, AC6)

## Decisions

- 2026-12-17 · US-H7.2/AC2 needs ODF's setFrontmatter in the browser, but packages/odf/src/write.ts (US-H8.5's file) also imports node:path, node:util and, through read.ts, node:fs, so the web build can't bundle it. How should the web app get it? → Split write.ts
- 2026-12-17 · US-H7.2/AC4 names new pages and folders with ODF's newPagePath/newFolderPath. These need the folder on disk, so only the server can call them, and no endpoint does today. May I add one? → Add API-GUIDE-CREATE
- 2026-12-17 · US-H7.2/AC5 calls API-GUIDE-DELETE new, but US-H4.6 already built it: it needs If-Match and moves a page to the trash. I would keep that for pages and add folders. A new folder always has an index.md, so which folder counts as empty? → Only its own page
- 2026-12-30 · Keep the plain-text editor (CodeMirror)? → No: SCR-MANAGE-CONTENT uses the editor of Melaio's Docs space. The files stay Markdown. A viewer sees the preview only (AC6).
