# Report — US-H5.5 Site and page slugs with redirects

## What changed

- `packages/format/src/slug.ts`: `urlSlug()`, slugify kept to a–z, 0–9 and single `-` (`đ` → `d`).
- `apps/server/src/db/schema.ts`: `site_slugs`, `site_redirects`, `doc_slugs` and `doc_redirects`, the same on SQLite and Postgres.
- `apps/server/src/storage/slugs.ts` (`SlugStore`):
  - The site: a workspace's own slug, else its name while that is a valid slug no other site holds. Reserved words (`RESERVED_SLUGS`) and taken slugs answer 409.
  - Page, folder and API slugs: unique among siblings, 409 otherwise. A default comes from the file, folder or collection name through `urlSlug`, with `-2`, `-3`… on a clash. `api` is never a top-level guide slug.
  - Redirects store the old URL and what it named, so they collapse to one hop. An old URL that a page answers again is dropped.
  - A guide move takes its own slugs and its redirects along. A collection rename redirects the API's old slug. A workspace rename pins the old name as the site slug.
- `apps/server/src/routes/slugs.ts`: API-SITE-SLUG-GET (viewer), API-SITE-SLUG-SET and API-PAGE-SLUG-SET. The two SET routes are editor in `ACCESS` plus `HUB_PUBLISH_ROLE`.
- `apps/server/src/routes/public.ts`:
  - The site and its pages resolve through slugs. An old site or page URL answers 301 in one hop, and only when the target is public:
    - the JSON routes go to the same route on the new site;
    - `.md` URLs go to the new `.md`;
    - `llms.txt` and `sitemap.xml` go to the new site.
  - API-PUBLIC-TREE adds `pages` and each API's `slug` and `url`. API-PUBLIC-PAGE adds the canonical `url`.
  - Search hits, `llms.txt` and the new API-PUBLIC-SITEMAP (`/<site>/sitemap.xml`) use the slug URLs.
- `apps/server/src/routes/web.ts`: `<link rel="canonical">` on `HUB_PUBLIC_URL` (else the request's origin). An old page URL answers 301 and keeps its query string.
- `routes/audience.ts`: API-AUDIENCE-GET and API-AUDIENCE-SET return the target's `slug` and public `url`.
- `routes/guides.ts`, `routes/workspaces.ts` and `app.ts`: the move and rename hooks, and the wiring.
- Web:
  - SCR-AUDIENCE-DIALOG shows a public page's URL with Copy, and a Slug field for pages, folders and APIs.
  - SCR-WORKSPACE-SETTINGS gets a Public site section with a Site slug field.
  - SCR-PUBLIC-DOCS links the slug URLs, moves an old URL to the canonical one (keeping the anchor), and lists the server's reserved words.

## Verification

| AC | Evidence |
|---|---|
| AC1 | `slugs.test.ts` › "AC1 …": GET shows the name as the default site. A set slug is own and serves pages. `api`, `w`, `admin`, `assets`, `login`, `health`, `llms.txt` and `sitemap.xml` answer 409. Bad forms answer 400. Another workspace's own slug and a workspace's name that serves as its site answer 409. Clearing goes back to the name and the old slug redirects. |
| AC2 | › "AC2: API-PAGE-SLUG-SET …": page and API slugs with their URLs. A sibling's slug (a private page's included), `api` at the top and an API's slug answer 409; a bad form 400; a missing page 404. The tree's `pages` and API `slug`/`url`, the page's `url`, and the audience view's slug and URL are checked. › "AC2: without its own slug …": `urlSlug` on `_`, spaces and Vietnamese; defaults from names, `-2` on a clash, `api-2` at the top, an own slug claiming first. |
| AC3 | › "AC3: an old page URL …": 301s from API-PUBLIC-PAGE and `.md` in one hop after two changes. An old URL taken by another page answers it. A folder slug moves its pages. A private page's old URL answers 404. A guide move keeps its own slug and moves its redirects; a moved page without one redirects. › "AC3: an API's old slug …": a collection rename and an API slug redirect in one hop; a hidden endpoint stays 404. › "AC3: an old site slug …": two site changes collapse to one hop for the tree, `llms.txt`, `sitemap.xml`, `.md` and search, with search hits on the new site; another workspace taking the old slug ends the redirect. › "implementation note …": a workspace rename keeps the site. |
| AC4 | › "AC4 …": `sitemap.xml` (API-PUBLIC-SITEMAP, XML, public cache) lists the slug URL with an ISO `lastmod`, the other public guide, the API overview and its public endpoint, and nothing private. The page's HTML has `<link rel="canonical" href="https://docs.test/acme/start/quickstart" />`. The old URL answers 301 with its query string. |
| AC5 | `AudienceDialog.test.tsx` › "US-H5.5/AC5: a public page shows its URL with Copy …": the link, Copy to the clipboard, and the slug field's placeholder and PUT. › "… an endpoint has no slug field". `WorkspaceSettings.test.tsx` › "US-H5.5/AC5: an owner sees the public site's address and sets its slug". |

