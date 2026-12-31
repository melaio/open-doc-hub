---
id: H10
title: Branding — themes, logo and brand colour
status: approved
after: [H2, H5, H7]
owner: duke
---
# H10 — Branding: themes, logo and brand colour

Goal: let the docs look like the company that publishes them, as Mintlify and GitBook do, before the hub's first release: a dark theme for readers who want one, and later a workspace's own logo and brand colour on its portal and public site.

**Done when:** a reader whose OS is dark opens the portal and it is dark; they pick Light in the top bar and it stays light on their next visit.

## Functional requirements

### FR-H10.1 Themes
- [US-H10.1](US-H10.1-dark-mode.md) (M) — System, Light and Dark themes for the portal, the manage screens and the public site

### FR-H10.2 Workspace brand
- [US-H10.2](US-H10.2-workspace-brand.md) (M) — a workspace's logo, site name and brand colour on its portal and public site

### FR-H10.3 Hub brand and favicons
- [US-H10.3](US-H10.3-hub-brand-favicon.md) (M) — the hub's own logo and favicon, and a workspace's favicon

## Non-functional requirements

- **No flash:** the theme is set before the first paint.
- **Tokens:** colours come from the CSS tokens of `styles.css`; a screen that needs its own colour gives the dark one too.

## Out of scope

- A theme per workspace forced on its readers.
- The Beepost tool's own stylesheet and mermaid diagrams, which keep their light colours for now.

## Decisions

- 2026-12-20 · Where is the theme kept? → Assumed: in the reader's browser (localStorage), no account setting: it works signed out on the public site too.
- 2026-12-20 · shadcn/ui for the themes? → No: the existing CSS tokens carry a dark set with far less change before release.
- 2026-12-20 · Where is a logo kept? → Assumed: in the database as an image data URL (≤ 100 KB) or an https URL, no asset store; owners set the brand.
- 2026-12-30 · Whose logo and favicon can be changed? → Both: an org admin sets the hub's, an owner sets their workspace's, which goes first on its docs.
