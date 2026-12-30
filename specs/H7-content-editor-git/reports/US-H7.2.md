# Report — US-H7.2 Content tree and Markdown editor with preview

## What changed

- `apps/web/src/manage/ContentScreen.tsx`: SCR-MANAGE-CONTENT at `/w/:ws/manage/content/<page>`, with the tree, the frontmatter panel, the editor and the preview side by side.
- `apps/web/src/manage/ContentTree.tsx`, `MarkdownEditor.tsx`, `FrontmatterPanel.tsx`, `useUnsaved.ts`: its parts, and the warning about unsaved changes.
- `apps/server/src/routes/guides.ts`, `apps/server/src/storage/guides.ts`: the new API-GUIDE-CREATE; API-GUIDE-DELETE also removes an empty folder; API-GUIDE-MOVE and API-GUIDE-DELETE take an optional `kind`.
- `packages/odf`: `setFrontmatter` no longer imports Node modules and is exported for browsers as `@beepost-hub/odf/frontmatter`. Its behaviour is unchanged.

`apps/web/src/portal/markdown.ts` is in `touches` but needed no change.

## Evidence

Test names are in `apps/web/src/manage/ContentScreen.test.tsx` (web) and `apps/server/test/guides.test.ts` (server).

| AC | Evidence |
|---|---|
| AC1 | Web › "AC1: shows the tree, the page's Markdown and its preview by the portal's renderer" (heading ids and an `api:` link come from `portal/markdown.ts`) and "AC1: a page picked in the tree opens in the editor". |
| AC2 | Web › "AC2: the panel sets title and order; other keys, comments, CRLF and the body stay byte for byte" compares the whole saved text. In Chromium, text typed into a CRLF file was saved with every other byte unchanged. |
| AC3 | Web › the five "AC3: …" tests: a second save, keep mine, reload theirs, links and tab close, and Back. In Chromium, Back and a reload ask too. |
| AC4 | Server › "US-H7.2/AC4 new pages and folders, named by ODF" (4 tests). Web › the three "AC4: …" tests: new page, new folder, rename and drag. In Chromium, a real drag called API-GUIDE-MOVE. |
| AC5 | Server › "US-H7.2/AC5 API-GUIDE-DELETE removes a page or an empty folder" (2 tests: 204, 404 and 409). Web › "AC5: delete sends the page's version and closes it; a folder is named as one". |
| AC6 | Server › "US-H7.2/AC6 a viewer changes nothing": six calls answer 403 and the files stay. `roles.test.ts` has the row of API-GUIDE-CREATE. Web › "AC6: a viewer reads the page and its preview, with nothing to change it". |

## Commands and results

Run on 2026-12-17, on the files as they are in the repository.

| Command | Passed | Failed |
|---|---|---|
| `pnpm --filter @beepost-hub/server exec vitest run test/guides.test.ts test/roles.test.ts test/mcp-delete.test.ts test/audience.test.ts` | 557, of which 16 in `guides.test.ts` | 0 |
| `pnpm --filter @beepost-hub/web exec vitest run src/manage src/App.test.tsx src/portal/GuideDetail.test.tsx` | 50, of which 13 in `ContentScreen.test.tsx` | 0 |
| `pnpm --filter @beepost-hub/odf test` | 239 | 0 |
| `typecheck` of `odf`, `server` and `web` | pass | – |
| `pnpm --filter @beepost-hub/web check:prod` | pass | – |
| `pnpm --filter @beepost-hub/server build` | pass | – |
| `docker buildx build --output type=cacheonly .` | pass | – |

Output, filtered to the files and the summary:

```
$ pnpm --filter @beepost-hub/server exec vitest run test/guides.test.ts test/roles.test.ts test/mcp-delete.test.ts test/audience.test.ts
 ✓ test/roles.test.ts (522 tests) 6203ms
 ✓ test/mcp-delete.test.ts (12 tests) 3157ms
 ✓ test/audience.test.ts (7 tests) 2520ms
 ✓ test/guides.test.ts (16 tests) 1675ms
 Test Files  4 passed (4)
      Tests  557 passed (557)
$ pnpm --filter @beepost-hub/web exec vitest run src/manage src/App.test.tsx src/portal/GuideDetail.test.tsx
 ✓ src/App.test.tsx (11 tests) 186ms
 ✓ src/manage/ManageShell.test.tsx (15 tests) 298ms
 ✓ src/portal/GuideDetail.test.tsx (11 tests) 554ms
 ✓ src/manage/ContentScreen.test.tsx (13 tests) 1021ms
 Test Files  4 passed (4)
      Tests  50 passed (50)
$ pnpm --filter @beepost-hub/odf test
 Test Files  6 passed (6)
      Tests  239 passed (239)
$ pnpm --filter @beepost-hub/web check:prod
check-prod: ok, 189 files, none holds data-screen-id or screen-badge
```

- **The Chromium check is not in the repository.** It was a temporary Playwright script on a production build with a mocked API, run from a copy outside the repository with the same content as the files here. It found that Back lost unsaved changes without asking, which the tests had missed; a test covers it now.
- **Not run:** the e2e specs, and the checks of the format, openapi, runner and CLI packages, because this story changes none of their files.

## Outside touches

- `apps/web/src/manage/ContentScreen.test.tsx`: the required web test.
- `apps/web/src/manage/useUnsaved.ts`: AC3, the warning before leaving. The app's `BrowserRouter` has no `useBlocker`.
- `apps/web/src/App.tsx`: AC1, the page's path in the URL.
- `apps/web/src/styles.css`: AC1, the layout of the tree, the editor and the preview.
- `apps/web/package.json`, `apps/server/package.json`, `pnpm-lock.yaml`: AC2 and AC4, the dependency on `@beepost-hub/odf`.
- `Dockerfile`: the image's installs need `packages/odf/package.json` for that dependency.
- `apps/server/test/roles.test.ts`: AC6. The table must cover every endpoint, so API-GUIDE-CREATE has a row.
- `packages/odf/package.json` and `packages/odf/src/` (`browser.ts`, `errors.ts`, `names.ts`, `write.ts`, `read.ts`, `index.ts`): AC2, the split decided on 2026-12-17.

## For the reviewer

- **`kind` on move and delete.** A page `setup.md` and a folder `setup/` can both exist. Without `kind` the hub picks the page, as before.
- **A new folder's name in the tree.** Until US-H7.3 reads folders by ODF, the tree names it after its file name and lists its `index` as a page.
- **Titles without Latin letters or digits answer 422**, because the hub's paths are ASCII only. The message says to create the page with another title and change it afterwards.
- **The panel can't remove `order`.** `setFrontmatter` can't delete a key, so the panel says to delete the line in the text.
- **A deleted folder's audience stays in the database.** A new folder with the same name gets it back, even a public one.
- **An empty subfolder blocks a delete.** The tree doesn't show it, but the folder above it answers 409 and names it.
- **Sign out does not warn** about unsaved changes.
- **Frontmatter colours.** The editor's Markdown mode shows the frontmatter block as a heading. The text is not changed.

## Follow-ups

- US-H7.3: folder titles and folder pages in the tree.
- US-H7.4: images in the preview.
