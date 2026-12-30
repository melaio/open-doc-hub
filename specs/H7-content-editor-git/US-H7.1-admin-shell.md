---
id: US-H7.1
title: Admin shell with left sidebar
fr: FR-H7.1
persona: USER
priority: M
status: done
after: []
touches: [apps/web/src/App.tsx, apps/web/src/Layout.tsx, apps/web/src/WorkspaceNav.tsx, apps/web/src/manage/ManageShell.tsx, apps/web/src/manage/ManageSidebar.tsx, apps/web/src/screens/WorkspaceMembers.tsx, apps/web/src/screens/WorkspaceEnv.tsx, apps/web/src/screens/WorkspaceTrash.tsx, apps/web/src/screens/WorkspaceSettings.tsx, apps/web/src/screens/AdminUsers.tsx, apps/web/src/screens/AdminGroups.tsx, apps/server/src/app.ts, apps/web/src/manage/ContentScreen.tsx, apps/web/src/manage/SourcesScreen.tsx, apps/web/src/screens/NotFound.tsx, apps/web/src/screens/WorkspaceList.tsx, apps/web/src/portal/PortalShell.tsx, apps/web/src/Screen.tsx, apps/web/src/Icon.tsx, apps/web/src/styles.css, apps/web/src/manage/ManageShell.test.tsx, apps/web/src/App.test.tsx, apps/web/src/screens/WorkspaceSettings.test.tsx, apps/web/e2e/hub.spec.ts]
---
# US-H7.1 — Admin shell with left sidebar

> [H7](spec.md) · **FR-H7.1 Admin shell and editor** — one place to manage a workspace's docs.

## User story

As a workspace member who writes docs, I want one screen with a left sidebar for content, sources and the workspace's settings, so that I manage the docs without hopping between pages.

## Acceptance criteria

- [x] **AC1** `/w/:ws/manage` renders SCR-MANAGE-SHELL with a left sidebar listing Content, Sources, Members, Env, Trash and Settings; the centre shows the section in the URL (`/w/:ws/manage/<section>`), Content by default.
- [x] **AC2** Members, Env, Trash and Settings render the existing screens SCR-WORKSPACE-MEMBERS, SCR-WORKSPACE-ENV, SCR-WORKSPACE-TRASH and SCR-WORKSPACE-SETTINGS inside the shell with their IDs unchanged; their old URLs redirect to the shell section.
- [x] **AC3** Users and Groups (SCR-ADMIN-USERS, SCR-ADMIN-GROUPS) show in the sidebar only for an org admin; another user opening `/w/:ws/manage/users` sees the not-found screen.
- [x] **AC4** A sidebar section the caller's role cannot change (e.g. Sources for an editor, Members for a viewer) shows read-only; a group reader (H5) or a non-member opening the shell gets 404.
- [x] **AC5** The workspace list (SCR-WORKSPACE-LIST) and the portal header link to the shell for members; the public portal's pages and URLs are unchanged.
- [x] **AC6** The sidebar collapses to icons below 900 px wide and the selected section survives a reload.

## Implementation notes

- Reuse `Layout` for the top bar; the shell owns the sidebar and an `<Outlet>`.
- Sources hosts US-H7.5's screen and links the existing OpenAPI import (H2.2) as the workspace's API sources.

## Required tests

- `apps/web/src/manage/ManageShell.test.tsx` (AC1–AC4, AC6)
- `apps/web/src/App.test.tsx` (AC2 redirects, AC5)

## Decisions

- 2026-12-15 · AC2 says the old Trash URL redirects to the shell section, but `/trash` names no workspace: it lists deleted items of every workspace, including deleted workspaces that no longer have a shell. Where should `/trash` go? → First workspace's shell
- 2026-12-15 · AC4 says Sources shows read-only for an editor, but today editors add API sources and import OpenAPI documents (API-COLLECTION-CREATE and API-OPENAPI-APPLY allow editor, and an e2e test covers it). What can an editor do in Sources? → Git read-only, API kept
