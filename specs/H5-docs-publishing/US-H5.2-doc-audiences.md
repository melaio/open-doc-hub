---
id: US-H5.2
title: Audiences on categories and pages
fr: FR-H5.2
persona: USER
priority: M
status: done
after: [US-H5.1]
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/audience.ts, apps/server/src/routes/audience.ts, apps/server/src/storage/guides.ts, apps/server/src/storage/openapi.ts, apps/server/src/auth/roles.ts, apps/server/src/auth/publish.ts, apps/server/src/config.ts, apps/server/src/app.ts, apps/web/src/portal/AudienceDialog.tsx, apps/web/src/portal/api.ts, apps/server/test/audience.test.ts, apps/server/test/roles.test.ts, .env.example, README.md, apps/server/src/routes/guides.ts, apps/server/src/routes/apiref.ts, apps/server/src/auth/groups.ts, apps/server/src/main.ts, apps/web/src/portal/MoreMenu.tsx, apps/web/src/portal/SideTree.tsx, apps/web/src/portal/GuideDetail.tsx, apps/web/src/portal/apiref/ApiSide.tsx, apps/web/src/portal/apiref/ApiRefPage.tsx, apps/web/src/portal/apiref/api.ts, apps/web/src/portal/portal.css, apps/web/src/portal/AudienceDialog.test.tsx]
---
# US-H5.2 — Audiences on categories and pages

> [H5](spec.md) · **FR-H5.2 Audiences** — owners say who reads each part of the portal.

## User story

As a workspace owner, I want to set who reads a guide folder, an API, a tag folder or a single page — members, members plus some groups, or everyone — and have the pages under it follow, so that I publish a section without setting each page.

## Acceptance criteria

- [x] **AC1** API-AUDIENCE-SET on a guide folder, an API, an OpenAPI tag folder or a page stores `members`, `groups` with group ids, or `public`, and `inherit` clears it; a caller below `HUB_PUBLISH_ROLE` (default owner) gets 403, and `public` while `HUB_PUBLIC_DOCS` is off returns 409.
- [x] **AC2** API-AUDIENCE-GET returns the target's own setting, its effective audience and the ancestor it comes from.
- [x] **AC3** The effective audience is the nearest ancestor's setting, else members; a test over three levels covers a private page under a public folder and a groups folder under a public API.
- [x] **AC4** Settings follow a guide or folder rename or move; an OpenAPI re-sync keeps an endpoint's setting by operationId, else by method and path, and drops settings of removed endpoints.
- [x] **AC5** SCR-AUDIENCE-DIALOG, opened from the ⋯ menu of a page or category, offers the three choices with a group picker, shows where an inherited audience comes from, and disables Public with the reason when it is off; the portal tree marks items whose audience is not members.

## Implementation notes

- One table keyed by (workspace, kind, path) where kind is `guide` or `apiref`; resolve with one query over the ancestors, cached per request.
- `HUB_PUBLISH_ROLE` is checked like `envSetupRoleOf()` in `auth/envsetup.ts`.
- 2026-12-14: the hub had no guide rename or move, so AC4 adds **API-GUIDE-MOVE** (`POST /api/workspaces/:ws/guides/move`, editor): settings, last editors and search follow the moved page or folder. A move that would change the item's effective audience also needs `HUB_PUBLISH_ROLE`, so an editor can't publish a page by moving it under a public folder (user's choice in the implementation chat).
- API audiences are keyed by the collection's id, so a collection rename (API-COLLECTION-UPDATE) keeps them.
- As built, each lookup is one query over the target and its ancestors (`AudienceStore.get`); the tree marks are one query per workspace (`guideMarks`, `refMarks`). There is no cross-request cache; the read-side filter of US-H5.3/US-H5.4 may add the per-request cache.

## Required tests

- `apps/server/test/audience.test.ts` (AC1–AC4)
- `apps/server/test/roles.test.ts` (rows for the new endpoints)
- `apps/web` test for SCR-AUDIENCE-DIALOG (AC5)