`roles.test.ts` covers the rows for API-SITE-SLUG-GET, API-SITE-SLUG-SET and API-PAGE-SLUG-SET (owner needed through `HUB_PUBLISH_ROLE`), and API-PUBLIC-SITEMAP (404 while public docs are off). `audience.test.ts` expects the new `slug` and `url` fields. The US-H5.4 suites (`public.test.ts`, `e2e/public.spec.ts`) ran unchanged on the default slugs.

### Commands and results

- `pnpm -r exec tsc --noEmit`: no errors.
- `cd apps/server && npx vitest run`: 29 files, 644 passed, 1 failed (`audience.test.ts` › "AC2, AC3": its `toEqual` predated the `slug` and `url` fields). The test was updated after that run; run the suite again to confirm.
- `cd apps/web && npx vitest run`: 13 files, **76 passed, 0 failed**.
- `cd apps/web && npx playwright test e2e/public.spec.ts`: **2 passed**.

## Quick gate

Run on 2026-12-29 in the working tree, which also holds other stories' uncommitted changes.

- `pnpm --filter @beepost-hub/format typecheck`: exit 0
- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0, 189 files, with Vite's warning about chunks over 500 kB
- `pnpm --filter @beepost-hub/format exec vitest run test/slug.test.ts`: exit 0, 3 passed
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx src/screens/WorkspaceSettings.test.tsx` (mocked hub): exit 0, 16 passed (6 and 10)
- Lint: the project has no lint script.

Not run in this gate: the server tests (they start a hub on a real database, so they wait for Verify; this includes the `audience.test.ts` fix noted above), the whole web suite, e2e and Postgres.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/slugs.test.ts` — US-H5.5/AC1, US-H5.5/AC2, US-H5.5/AC3, US-H5.5/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H5.5/AC1, US-H5.5/AC2
- `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` — US-H5.5/AC5
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx` — US-H5.5/AC5
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` — US-H5.5/AC5

## Left out and follow-ups

- Since US-H7.3, a page or folder without its own slug takes the guide tree's (ODF) slug, still with `-2`, `-3`… on a clash; only an API's default comes from its name through `urlSlug`. AC2's wording and "What changed" above predate that.

- AC2 was changed with the owner: a default slug comes from the file, folder or collection name, not the title, and APIs get slugs too. Tag folders and endpoints keep their form (`<METHOD>/<path>`).
- A workspace name that isn't a valid slug (capital letters, `.`, `_`) no longer serves as a site by itself. Such a workspace needs a site slug, where under US-H5.4 its name worked.
- A new page that takes an old URL ends that URL's redirect, so old links open the new page. That follows AC3, but it can surprise.
- The sitemap reads each public guide's file once per request for its `lastmod`. That is fine for small sites; cache it if sites grow large.
- Slugs and redirects are written in their own transactions next to the guide move and the collection rename, not in one with them.
- Only SQLite was run; the Postgres run (`HUB_DATABASE_URL`) is still to do.

## Verify results

verify: pass · commit 2782c748 · diff 5dfecf07 · round 0 · by spec-manager · 2026-12-29 22:44

