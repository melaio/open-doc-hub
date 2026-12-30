---
id: US-H7.8
title: Workspace overview dashboard
fr: FR-H7.1
persona: USER
priority: S
status: built
after: [US-H7.1]
touches: [apps/server/src/routes/overview.ts, apps/server/src/app.ts, apps/server/src/auth/roles.ts, apps/server/test/overview.test.ts, apps/server/test/roles.test.ts, apps/web/src/api.ts, apps/web/src/App.tsx, apps/web/src/Icon.tsx, apps/web/src/manage/ManageOverview.tsx, apps/web/src/manage/ManageSidebar.tsx, apps/web/src/screens/WorkspaceList.tsx, apps/web/src/styles.css, apps/web/src/manage/ManageOverview.test.tsx, apps/web/src/manage/ManageShell.test.tsx, apps/web/e2e/hub.spec.ts]
---
# US-H7.8 — Workspace overview dashboard

> [H7](spec.md) · **FR-H7.1 Admin shell and editor**: what a workspace holds and what is left to set up, before release.

## User story

As a workspace member, I want the manage shell to open on an overview of the workspace (its pages, APIs, endpoints, members and trash) with a checklist of what is left to set up, so that I see the state of the docs at a glance, as Mintlify's and GitBook's dashboards show it.

## Acceptance criteria

- [ ] **AC1** API-WORKSPACE-OVERVIEW (`GET /api/workspaces/:ws/overview`, viewer and up) answers the workspace's guide pages and folders, API sources, imported APIs with version and sync time, endpoint count, members by role and items in the trash.
- [ ] **AC2** SCR-MANAGE-OVERVIEW is the first section of SCR-MANAGE-SHELL and where `/w/:ws/manage` opens; each number links its section; it is never read-only.
- [ ] **AC3** A Get started checklist (first guide page, an OpenAPI document, a second member) shows its progress and hides once all are done; the APIs link their API Reference; the public site's URL shows when public docs are on.
- [ ] **AC4** Each card on SCR-WORKSPACE-LIST holds its Docs, Manage and Settings links, and the whole card opens the docs.

## Implementation notes

- Counts come from the stores the other screens read (GuideStore, ApiRefStore, AuthService, HubStore): nothing new is stored.

## Required tests

- `apps/server/test/overview.test.ts` (AC1), `apps/server/test/roles.test.ts` (AC1 access)
- `apps/web/src/manage/ManageOverview.test.tsx` (AC2, AC3), `apps/web/src/manage/ManageShell.test.tsx` (AC2)
- `apps/web/src/App.test.tsx` (AC4)

## Decisions

- 2026-12-20 · US-H7.1/AC1 opens the shell on Content; should it open on the overview? → Overview, as competing doc platforms open on their dashboard; Content is one click away.
- 2026-12-20 · Rebuild the UI on shadcn/ui? → Not before release: the layout is in hand with the CSS tokens, and Tailwind + Radix would rewrite ~80 screens and their tests.
