---
id: US-H7.4
title: Images and files next to the pages
fr: FR-H7.2
persona: USER
priority: M
status: done
after: [US-H7.3, US-H8.5]
touches: [apps/server/src/routes/guides.ts, apps/server/src/storage/guides.ts, apps/server/src/auth/roles.ts, apps/web/src/portal/markdown.ts, apps/web/src/manage/MarkdownEditor.tsx, apps/server/test/guide-assets.test.ts, apps/web/src/portal/markdown.test.ts, apps/server/src/config.ts, apps/server/src/app.ts, apps/server/src/main.ts, README.md, apps/server/test/roles.test.ts, apps/web/src/portal/api.ts, apps/web/src/portal/GuideDetail.tsx, apps/web/src/manage/ContentScreen.tsx, apps/web/src/portal/GuideDetail.test.tsx, apps/web/src/manage/ContentScreen.test.tsx]
---
# US-H7.4 — Images and files next to the pages

> [H7](spec.md) · **FR-H7.2 Reading a Markdown repo** — screenshots in the repo show in the docs.

## User story

As a doc writer, I want images I keep next to my pages to show in the preview and the portal, and to add one by pasting, so that pages read the same on the hub as on the repo.

## Acceptance criteria

- [x] **AC1** API-GUIDE-ASSET returns a file under the guides folder by its relative path with its content type, for `png, jpg, jpeg, gif, webp, svg, pdf`; other types answer 404.
- [x] **AC2** `![](./img/shot.png)` and `![](../assets/x.svg)` in a page render through API-GUIDE-ASSET in the portal and the editor preview.
- [x] **AC3** A path with `..` leaving the guides folder, an absolute path, a dot segment or a symlink out of the folder answers 400.
- [x] **AC4** An asset is readable by whoever reads a page in its folder (H5 audiences); others get 404; SVG is served with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.
- [x] **AC5** Pasting or dropping an image in the editor (editor role) uploads it with the new API-GUIDE-ASSET-UPLOAD next to the page (`assets/<name>`, ODF's `assetPath`), up to `HUB_ASSET_MAX_MB` (default 5), and inserts its link.

## Implementation notes

- Serve with ETag and `Cache-Control: private` unless the folder is public (H5.4).

## Required tests

- `apps/server/test/guide-assets.test.ts` (AC1, AC3–AC5)
- `apps/web/src/portal/markdown.test.ts` (AC2)