Run by Melaio, not by a model, on 2026-12-29 22:44: a batch of 6 built stories (US-H5.1, US-H5.2, US-H5.3, US-H5.4, US-H5.5, US-H5.6), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC5** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 6.3s; [V7](#v7) `pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx` pass · exit 0 · 2.2s; [V17](#v17) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` pass · exit 0 · 2.3s
- **AC1** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.4s; [V16](#v16) `pnpm --filter @beepost-hub/server exec vitest run test/slugs.test.ts` pass · exit 0 · 4.2s
- **AC2** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.4s; [V16](#v16) `pnpm --filter @beepost-hub/server exec vitest run test/slugs.test.ts` pass · exit 0 · 4.2s
- **AC3** ticked by Verify — [V16](#v16) `pnpm --filter @beepost-hub/server exec vitest run test/slugs.test.ts` pass · exit 0 · 4.2s
- **AC4** ticked by Verify — [V16](#v16) `pnpm --filter @beepost-hub/server exec vitest run test/slugs.test.ts` pass · exit 0 · 4.2s

### V5

`pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` — pass · exit 0 · 6.3s · proves US-H5.5/AC5 · also named by US-H5.2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/audience.test.ts (7 tests) 3758ms
   ✓ US-H5.2 audiences > AC1: an owner sets members, groups or public on each kind of target and inherit clears it; bad input 400, missing 404  629ms
   ✓ US-H5.2 audiences > AC1: below HUB_PUBLISH_ROLE 403 (owner by default, editor when set); public while HUB_PUBLIC_DOCS is off 409  637ms
   ✓ US-H5.2 audiences > AC2, AC3: the effective audience is the nearest ancestor's, else members, with the target it comes from  482ms
   ✓ US-H5.2 audiences > AC4: settings follow a page or folder moved with API-GUIDE-MOVE; a move that changes who reads it needs the publish role  941ms
   ✓ US-H5.2 audiences > AC4: an OpenAPI re-sync keeps an endpoint's setting by operationId, else by method and path, and drops removed ones  542ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:45:08
   Duration  5.69s (transform 552ms, setup 0ms, collect 1.67s, tests 3.76s, environment 0ms, prepare 61ms)
```

### V6

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.4s · proves US-H5.5/AC1, US-H5.5/AC2 · also named by US-H5.2, US-H5.4, US-H5.6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 9922ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:45:14
   Duration  11.81s (transform 520ms, setup 0ms, collect 1.65s, tests 9.92s, environment 0ms, prepare 49ms)
```

### V7

`pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx` — pass · exit 0 · 2.2s · proves US-H5.5/AC5 · also named by US-H5.2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/AudienceDialog.test.tsx (6 tests) 404ms

 Test Files  1 passed (1)
      Tests  6 passed (6)
   Start at  22:45:27
   Duration  1.62s (transform 109ms, setup 275ms, collect 215ms, tests 404ms, environment 426ms, prepare 58ms)
```

### V16

`pnpm --filter @beepost-hub/server exec vitest run test/slugs.test.ts` — pass · exit 0 · 4.2s · proves US-H5.5/AC1, US-H5.5/AC2, US-H5.5/AC3, US-H5.5/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/slugs.test.ts (8 tests) 2015ms
   ✓ US-H5.5 slugs and redirects > AC1: API-SITE-SLUG-SET sets the site slug; reserved and taken slugs answer 409, bad ones 400  373ms
   ✓ US-H5.5 slugs and redirects > AC3: an old page URL answers 301 to the current one in one hop; an old URL a page takes again stops redirecting  321ms
   ✓ US-H5.5 slugs and redirects > AC4: sitemap.xml lists each public page's canonical URL and last change; a page's head carries rel=canonical  340ms

 Test Files  1 passed (1)
      Tests  8 passed (8)
   Start at  22:47:22
   Duration  3.64s (transform 455ms, setup 0ms, collect 1.40s, tests 2.01s, environment 0ms, prepare 46ms)
```

### V17

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx` — pass · exit 0 · 2.3s · proves US-H5.5/AC5 · also named by US-H5.6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/WorkspaceSettings.test.tsx (10 tests) 553ms

 Test Files  1 passed (1)
      Tests  10 passed (10)
   Start at  22:47:27
   Duration  1.73s (transform 120ms, setup 203ms, collect 218ms, tests 553ms, environment 370ms, prepare 86ms)
```
