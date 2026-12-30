# Report — US-H7.3 Read guides by the Open Docs Folder standard

## What changed

- `apps/server/src/storage/guides.ts` reads the guides folder with `packages/odf`: titles, order, folder pages, slugs, `odf.json` and links. The hub's own folder walk is gone.
- `apps/server/src/storage/paths.ts` has a separate check for guide names. Workspaces and collections keep `isName`.
- API-GUIDE-TREE gives each item its ODF `slug`, and a folder its `page`.
- The new API-GUIDE-LINKS says where a page's links lead. The portal and the editor preview use it.
- A folder's title opens its page in the portal, the editor tree and the public site. Folder pages are also in search, `llms.txt`, the sitemap and the audiences.

`apps/server/package.json` is in `touches` but needed no change: US-H7.2 had already added the dependency.

## Evidence

Server tests are in `apps/server/test/guides.test.ts` unless another file is named.

| AC | Evidence |
|---|---|
| AC1 | "US-H7.3/AC1 the ODF conformance cases": all 20 cases are copied in as a guides folder. API-GUIDE-TREE equals the pages and groups of `expected.json` in order, title and slug, and every listed page opens with the same title. |
| AC2 | "US-H7.3/AC2 titles, number prefixes and URL slugs" (2 tests): title from frontmatter, heading or file name; a prefix orders and is dropped; `order` wins; a slug set on the hub overrides ODF's and the file keeps its name. |
| AC3 | "US-H7.3/AC3 folder pages" (2 tests): `index.md` before `README.md`, the group's title and order, and the root's page first. `GuideDetail.test.tsx` › "AC3: a folder's title opens its page, beside a button that folds it". |
| AC4 | "US-H7.3/AC4 names" (2 tests): `Getting Started.md` and `Hướng dẫn/` are listed and opened, also when the disk has them in NFD. Dot names, `node_modules`, `.markdown` and `.txt` are not listed. A symbolic link out of the folder is not opened. |
| AC5 | "US-H7.3/AC5 links" (5 tests): every link of the four cases that have links leads where the case says. `GuideDetail.test.tsx` › "AC5: a link opens the page the hub resolved…" (portal). `ContentScreen.test.tsx` › "US-H7.3/AC5: a link typed in the text opens its page from the preview…" (editor). |
| AC6 | "US-H7.3/AC6 a guides folder of H2", the H2 tree test "folders are groups nested to any depth…" (only the new `slug` was added to what it expects) and ODF case `11-guides`. Two exceptions were accepted on 2026-12-17; see the story's Decisions. |

## Commands and results

Run on 2026-12-17, on the files as they are in the repository.

| Command | Passed | Failed |
|---|---|---|
| `pnpm --filter @beepost-hub/server exec vitest run` with `guides`, `roles`, `group-readers`, `audience`, `slugs`, `public`, `search`, `markdown`, `mcp-read`, `mcp-guides`, `mcp-delete` | 678, of which 49 in `guides.test.ts` | 0 |
| The same with `trash`, `comments`, `comments-access` | 45 | 0 |
| `pnpm --filter @beepost-hub/web exec vitest run src/manage src/portal/GuideDetail.test.tsx src/portal/GroupReader.test.tsx` | 45 | 0 |
| `pnpm --filter @beepost-hub/odf test` | 239 | 0 |
| `typecheck` of `odf`, `server` and `web` | pass | – |
| `pnpm --filter @beepost-hub/web check:prod` | pass | – |
| `pnpm --filter @beepost-hub/server build` | pass | – |

Output, filtered to the summaries:

```
$ pnpm --filter @beepost-hub/server exec vitest run test/guides.test.ts
 ✓ test/guides.test.ts (49 tests) 4717ms
 Test Files  1 passed (1)
      Tests  49 passed (49)
$ pnpm --filter @beepost-hub/server exec vitest run  # the 11 files of the first row
 Test Files  11 passed (11)
      Tests  678 passed (678)
$ pnpm --filter @beepost-hub/web exec vitest run src/manage src/portal/GuideDetail.test.tsx src/portal/GroupReader.test.tsx
 ✓ src/portal/GroupReader.test.tsx (3 tests) 38ms
 ✓ src/manage/ManageShell.test.tsx (15 tests) 419ms
 ✓ src/portal/GuideDetail.test.tsx (13 tests) 714ms
 ✓ src/manage/ContentScreen.test.tsx (14 tests) 1141ms
 Test Files  4 passed (4)
      Tests  45 passed (45)
$ pnpm --filter @beepost-hub/odf test
 Test Files  6 passed (6)
      Tests  239 passed (239)
$ pnpm --filter @beepost-hub/web check:prod
check-prod: ok, 189 files, none holds data-screen-id or screen-badge
```

The 45 tests of the second row were run together with `guides.test.ts`: 4 files and 94 tests passed, 49 of them in `guides.test.ts`.

**Not run:** the e2e specs and the Docker checks, which CI runs; the tests of the format, openapi, runner and CLI packages, because this story changes none of their files; and a check in a real browser.

## Outside touches

- `packages/odf/src/read.ts`: AC1. `docsRoot` gives the folder that `odf.json` names, so that one page opens without reading the whole tree. `readFolder` behaves as before.
- `packages/odf/src/browser.ts`: AC5. The web app needs ODF's `slugify` for links to a page's own headings.
- `apps/server/src/storage/slugs.ts`: AC2. Public URLs use ODF's slugs, and the old ones redirect.
- `apps/server/src/storage/audience.ts`, `apps/server/src/routes/markdown.ts`: AC3. A folder's page is no longer among its children, so each list of pages has to include it.
- `apps/server/src/routes/guides.ts`, `apps/server/src/auth/roles.ts`: AC5, API-GUIDE-LINKS and its access row.
- `apps/server/test/roles.test.ts`: the table must cover every endpoint.
- `apps/server/test/group-readers.test.ts`: AC3 and AC5. A group reader isn't told of pages they can't read.
- `apps/server/test/slugs.test.ts`, `mcp-read.test.ts`, `mcp-guides.test.ts`: AC1, the tree's new `slug`.
- `apps/web/src/portal/` (`api.ts`, `markdown.ts`, `useGuideLinks.ts`, `GuideDetail.tsx`): AC5, links in the portal.
- `apps/web/src/portal/SideTree.tsx`, `portal.css`, `apps/web/src/manage/ContentTree.tsx`: AC3, the folder's page on its group.
- `apps/web/src/manage/ContentScreen.tsx`: AC5, links in the preview.
- `apps/web/src/public/PublicDocs.tsx`: AC3. Without it a public folder page could not be reached from the sidebar.
- `apps/web/src/portal/GuideDetail.test.tsx`, `apps/web/src/manage/ContentScreen.test.tsx`: the web tests of AC3 and AC5.

## For the reviewer

- **Public URLs change.** `start/01-intro` becomes `start/intro`, and `start/index` becomes `start`. The old URLs answer 301.
- **Relative links on the public site are as before.** The spec keeps the public portal out of scope, so `../setup.md` there still opens the Markdown file.
- **Saving without a frontmatter title.** A `# ` heading now counts as the title, and a page that never had a title can be saved without one. A new page, or an edit that removes the title, still answers 422.
- **The title can show twice.** A page titled by its first heading shows the hub's title and then its own heading.
- **Folders that hold only OpenAPI files or notebooks** show as empty groups, because `expected.json` lists them.
- **File names over 200 bytes** are listed but don't open.
- **New pages titled without Latin letters or digits** still answer 422, as in US-H7.2.

## Follow-ups

- US-H7.4: images and files next to the pages. Links to them are left as written for now.
