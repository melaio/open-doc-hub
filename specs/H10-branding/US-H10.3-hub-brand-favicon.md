---
id: US-H10.3
title: The hub's logo and favicon, and a workspace's favicon
fr: FR-H10.3
persona: ADMIN
priority: M
status: built
after: [US-H10.2]
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/brand.ts, apps/server/src/routes/brand.ts, apps/server/src/auth/roles.ts, apps/server/test/hub.ts, apps/server/test/brand.test.ts, apps/server/test/roles.test.ts, apps/web/src/api.ts, apps/web/src/brand.tsx, apps/web/src/App.tsx, apps/web/src/Icon.tsx, apps/web/src/Layout.tsx, apps/web/src/styles.css, apps/web/src/manage/ManageSidebar.tsx, apps/web/src/portal/PortalShell.tsx, apps/web/src/screens/AdminBranding.tsx, apps/web/src/screens/BrandSettings.tsx, apps/web/src/screens/ImageField.tsx, apps/web/src/screens/Login.tsx]
---
# US-H10.3 — The hub's logo and favicon, and a workspace's favicon

> [H10](spec.md) · **FR-H10.3 Hub brand and favicons**

## User story

As an org admin, I want to upload the hub's logo and favicon, so that the whole hub looks like our company's; and as a workspace owner, I want my docs to have their own favicon.

## Acceptance criteria

- [ ] **AC1** API-HUBBRAND-GET (`GET /api/hub/brand`, public) answers `{ logo, favicon, updatedAt }`, all null until an org admin sets them.
- [ ] **AC2** API-HUBBRAND-SET (`PUT`, an org admin's session) sets both: the logo as in US-H10.2/AC2, the favicon a PNG, SVG, ICO, WebP or JPEG base64 data URL of about 100 KB at most; an empty field goes back to the default; anything else is a 400.
- [ ] **AC3** SCR-ADMIN-BRANDING (`/admin/branding`, and Branding in SCR-MANAGE-SHELL) uploads, previews and removes the logo and favicon, for org admins only; a save shows at once.
- [ ] **AC4** API-BRAND-GET, API-BRAND-SET and SCR-WORKSPACE-SETTINGS's Branding section have a `favicon` too. The portal and SCR-PUBLIC-DOCS show the workspace's logo and favicon, else the hub's, else the default.
- [ ] **AC5** Every other screen, SCR-AUTH-LOGIN included, shows the hub's logo and favicon, else the default.

## Implementation notes

- The favicon is set by the web app once it has loaded, so the default one may show for a moment.
- The name "Open Doc Hub" beside the hub's logo stays.

## Required tests

- `apps/server/test/brand.test.ts` (AC1, AC2, AC4), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/screens/AdminBranding.test.tsx` (AC3, AC4, AC5)
- `apps/web/src/screens/BrandSettings.test.tsx` (AC4), `apps/web/src/manage/ManageShell.test.tsx` (AC3)
