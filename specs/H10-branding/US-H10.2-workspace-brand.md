---
id: US-H10.2
title: A workspace's logo, site name and brand colour
fr: FR-H10.2
persona: USER
priority: M
status: done
after: [US-H10.1]
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/brand.ts, apps/server/src/routes/brand.ts, apps/server/src/routes/public.ts, apps/server/src/app.ts, apps/server/src/auth/roles.ts, apps/server/test/hub.ts, apps/server/test/brand.test.ts, apps/server/test/roles.test.ts, apps/web/src/api.ts, apps/web/src/public/api.ts, apps/web/src/brand.tsx, apps/web/src/portal/PortalShell.tsx, apps/web/src/public/PublicDocs.tsx, apps/web/src/portal/portal.css, apps/web/src/screens/BrandSettings.tsx, apps/web/src/screens/BrandSettings.test.tsx, apps/web/src/screens/WorkspaceSettings.tsx, apps/web/src/styles.css]
---
# US-H10.2 — A workspace's logo, site name and brand colour

> [H10](spec.md) · **FR-H10.2 Workspace brand**

## User story

As a workspace owner, I want our docs portal and public site to show our logo, name and colour, so that readers know whose docs they read.

## Acceptance criteria

- [x] **AC1** API-BRAND-GET (`GET /api/workspaces/:ws/brand`, every reader) answers `{ color, logo, title, updatedAt }`, all null until an owner sets them.
- [x] **AC2** API-BRAND-SET (`PUT`, owners) sets the whole brand: colour `#rrggbb`, title at most 60 characters, logo an https URL or a PNG, JPEG, WebP or SVG base64 data URL of about 100 KB at most; an empty field goes back to the default; anything else is a 400.
- [x] **AC3** SCR-WORKSPACE-SETTINGS has a Branding section for owners: site name, colour (picker and hex, back to default), logo file with preview and Remove; Save branding sends API-BRAND-SET.
- [x] **AC4** The portal (SCR-GUIDE-DETAIL, SCR-APIREF-*) and the public site (SCR-PUBLIC-DOCS, through API-PUBLIC-TREE's `brand`) show the logo and name in the top bar and use the colour for their brand accents in both themes, the text on it black or white by its lightness.

## Implementation notes

- The search dialog and the comment panel are drawn outside `.portal` and keep the hub's colour.

## Required tests

- `apps/server/test/brand.test.ts` (AC1, AC2), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/screens/BrandSettings.test.tsx` (AC3, AC4)
