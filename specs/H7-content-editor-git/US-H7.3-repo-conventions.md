---
id: US-H7.3
title: Read guides by the Open Docs Folder standard
fr: FR-H7.2
persona: USER
priority: M
status: done
after: [US-H8.4]
touches: [packages/odf/src/index.ts, apps/server/package.json, apps/server/src/storage/guides.ts, apps/server/src/storage/paths.ts, apps/server/src/search/index.ts, apps/server/test/guides.test.ts, packages/odf/src/read.ts, packages/odf/src/browser.ts, apps/server/src/storage/slugs.ts, apps/server/src/storage/audience.ts, apps/server/src/routes/guides.ts, apps/server/src/routes/markdown.ts, apps/server/src/auth/roles.ts, apps/server/test/roles.test.ts, apps/server/test/group-readers.test.ts, apps/server/test/slugs.test.ts, apps/server/test/mcp-read.test.ts, apps/server/test/mcp-guides.test.ts, apps/web/src/portal/api.ts, apps/web/src/portal/markdown.ts, apps/web/src/portal/useGuideLinks.ts, apps/web/src/portal/GuideDetail.tsx, apps/web/src/portal/SideTree.tsx, apps/web/src/portal/portal.css, apps/web/src/manage/ContentTree.tsx, apps/web/src/manage/ContentScreen.tsx, apps/web/src/public/PublicDocs.tsx, apps/web/src/portal/GuideDetail.test.tsx, apps/web/src/manage/ContentScreen.test.tsx]
---
# US-H7.3 — Read guides by the Open Docs Folder standard

> [H7](spec.md) · **FR-H7.2 Reading a Markdown repo** — a repo works as it is, no hub frontmatter needed.

## User story

As a team that keeps docs as Markdown in a repo, I want the hub to show them as they are, so that we load our repo in one go without rewriting it.

## Acceptance criteria

- [x] **AC1** The guides folder is read with `packages/odf` (ODF v1, H8): for every ODF conformance case copied in as a guides folder, API-GUIDE-TREE lists the same pages and groups, in the same order, with the same titles and slugs as the case's `expected.json`.
- [x] **AC2** A page with no `title` frontmatter is titled by its first `# ` heading, else its humanized file name; a number prefix (`01-intro.md`, `2_setup.md`, `10 Advanced/`) orders and is dropped from the shown title and the URL slug; frontmatter `order` still wins.
- [x] **AC3** `index.md`, else `README.md`, in a folder is that folder's page (shown on the group) and gives the group its title and order; at the root it is the workspace's first page.
- [x] **AC4** File and folder names with spaces, capitals or non-ASCII letters (`Getting Started.md`, `Hướng dẫn/`) are listed and opened; dot files and folders, `node_modules`, and files that are not `.md`/`.markdown` are not pages.
- [x] **AC5** Relative links between pages (`../setup.md#install`) and `api:` links open the target `resolveLink` gives, in the portal and the editor preview.
- [x] **AC6** A guides folder written for H2 (frontmatter titles, `_group.md` read as ODF's legacy alias) shows exactly as before.

## Implementation notes

- `walk()` in `storage/guides.ts` keeps its `isName` check for workspaces and collections only; guide paths get their own check (no `..`, no NUL, no leading dot) built on `inside()`.
- The URL slug of a page is ODF's slug (lower-case, prefix dropped, unique within its folder); H5 slugs and redirects in the database still override it; the file name is not changed.

## Required tests

- `apps/server/test/guides.test.ts` (AC1–AC6)

## Decisions

- 2026-12-17 · AC5 says an `api:` link opens the target ODF's `resolveLink` gives: an operation in an OpenAPI file inside the guides folder. The hub has no page for such a file: API Reference pages come from OpenAPI documents imported into a collection, and today's `api:` links look there (US-H2.1). What should an `api:` link open? → Workspace first
- 2026-12-17 · ODF says a link without its extension, like `[Install](install)` or `../setup`, leads to nothing. In today's guides the browser opens such a link, because page URLs have no `.md`. What should the hub do with a link that `resolveLink` can't resolve? → Keep old links working
- 2026-12-17 · AC4 names `.markdown`, but ODF v1 (rule 1.2) only knows `.md`. What is a `.markdown` file? → Follow ODF: not a page
- 2026-12-17 · When only an OpenAPI file inside the guides folder has an `api:` link's operation, the hub has no page for it. What does the link show? → Text plus where it is: plain text, and editors see a note that names the file and says to import it into a collection
- 2026-12-17 · AC6 says an H2 folder shows exactly as before, but ODF (cases 02 and 12, so AC1) reads two things differently: a title that isn't valid YAML, like `title: API: overview`, is ignored with the page's `order`; and pages without `order` whose file names start with a number sort by it. → Accepted: ODF wins in both cases
- 2026-12-17 · AC4 says files that are not `.md`/`.markdown` are not pages, but ODF v1 (rule 1.2) only knows `.md`; a `.markdown` file is an asset there. What should the hub do with `notes.markdown`? → Follow ODF: not a page
- 2026-12-17 · Your decision for `api:` links is "Workspace first". When no workspace endpoint matches but an OpenAPI file inside the guides folder has the operation, the hub has no page to open for it. What should the link show? → Text plus where it is
- 2026-12-17 · AC6 says an H2 guides folder "shows exactly as before". Valid H2 folders do, and the tests pass. Two cases differ because ODF requires it: (1) a title that isn't valid YAML, like `title: API: overview`, is ignored, so the page takes its first heading or file name and loses its `order`; (2) pages without `order` whose file names start with a number (`01-…`) now sort by that number, before the title. How should AC6 be settled? → Accept, record it
