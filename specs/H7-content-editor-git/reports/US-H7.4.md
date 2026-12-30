# Report — US-H7.4 Images and files next to the pages

## What changed

- **API-GUIDE-ASSET:** `GET /api/workspaces/:ws/guide-assets/<path>` returns a file of the guides folder, by its path from the docs root (`storage/guides.ts` `asset`, `routes/guides.ts`). Its access row is `reader`.
- **API-GUIDE-ASSET-UPLOAD:** `POST /api/workspaces/:ws/guide-assets?page=&name=` takes the file as the body. It writes the file where ODF's `assetPath` names it (`assets/<name>`) and answers `{ path, link }`, where `link` is ODF's `relativeLink`. Its access row is `editor`.
- **`HUB_ASSET_MAX_MB`:** the upload limit, 5 by default and counted as 5 × 1024 × 1024 bytes. It is read in `config.ts`, `app.ts` and `main.ts`, and documented in the README.
- **Web:** the portal and the editor preview pass the page's path to the renderer. Relative images and links to an asset then load through API-GUIDE-ASSET (`portal/markdown.ts`). The CodeMirror editor uploads a pasted or dropped image or PDF and inserts its link (`MarkdownEditor.tsx`, `ContentScreen.tsx`).

## Evidence

Server tests are in `apps/server/test/guide-assets.test.ts` unless another file is named.

| AC | Evidence |
|---|---|
| AC1 | "US-H7.4/AC1 API-GUIDE-ASSET" (3 tests): png, jpg, JPEG, gif, webp, svg, pdf and a Vietnamese file name come back with their content type and bytes. txt, html, js, json, sh, a `.md` page, a file without an extension and a missing file answer 404. The ETag changes with the file, and an unchanged file answers 304. |
| AC2 | `apps/web/src/portal/markdown.test.ts` (4 tests): `![](./img/shot.png)` and `![](../assets/x.svg)` resolve to `/api/workspaces/<ws>/guide-assets/…`. So do a folder's page, a root page, an encoded name, a reference image and a link to a PDF. External, absolute and outside links, other types and a page with no path stay as written. In the portal: `GuideDetail.test.tsx` › "US-H7.4/AC2 … load through API-GUIDE-ASSET". In the editor preview: `ContentScreen.test.tsx` › "US-H7.4/AC2: an image next to the page shows in the preview". |
| AC3 | "US-H7.4/AC3" (2 tests): these paths answer 400: `..` (encoded `/`, so the URL isn't normalised first), an absolute path (`/etc/…`, `C:\\…`), a backslash, a `.` segment, an empty segment and a hidden name. A symbolic link to a folder or file outside answers 400; one that stays inside is followed. |
| AC4 | "US-H7.4/AC4" (2 tests): a group reader of `partners/` reads `partners/img/p.png` and `partners/diagram.svg`. They get 404 for `internal/i.png`, the same as for a missing file, until one page of `internal/` is shared with them. A viewer reads it, and a stranger gets 404. SVG comes with `Content-Security-Policy: sandbox`, and every file with `X-Content-Type-Options: nosniff`. `Cache-Control` is `private, no-cache`, or `public, no-cache` once the folder is public. The access table: `roles.test.ts`, rows API-GUIDE-ASSET and API-GUIDE-ASSET-UPLOAD. |
| AC5 | "US-H7.4/AC5" (4 tests): an editor's `shot.png` goes to `guide/assets/shot.png` with link `assets/shot.png`; a second one becomes `shot-2.png`; `Screen Shot.png` gets the link `assets/Screen%20Shot.png`. SVG and PDF are accepted, and a path inside the name is dropped. A viewer gets 403, a .txt file or text/html 415, a missing page 404, and an empty name or body 400. With the default limit, exactly 5 MiB answers 201 and one byte more 413; a hub's own limit is applied the same way. In the editor: `ContentScreen.test.tsx` › "US-H7.4/AC5": a pasted PNG and a dropped PDF are uploaded next to the page, `![shot](assets/shot.png)[spec](assets/spec.pdf)` is inserted (the drop where it fell), and the preview shows the image. |

## Commands and results

Run on 2026-12-19, on the files as they are in the repository.

| Command | Passed | Failed |
|---|---|---|
| `pnpm --filter @beepost-hub/server exec vitest run test/guide-assets.test.ts test/roles.test.ts test/guides.test.ts test/group-readers.test.ts` | 617, of which 11 in `guide-assets.test.ts` | 0 |
| `pnpm --filter @beepost-hub/web exec vitest run src/portal/markdown.test.ts src/portal/GuideDetail.test.tsx src/manage/ContentScreen.test.tsx` | 34 | 0 |
| `pnpm --filter @beepost-hub/server typecheck`, `pnpm --filter @beepost-hub/web typecheck` | no errors | – |

```
 ✓ test/roles.test.ts (549 tests)
 ✓ test/guides.test.ts (49 tests)
 ✓ test/group-readers.test.ts (8 tests)
 ✓ test/guide-assets.test.ts (11 tests)
 Test Files  4 passed (4)
      Tests  617 passed (617)
 ✓ src/portal/markdown.test.ts (4 tests)
 ✓ src/portal/GuideDetail.test.tsx (14 tests)
 ✓ src/manage/ContentScreen.test.tsx (16 tests)
 Test Files  3 passed (3)
      Tests  34 passed (34)
```

The first web run had 3 failures, all in the tests:

- React 19's server render adds `<link rel="preload">` tags, which the test also counted as links.
- jsdom can't place a drop by its coordinates, so the test now sets where the file falls.

The table above is the rerun after those fixes.

**Not run:** the e2e specs and the Docker checks, which CI runs; `check:prod`; and a check in a real browser.

## Outside touches

- `apps/server/src/config.ts`, `apps/server/src/app.ts`, `apps/server/src/main.ts`, `README.md`: AC5, the `HUB_ASSET_MAX_MB` setting from env to the route, and its row in the table of settings.
- `apps/server/test/roles.test.ts`: the access table's test must cover every endpoint (AC4, AC5).
- `apps/web/src/portal/api.ts`: AC2 and AC5, the client functions for the two endpoints, with their IDs.
- `apps/web/src/portal/GuideDetail.tsx`: AC2. The portal passes the page's path to the renderer, and a link to `/api/…` opens as a plain link instead of a screen of the app.
- `apps/web/src/manage/ContentScreen.tsx`: AC2, the preview's page path; AC5, the upload wired to the editor.
- `apps/web/src/portal/GuideDetail.test.tsx`, `apps/web/src/manage/ContentScreen.test.tsx`: AC2 in the portal and the preview; AC5, paste and drop.

## For the reviewer

- **Which folder an asset belongs to (AC4):** its own folder, or the nearest folder above it that holds pages, since an `img/` or `assets/` folder holds none. Whoever reads a page in that folder or below it reads the asset. So images in a root `assets/` folder can be read by anyone who reads any page of the workspace.
- **`..` (AC3):** every `..` segment answers 400, even one that stays inside the folder. The web app resolves links before it asks, so it never sends one.
- **Size limit:** `HUB_ASSET_MAX_MB` is counted as 5 × 1024 × 1024 bytes.
- **What the editor inserts:** a pasted image becomes `![name](link)`, a PDF `[name](link)`. When an upload fails, its error shows above the editor and nothing is inserted.

## Follow-ups

- The public site (US-H5.4) doesn't serve assets yet: images on public pages show only to signed-in readers. The spec keeps the public portal out of scope.
- US-H7.7: commit uploaded assets together with the page.
