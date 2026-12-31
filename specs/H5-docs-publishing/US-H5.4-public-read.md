---
id: US-H5.4
title: Public pages for signed-out visitors
fr: FR-H5.3
persona: USER
priority: M
status: done
after: [US-H5.3]
touches: [apps/server/src/routes/public.ts, apps/server/src/routes/web.ts, apps/server/src/routes/markdown.ts, apps/server/src/auth/roles.ts, apps/server/src/auth/ratelimit.ts, apps/server/src/storage/audience.ts, apps/server/src/config.ts, apps/server/src/main.ts, apps/server/src/app.ts, apps/web/src/public, apps/web/src/App.tsx, apps/web/src/portal/apiref/ApiRefPage.tsx, apps/web/playwright.config.ts, apps/server/test/public.test.ts, apps/server/test/roles.test.ts, apps/web/e2e/public.spec.ts, .env.example, README.md]
---
# US-H5.4 — Public pages for signed-out visitors

> [H5](spec.md) · **FR-H5.3 Public site** — public pages read without an account.

## User story

As a developer outside the company, I want to open, search and copy the public docs of a workspace without signing in, so that I can start using the API from a link.

## Acceptance criteria

- [x] **AC1** With `HUB_PUBLIC_DOCS=on`, a signed-out GET of a public page's URL returns 200 with its title and description in the HTML head; API-PUBLIC-TREE and API-PUBLIC-PAGE return the public pages only, under the workspace name as site until US-H5.5.
- [x] **AC2** A private or missing page returns the same 404, and with `HUB_PUBLIC_DOCS` off every public route returns 404.
- [x] **AC3** API-PUBLIC-SEARCH, the `.md` view (API-PUBLIC-MARKDOWN) and `/<site>/llms.txt` (API-PUBLIC-LLMS) cover public pages only.
- [x] **AC4** Public responses set no cookie, send `Cache-Control: public, max-age=60`, and contain no env, secret names, member names or emails.
- [x] **AC5** With `HUB_PUBLIC_RATE_LIMIT` set, more than that many requests a minute from one IP return 429 with `Retry-After`; by default there is no limit.
- [x] **AC6** A workspace moved to the trash (US-H3.2) makes its public pages return 404 at once, and restoring it brings them back.
- [x] **AC7** SCR-PUBLIC-DOCS shows the portal shell without Manage or Try it, with a Sign in link; a signed-in member opening a public URL sees the same page.

## Implementation notes

- The new routes are `public` in `ACCESS` and resolve audiences as an anonymous caller; they never read the session cookie.
- Until US-H5.5 the site is the workspace name: `/<site>/<guide path>`, `/<site>/api/<collection>[/<METHOD>/<path>]`, each with a `.md` view, and `/<site>/llms.txt`. `publicSiteUrl()` rewrites the `.md` and `llms.txt` URLs to API-PUBLIC-MARKDOWN and API-PUBLIC-LLMS. Names the app uses itself (`w`, `api`, `admin`, `account`, `login`, `trash`, `assets`, `setup`) are never sites.
- `PublicSite` (`routes/public.ts`) holds the one rate limiter. Both the JSON routes and the HTML route in `web.ts` count against it. The HTML route renders the page's title and description into `index.html` on the server (`withHead`, values escaped). A page that is hidden or missing gets the plain `index.html` with a 404.
- `publicSight(ws)` is undefined while `HUB_PUBLIC_DOCS` is off or the workspace is in the trash, so every public route answers `no public site <site>`. Public search uses the same `docsIn(ws, sight)` filter as reader search.
- API-PUBLIC-PAGE gives a guide's `links`: the public URL of each link and image that leads somewhere public. SCR-PUBLIC-DOCS renders them with the portal's Markdown plugin, so headings have the same anchors. An `api:METHOD /path` link opens the endpoint's public page. A link to something private or missing is plain text.
- SCR-PUBLIC-DOCS is built from the portal's own parts (`PortalFrame`, `SideTree`, `ApiSide`, `DocSearch`, `Outline`) and has no menu, tabs or search of its own: it differs from the member's portal only in what a visitor may see. The API Reference tab shows once an API is public, and `/<site>/api` lists them.
- When every top-level folder of the public guides is a language code (`en`, `vi`, `pt-BR`) and there are at least two, SCR-PUBLIC-DOCS shows a tab for each folder inside the language being read instead of Guides, that folder's pages in the sidebar, and a link to the same page in each other language (`portal/spaces.ts`). SCR-GUIDE-DETAIL does the same for members, and its sidebar keeps the ⋯ menu (Who can read…, Move…) of the language's folder and of the space's.
- A guide on SCR-PUBLIC-DOCS has the portal's On this page outline, without who saved the page and when.
- API-PUBLIC-ASSET (`/api/public/<site>/asset/<path>?page=<guide path>`) serves an image or a PDF only when that page is public and links to it. SCR-PUBLIC-DOCS calls it. A private page's files stay private in a public folder too.

## Required tests

- `apps/server/test/public.test.ts` (AC1–AC6)
- `apps/server/test/roles.test.ts` (rows for the new endpoints)
- `apps/web/e2e/public.spec.ts` (AC7)
- `apps/web/src/public/PublicDocs.test.tsx` (navigation, links, images and anchors)
