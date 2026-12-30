---
id: US-H10.1
title: System, Light and Dark themes
fr: FR-H10.1
persona: USER
priority: M
status: done
after: []
touches: [apps/web/src/theme.ts, apps/web/src/ThemeToggle.tsx, apps/web/src/theme.test.tsx, apps/web/src/Icon.tsx, apps/web/src/main.tsx, apps/web/src/Layout.tsx, apps/web/src/portal/PortalShell.tsx, apps/web/src/public/PublicDocs.tsx, apps/web/src/styles.css, apps/web/src/portal/portal.css]
---
# US-H10.1 — System, Light and Dark themes

> [H10](spec.md) · **FR-H10.1 Themes**

## User story

As a reader, I want the docs in a dark theme when I work in the dark, so that they are easy on the eyes and match the rest of my tools.

## Acceptance criteria

- [x] **AC1** With no choice made, the UI follows the OS preference (`prefers-color-scheme`), and changes with it while open.
- [x] **AC2** The top bar of the manage screens (SCR-MANAGE-SHELL and the screens in `Layout`), the portal (SCR-GUIDE-DETAIL, SCR-APIREF-*) and the public site has a theme button named "Theme: <current>" that goes System → Light → Dark; the choice is kept in the browser and applied before the first paint on the next visit.
- [x] **AC3** In the dark theme every surface, text, border, button, input, code box, code colour and method badge uses its dark colour.

## Required tests

- `apps/web/src/theme.test.tsx` (AC1, AC2)
