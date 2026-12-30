---
id: US-H5.5
title: Site and page slugs with redirects
fr: FR-H5.3
persona: USER
priority: S
status: done
after: [US-H5.4]
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/slugs.ts, apps/server/src/routes/slugs.ts, apps/server/src/routes/public.ts, apps/server/src/routes/web.ts, apps/server/src/routes/audience.ts, apps/server/src/routes/guides.ts, apps/server/src/routes/workspaces.ts, apps/server/src/app.ts, apps/server/src/auth/roles.ts, packages/format/src/slug.ts, packages/format/src/index.ts, apps/web/src/api.ts, apps/web/src/portal/api.ts, apps/web/src/portal/AudienceDialog.tsx, apps/web/src/screens/WorkspaceSettings.tsx, apps/web/src/public, apps/server/test/slugs.test.ts, apps/server/test/roles.test.ts, apps/server/test/audience.test.ts, apps/web/src/portal/AudienceDialog.test.tsx, apps/web/src/screens/WorkspaceSettings.test.tsx]
---
# US-H5.5 — Site and page slugs with redirects

> [H5](spec.md) · **FR-H5.3 Public site** — short URLs that survive renames.

## User story

As a workspace owner, I want to choose the site slug and page slugs of our public docs and keep old links working when they change, so that links in emails, blogs and SDKs never break.

## Acceptance criteria

- [x] **AC1** API-SITE-SLUG-SET sets a workspace's site slug (3–40 characters of a–z, 0–9 and `-`); a reserved word (`api`, `assets`, `login`, `admin`, `w`, `health`, `llms.txt`, `sitemap.xml`…) or a taken slug returns 409.
- [x] **AC2** API-PAGE-SLUG-SET sets a page's, folder's or API's slug, unique among its siblings (409 otherwise); without one the slug comes from its file, folder or collection name through `packages/format` slugify (`urlSlug`), `-2`, `-3`… on a clash. *(2026-12-14, decided with the owner: from the name, not the title, so a title edit never moves a URL; APIs get slugs too.)*
- [x] **AC3** After a site or page slug changes, the old URL answers 301 to the new one, chains collapse to one hop, and an old slug taken by another page stops redirecting.
- [x] **AC4** `/<site>/sitemap.xml` lists the canonical URL and last change of each public page, and each public page carries `<link rel="canonical">` built on `HUB_PUBLIC_URL`.
- [x] **AC5** SCR-AUDIENCE-DIALOG shows a public page's URL with Copy and a slug field; SCR-WORKSPACE-SETTINGS edits the site slug.

## Implementation notes

- At the hub's root, API-PUBLIC-SITEMAPS (`/sitemap.xml`) is an index of the public sites' sitemaps (404 without one) and API-PUBLIC-ROBOTS (`/robots.txt`) points crawlers to it; with nothing public it disallows everything.
- Renaming a workspace (US-H3.1) does not change its site slug: a workspace without its own slug gets its old name as its slug at the rename, and the new name redirects to it.
- A site is the workspace's own slug (`site_slugs`), else its name when that is a valid slug no other site holds; a URL's first segment resolves own slug → name → old slug (`site_redirects`). `HUB_PUBLIC_DOCS` off answers 404 before any redirect.
- Inside a site a guide is `<folder slugs>/<page slug>`, an API `api/<slug>` (`doc_slugs`, keyed like `doc_audiences`; an API by its collection id). `api` is never a top-level guide slug.
- A redirect (`doc_redirects`) stores the old URL and what it named (guide path, collection id), never the new URL, so chains are one hop; a slug set, a guide move (API-GUIDE-MOVE) and a collection rename (API-COLLECTION-UPDATE) each record one. An old URL that a page answers again is dropped; a redirect to a private page answers the 404 of a missing one.
- `/<site>/sitemap.xml` is API-PUBLIC-SITEMAP (public); its `lastmod` is a guide's last save, an API page's last sync. API-SITE-SLUG-GET (viewer) feeds SCR-WORKSPACE-SETTINGS; API-AUDIENCE-GET/SET carry the slug and public URL for SCR-AUDIENCE-DIALOG.

## Required tests

- `apps/server/test/slugs.test.ts` (AC1–AC4)
- `apps/server/test/roles.test.ts` (rows for the new endpoints)
- `apps/web` test for the slug field (AC5)
