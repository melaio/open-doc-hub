# Report — US-H7.1 Admin shell with left sidebar

## What changed

- `apps/web/src/manage/ManageShell.tsx`: SCR-MANAGE-SHELL at `/w/:ws/manage`. It checks access, then shows `Layout`'s top bar, the sidebar and the section in the URL.
- `apps/web/src/manage/ManageSidebar.tsx`: the sections, the read-only marks, Users and Groups for org admins, and icons alone below 900 px.
- `apps/web/src/App.tsx`: the shell's routes, and redirects from `/w/:ws/members`, `/w/:ws/env`, `/w/:ws/settings` and `/trash`.
- `apps/web/src/Layout.tsx`: inside the shell, a screen's own `Layout` adds no second top bar or sidebar.
- `WorkspaceMembers.tsx`, `WorkspaceEnv.tsx`, `WorkspaceSettings.tsx`: they no longer build a sidebar. Settings stays in the shell after a rename or a transfer.
- `apps/web/src/WorkspaceNav.tsx`: only SCR-COLLECTION-IMPORT-OPENAPI uses it now. Its add form is `ApiSourceForm`, which SCR-MANAGE-SOURCES also uses.

Four files in `touches` needed no change: `WorkspaceTrash.tsx`, `AdminUsers.tsx`, `AdminGroups.tsx` and `apps/server/src/app.ts`.

## Evidence

| AC | Evidence |
|---|---|
| AC1 | `ManageShell.test.tsx` › "AC1: lists the sections and opens on Content" and "AC1: the centre shows the section in the URL". |
| AC2 | `ManageShell.test.tsx` › "AC2: … renders … inside the shell, under one top bar", once for each of the four screens. `App.test.tsx` › "AC2: … redirects to the shell's …" for the four old URLs, and "AC2: with no workspace left, /trash opens on its own …". |
| AC3 | `ManageShell.test.tsx` › "AC3: an org admin gets Users and Groups" and "AC3: /manage/… is not found for another user" for both sections. The second also checks that API-USER-LIST and API-GROUP-LIST are not called. |
| AC4 | `ManageShell.test.tsx` › "AC4: an editor sees Sources, Members and Settings read-only …", "AC4: a viewer sees every section read-only, without forms", and "AC4: … gets 404" for a group reader and a non-member. |
| AC5 | `App.test.tsx` › "AC5: SCR-WORKSPACE-LIST links the shell for members …", "AC5: the portal header for a … links the shell" for each role, and "AC5: a public page keeps its URL …". `e2e/hub.spec.ts` opens the shell from the portal header as an editor and finds the link as a viewer. `e2e/public.spec.ts` passes unchanged. |
| AC6 | `ManageShell.test.tsx` › "AC6: below 900 px the sidebar shows icons only …" and "AC6: the selected section survives a reload". One-off check in Chromium: the sidebar is 240 px wide at 900 px, and 57 px wide with no text at 899 px; Settings stays selected after a reload. |

## Commands and results

| Command | Passed | Failed |
|---|---|---|
| `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageShell.test.tsx src/App.test.tsx src/Screen.test.tsx src/screens` | 58, of which 26 are the required tests | 0 |
| `pnpm --filter @beepost-hub/web exec vitest run src/portal src/collections src/NotifyBell.test.tsx` | 75 | 1, see below |
| `playwright test e2e/hub.spec.ts` | 6 | 0 |
| `playwright test e2e/public.spec.ts` | 2 | 0 |
| `pnpm --filter @beepost-hub/web typecheck` | pass | – |
| `node scripts/check-prod.mjs` in `apps/web`, on a new build | pass | – |

Output of the required tests, run again on 2026-12-15 before review:

```
$ pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageShell.test.tsx src/App.test.tsx
 ✓ src/App.test.tsx (11 tests) 155ms
 ✓ src/manage/ManageShell.test.tsx (15 tests) 265ms
 Test Files  2 passed (2)
      Tests  26 passed (26)
```

