---
id: US-H1.6
title: Web UI to browse, edit and run notebooks
fr: FR-H1.4
persona: USER
priority: M
status: done
after: [US-H1.5]
touches: [apps/web, apps/server/src/routes/notebooks.ts, apps/server/src/routes/workspaces.ts, apps/server/src/routes/web.ts, apps/server/src/storage/store.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/src/config.ts, apps/server/src/main.ts, apps/server/package.json, apps/server/test/roles.test.ts, apps/server/test/web-ui-api.test.ts, pnpm-lock.yaml, .github/workflows/ci.yml, .gitignore]
---
# US-H1.6 — Web UI to browse, edit and run notebooks

> [H1](spec.md) · **FR-H1.4 Web UI** — browse workspaces and collections, read a notebook's Markdown, edit its request/flow/env cell, and run it.

## User story

As a team member, I want to find a notebook in the browser, read its docs, change its request and run it, so that I can work with my team's API notebooks without installing Melaio.

## Acceptance criteria

- [x] **AC1** SCR-AUTH-LOGIN signs in; SCR-WORKSPACE-LIST shows only the workspaces the user belongs to, with their role.
- [x] ~~**AC2** SCR-COLLECTION-DETAIL lists a collection's notebooks with kind, name and last editor, and filters them by name.~~ Retired 2026-12-13 (see Decisions).
- [x] ~~**AC3** SCR-NOTEBOOK-DETAIL renders Markdown cells as HTML with raw HTML and scripts stripped, and shows the `beepost` cell as a form: method, URL, headers, body and scripts for a request; ordered steps for a flow; variables and profiles for an env.~~ Retired 2026-12-13.
- [x] ~~**AC4** An editor's save sends the version tag; on a 409 the screen keeps the user's changes and offers to reload or overwrite.~~ Retired 2026-12-13.
- [x] ~~**AC5** A viewer sees every form read-only, with no save, import or delete buttons, and sees secret variables as "set" or "not set".~~ Retired 2026-12-13.
- [x] ~~**AC6** Run (with an environment and profile picker) shows SCR-RUN-RESULT: status, timing, headers, body and test results; for a flow, one row per step.~~ Retired 2026-12-13.
- [x] ~~**AC7** Import (file picker or drag and drop of Melaio `.json` files) and Export (download) work from SCR-COLLECTION-DETAIL and SCR-NOTEBOOK-DETAIL.~~ Retired 2026-12-13.
- [x] **AC8** SCR-ADMIN-USERS (org admin) and SCR-WORKSPACE-MEMBERS (owner) manage users and roles.
- [x] **AC9** In a dev build each screen shows its `SCR-…` badge and has `data-screen-id`; a production build has neither.

## Implementation notes

- React + Vite; edits go through `packages/format` (`editBeepostData`, `editDoc`), so the UI changes only the edited cell's bytes.
- Markdown: a sanitising renderer (e.g. `react-markdown` without `rehype-raw`).
- Served by the server as static files from the same origin (no CORS).

## Required tests

- Vitest + Testing Library for the forms (AC3, AC4, AC5)
- Playwright end-to-end against the compose stack (AC1, AC2, AC6, AC7, AC8)
- Build check that `data-screen-id` is absent from the production bundle (AC9)

## Decisions

- 2026-12-01 · Where does SCR-COLLECTION-DETAIL get each notebook's kind, name and last editor? → A new endpoint API-NOTEBOOK-LIST (`GET /api/workspaces/:ws/collections/:col/notebooks`, viewer); import and save record the signed-in user as `updatedBy`.
- 2026-12-01 · Where does SCR-WORKSPACE-LIST get the user's role? → API-WORKSPACE-LIST adds `role` to each workspace (the caller's effective role).
- 2026-12-01 · What do the Playwright tests run against before compose exists (US-H1.8)? → A local hub (built server + built web UI on SQLite) started by Playwright; US-H1.8 points the same tests at compose.
- 2026-12-01 · How is the UI served? → `@fastify/static` from `HUB_WEB_DIR` (default `apps/web/dist`) through a public API-WEB-STATIC route with an index.html fallback.
- 2026-12-13 · Is the web UI a Beepost web app? → No: the hub is a docs site (Guides, API Reference, a small Manage area for members and OpenAPI imports). No page shows a Beepost notebook or run; Beepost is only reached through Run in Beepost / Open in Melaio (API-MELAIO-OPEN). AC2-AC7 are retired with SCR-COLLECTION-DETAIL, SCR-NOTEBOOK-DETAIL and SCR-RUN-RESULT (IDs retired, not reused); old links redirect to the docs. The notebook API (API-NOTEBOOK-*, API-RUN-START) stays for the CLI and Melaio. SCR-WORKSPACE-LIST opens a workspace's docs, and a member of a single workspace goes straight there.

## Decisions

- 2026-12-01 · AC2 needs each notebook's kind, name and last editor, but the server has no endpoint that lists a collection's notebooks. Also, API-NOTEBOOK-IMPORT and API-NOTEBOOK-SAVE never pass the user, so `updatedBy` is always null. May I change the server's public API for this? → Add API-NOTEBOOK-LIST
- 2026-12-01 · AC1 shows each workspace with the user's role, but API-WORKSPACE-LIST returns only {name, createdAt}. Where should the role come from? → Add role field
- 2026-12-01 · Required tests ask for Playwright 'against the compose stack', but docker-compose.yml only arrives with US-H1.8 (todo). How should I run the e2e tests for AC1, AC2, AC6, AC7 and AC8? → Local hub now
- 2026-12-01 · The implementation notes say the server serves the web UI as static files from the same origin. That needs @fastify/static (or a small handler) in apps/server/src/app.ts plus a HUB_WEB_DIR setting. Is that OK? → Yes, @fastify/static
