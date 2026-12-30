---
id: US-H2.1
title: Guides and the docs portal shell
fr: FR-H2.1
persona: USER
priority: M
status: done
after: []
touches: [apps/server/src/storage/guides.ts, apps/server/src/routes/guides.ts, apps/web/src/portal, apps/server/test/guides.test.ts, packages/format/src/slug.ts, packages/format/src/index.ts, packages/format/test/slug.test.ts, apps/server/src/storage/paths.ts, apps/server/src/storage/store.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/test/roles.test.ts, apps/web/src/Markdown.tsx, apps/web/src/App.tsx, apps/web/src/WorkspaceNav.tsx, apps/web/e2e/guides.spec.ts]
---
# US-H2.1 — Guides and the docs portal shell

> [H2](spec.md) · **FR-H2.1 Guides** — hand-written Markdown pages in nested groups, inside the portal layout every docs page shares.

## User story

As a team member, I want to write and read guides next to my team's API docs, grouped in sections I can nest, so that how-tos and tutorials live in the same place as the reference.

## Acceptance criteria

- [x] **AC1** A guide is a Markdown file `$HUB_DATA_DIR/<w>/guides/<folder…>/<slug>.md` with frontmatter `title` and optional `order`; folders become sidebar groups, nested to any depth, sorted by `order` then title.
- [x] **AC2** SCR-GUIDE-DETAIL shows the top tabs (Guides · API Reference; Collections removed 2026-12-13, see H2 Decisions), the sidebar tree with the current page highlighted and its groups unfolded, the rendered page and the On this page outline.
- [x] **AC3** The On this page outline lists the page's h2 and h3 headings (h3 indented), highlights the heading being read while scrolling, stays visible (sticky), shows reading progress, and ends with Back to top, Edit this page and the last editor with the date.
- [x] **AC4** Every heading has a stable anchor (`#install`, `#install-with-npm`); opening a URL with that anchor scrolls to it.
- [x] **AC5** An editor edits a guide in place and saves it (API-GUIDE-SAVE) with the version check of US-H1.2/AC5 (409 on conflict); a viewer sees no Edit button and API-GUIDE-SAVE answers 403.
- [x] **AC6** Reading a guide (API-GUIDE-GET) and the tree (API-GUIDE-TREE) return only guides of workspaces the user belongs to.
- [x] **AC7** A link `[Create a cart](api:POST /v1/carts)` in a guide opens that endpoint's API Reference page; an unknown endpoint renders as plain text with a warning shown to editors only.

## Implementation notes

- Reuse the sanitising Markdown renderer of US-H1.6; headings get ids with a slug function shared with the search index (US-H2.5).
- The portal shell (top bar, sidebar tree, outline) is one layout component used by guides and API Reference pages.

## Required tests

- `apps/server/test/guides.test.ts` (AC1, AC5, AC6)
- Vitest + Testing Library for the outline and anchors (AC3, AC4, AC7)
- Playwright: open a guide, scroll, check the highlighted outline item (AC2, AC3)

## Decisions

- 2026-12-02 · US-H2.1/AC7 yêu cầu link `api:POST /v1/carts` mở trang API Reference của endpoint đó, nhưng trang API Reference (SCR-APIREF-ENDPOINT) do US-H2.3 làm và story đó chạy SAU US-H2.1 (after: [US-H2.1, US-H2.2]). Hiện chưa có OpenAPI nào được lưu. Tôi xử lý AC7 thế nào? → Index từ request notebooks
- 2026-12-02 · US-H2.1 stores guides in <w>/guides/, so I reserved the collection name "guides": API-COLLECTION-CREATE answers 409 for it, and the start-up scan doesn't take that folder for a collection. Keep this change to the public API? → Keep it
