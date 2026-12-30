---
id: H5
title: Docs publishing — groups, audiences and public URLs
status: approved
after: [H2, H3]
owner: duke
---
# H5 — Docs publishing: groups, audiences and public URLs

Goal: let a workspace decide who reads each part of its docs portal. An org admin keeps org-wide **user groups** (Partners, Support…); an owner gives a guide folder, an API, a tag folder or a single page an **audience** — workspace members only (today's rule), members plus chosen groups, or **public** — and children inherit it unless they set their own. Group readers outside the workspace read only what is shared with them; public pages are served read-only to signed-out visitors at stable, editable URLs (`/<site-slug>/<page-slug path>`) with redirects from old links, so a team publishes its getting-started guide and API Reference without opening the rest of the workspace.

**Done when:** an admin creates the group "Partners" with a user who is in no workspace; an owner sets the "Getting started" folder to public and the "Billing API" to Partners; a signed-out visitor opens `/acme/getting-started/quickstart` and finds it with search and in `/acme/llms.txt` while every other page answers 404; the partner reads the Billing API pages and nothing else of the workspace; renaming a page's slug keeps the old link working by redirect; and none of them ever sees a private page as a title, count, search hit or suggestion.

## Functional requirements

### FR-H5.1 Groups
- [US-H5.1](US-H5.1-user-groups.md) (M) — org-wide user groups managed by admins

### FR-H5.2 Audiences
- [US-H5.2](US-H5.2-doc-audiences.md) (M) — audience on guide folders, APIs, tag folders and pages, inherited down the tree
- [US-H5.3](US-H5.3-group-readers.md) (M) — group readers: every read path filtered by the effective audience
- [US-H5.6](US-H5.6-publish-history.md) (C) — who changed which audience or slug, and when

### FR-H5.3 Public site
- [US-H5.4](US-H5.4-public-read.md) (M) — signed-out read of public pages, search, Markdown and llms.txt
- [US-H5.5](US-H5.5-public-urls.md) (S) — site and page slugs, redirects from old URLs, sitemap

## Non-functional requirements

- **No leaks:** H2's permission rule extends to audiences: a caller sees a page only when its effective audience lets them; a hidden page never shows as a title, breadcrumb, folder count, search hit, "did you mean" word, sitemap or `llms.txt` entry, and a hidden page and a missing page answer the same 404.
- **Safe by default:** public pages are off on a hub until an admin sets `HUB_PUBLIC_DOCS=on`; new content has the audience of its parent, else members; turning the switch off hides every public page at once and keeps the settings.
- **Read-only for outsiders:** group readers and signed-out visitors never run requests through the server runner and never see env, secrets, collections, notebooks, members or Manage.
- **Abuse:** an admin can rate-limit signed-out routes per IP with `HUB_PUBLIC_RATE_LIMIT` (requests/min; no limit by default); they answer 429 beyond it.
- **Performance:** resolving audiences adds under 10 ms p95 to a page or a search over 20 000 indexed sections; an audience change reaches search within 2 s (H2's index budget).
- **Storage:** groups, audiences, slugs and redirects live in the database, SQLite and Postgres alike (`DDL`/`ADDED_COLUMNS`); guide and OpenAPI files on disk do not change.
- **Correlation IDs:** every new screen and endpoint follows AGENTS.md and has its row in `ACCESS`.

## Out of scope

- Custom domains (`docs.acme.com` mapped to a site through the Host header): a later epic.
- Public or group access to Collections, notebooks, env or runs.
- Edit rights through groups: groups only read; editing stays with workspace roles.
- Sign-in for outside readers by SSO or magic link: group readers are hub users an admin creates.
- Password-protected or expiring share links, page analytics, SEO settings beyond title and description, theming of the public site.

## Decisions

- 2026-12-14 · Does H5 reverse H2's "no public docs" decision? → Yes: once H5 is approved it replaces H2's out-of-scope line on public docs; custom domains stay out.
- 2026-12-14 · At what level is an audience set? → On a category (a guide folder, an API, an OpenAPI tag folder) or a page; a child inherits from the nearest ancestor that sets one, else members.
- 2026-12-14 · Are groups org-wide or per workspace? → Org-wide, managed by org admins; a group may hold users who are in no workspace, and it gives read access only.
- 2026-12-14 · What URL do public docs get? → `/<site-slug>/<page-slug path>` with editable slugs and 301 redirects from old ones; no custom domain now.
- 2026-12-14 · Can Collections be public? → No: only Guides and API Reference are portal content (H2 decision of 2026-12-13).
- 2026-12-14 · Who sets an audience or a slug? → Assumed: workspace owners; `HUB_PUBLISH_ROLE=editor` lets editors do it too, like `HUB_ENV_SETUP_ROLE`.
- 2026-12-14 · What does a groups audience mean for workspace members? → Assumed: members always read; the listed groups read too. No audience is narrower than members.
- 2026-12-14 · Is public on by default? → Assumed: off until an admin sets `HUB_PUBLIC_DOCS=on`.
- 2026-12-14 · Try it on public and group pages? → Assumed: hidden; endpoint pages keep the samples and copy-as-code snippets.
- 2026-12-14 · Can a private page sit under a public folder? → Assumed: yes; it is left out of public trees, search and links.
- 2026-12-14 · Keep a publish history? → Assumed: yes, as a Could story (US-H5.6) modelled on API-SECRET-HISTORY.
- 2026-12-30 · Limit the public site's requests by default? → No: each image counts as a request, so a page with many images hit the limit; `HUB_PUBLIC_RATE_LIMIT` turns a limit on.
- 2026-12-14 · Approved by MACALLAN-BE-Duke · spec_hash a0a9af6f2fde