Output of the other web checks, from the same rerun:

```
$ pnpm --filter @beepost-hub/web exec vitest run src/Screen.test.tsx src/screens
 Test Files  7 passed (7)
      Tests  32 passed (32)
$ pnpm --filter @beepost-hub/web typecheck
$ tsc --noEmit        (exit 0)
$ pnpm --filter @beepost-hub/web check:prod
check-prod: ok, 187 files, none holds data-screen-id or screen-badge
```

Output of the runs that were not repeated:

```
vitest run src/portal src/collections src/NotifyBell.test.tsx
 Test Files  1 failed | 9 passed (10)
      Tests  1 failed | 75 passed (76)
playwright, e2e/hub.spec.ts and the temporary width check of AC6
  width at 899: 57 text: ""
  7 passed (16.2s)
playwright, e2e/public.spec.ts
  2 passed (13.1s)
```

- **Not run:** the server, CLI, format, openapi and runner checks, because this story changes none of their files, and the e2e specs other than `hub` and `public`.
- **The failed test belongs to US-H6.6.** It also fails CI's `pnpm --filter @beepost-hub/web test` step until it is fixed. `CommentPanel.test.tsx:399` expects one mention suggestion but also counts the two options of the "Seen by" select. It fails the same way with this story's edits to `PortalShell.tsx`, `Screen.tsx` and `Icon.tsx` undone. `specs/H6-doc-comments/reports/US-H6.6.md` already records the failure.
- **The e2e specs ran on another Chromium build.** Playwright 1.65.1 expects build 1255, which is not installed here. The specs ran on the installed build 1259 through a temporary config outside the repository. With the repository's config they need `pnpm exec playwright install chromium` first.
- **The width check of AC6 is not in the repository.** It was a temporary Playwright test.

## Outside touches

- `apps/web/src/manage/ContentScreen.tsx`: AC1 needs a Content section. US-H7.2 fills it in.
- `apps/web/src/manage/SourcesScreen.tsx`: AC1 and AC4 need a Sources section. US-H7.5 adds the git source.
- `apps/web/src/screens/NotFound.tsx`: AC3 and AC4 need a not-found screen, and the app had none (SCR-NOT-FOUND).
- `apps/web/src/screens/WorkspaceList.tsx`: AC5, the link to the shell.
- `apps/web/src/portal/PortalShell.tsx`: AC5, the link in the portal header.
- `apps/web/src/Screen.tsx`: the shell's dev badge moves to the left corner, so it doesn't cover the inner screen's badge.
- `apps/web/src/Icon.tsx`: an icon for Users, which would otherwise share the Members icon when the sidebar shows icons only.
- `apps/web/src/styles.css`: the sidebar's styles, collapsed state included.
- `apps/web/src/manage/ManageShell.test.tsx` and `apps/web/src/App.test.tsx`: the required tests.
- `apps/web/src/screens/WorkspaceSettings.test.tsx`: a rename and a transfer now land on shell URLs.
- `apps/web/e2e/hub.spec.ts`: Manage opens the shell, and a viewer has the link too.

## For the reviewer

- **404 is a screen.** The web UI shows SCR-NOT-FOUND, but the server answers the page URL with the app and status 200, as for every app page.
- **Viewers get Manage in the portal header.** US-H1.6's e2e test said they had none. AC5 and the spec's decision that viewers open the shell read-only say they do.
- **Sources for an editor.** The sidebar marks it read-only because of the git source. Editors still add and import API sources, as decided on 2026-12-15.
- **`/trash` opens in the first workspace's shell** but lists the deleted items of every workspace, as decided on 2026-12-15.
- **`/admin/users` and `/admin/groups` still work.** AC2 does not list them among the redirects.

## Follow-ups

- US-H7.2 puts the content tree and the editor in SCR-MANAGE-CONTENT.
- US-H7.5 puts the git source in SCR-MANAGE-SOURCES.
- US-H6.6: fix the mention test in `CommentPanel.test.tsx`.
