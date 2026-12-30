## Red

<!-- melaio:red-run -->
Melaio ran the story's Seam command after its tests phase, before any code.

- Result: `red`

- Command: `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts test/public.test.ts`
- Exit code: 1
- Last 30 lines of its output:

```text
⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[9/10]⎯

 FAIL  test/public.test.ts > US-H12.3 one audience for all guides > AC4: the portal's tree marks it, and a reader of its group reads the pages, search and llms.txt; a visitor doesn't
AssertionError: {"error":"name one target: page, folder, api, api and tag, or api and endpoint"}: expected 400 to be 200 // Object.is equality

[32m- Expected[39m
[31m+ Received[39m

[32m- 200[39m
[31m+ 400[39m

 ❯ test/public.test.ts:727:38
    725|     const reader: Send = (o) => anon(withSession(session, o));
    726|     const all = await admin({ method: "PUT", url: "/api/workspaces/acm…
    727|     expect(all.statusCode, all.body).toBe(200);
       |                                      ^
    728| 
    729|     const marks = { internal: "groups", "internal/plan": "groups", sta…

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[10/10]⎯


 Test Files  2 failed (2)
      Tests  10 failed | 32 passed (42)
   Start at  17:00:20
   Duration  30.09s (transform 900ms, setup 0ms, collect 5.86s, tests 23.52s, environment 0ms, prepare 209ms)

Error: ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL

  × "pnpm recursive exec" failed in /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server
```

## Where the code is

It is not committed yet: it is in the working tree of branch `feat/H12-public-site`, on top of `53df469`. That commit alone holds none of it. To review it, from the repository root:

```sh
git diff 53df469 -- apps/server/src/storage/audience.ts apps/server/src/routes/audience.ts apps/web/src/portal/AudienceDialog.tsx apps/web/src/portal/api.ts apps/web/src/manage/ContentScreen.tsx apps/web/src/screens/PublishHistory.tsx apps/server/test/audience.test.ts apps/server/test/public.test.ts apps/web/src/portal/AudienceDialog.test.tsx
```

The story adds no new file. In `apps/server/test/public.test.ts` only the last `describe`, "US-H12.3 one audience for all guides", its header line and the `addUser` import are this story's: the rest of that diff is US-H12.1 and US-H12.2, uncommitted in the same working tree.

## What changed

- `apps/server/src/storage/audience.ts`: all guides are a target whose key, the empty path, ends every list of `guideKeys`. The visible tree and the tree's marks start from it. No schema change.
- `apps/server/src/routes/audience.ts`: API-AUDIENCE-SET and API-AUDIENCE-GET take `{ "guides": "all" }`.
- `apps/web/src/portal/AudienceDialog.tsx`, `apps/web/src/portal/api.ts`: SCR-AUDIENCE-DIALOG for all guides, with the number of pages that become public.
- `apps/web/src/manage/ContentScreen.tsx`: "Who can read…" in SCR-MANAGE-CONTENT.
- `apps/server/src/routes/guides.ts` and `apps/server/src/storage/history.ts` did not need a change: `moveChanges` reads `guideKeys`, and an entry's target is stored as it is.

## Choices to review

- **Names in the API:** the hub answers the target as `{ "type": "guides" }`, in `target`, `from` and the history. On this target only, `pages` is the number of pages with no setting of their own or of a folder.
- **Comments and slugs** don't take the new target: nothing but an audience is set on all guides.
- **Moves and the trash** never touch the row: `movedGuide` looks for a page's path or a prefix that ends in `/`, and trashed pages are `~<id>`.
- **The button** shows to editors and owners. Below the publish role the dialog is read-only.

## Quick gate

Run twice in this worktree after review round 1, on the final code, with the same results:

- `pnpm --filter @beepost-hub/server typecheck`: passed
- `pnpm --filter @beepost-hub/web typecheck`: passed
- `pnpm --filter @beepost-hub/server build`: passed
- `pnpm --filter @beepost-hub/web exec vite build`, into a temporary folder: passed
- Lint: the project has no lint command

The story's tests, on the same files:

- `test/audience.test.ts`: 14 passed
- `test/public.test.ts`: 28 passed
- `src/portal/AudienceDialog.test.tsx`: 9 passed

No other test was run.

## Evidence

- **AC1** `audience.test.ts` › "AC1: { guides: all } is set, read and cleared …" and "AC1: setting it needs the publish role …"
- **AC2** `audience.test.ts` › "AC2: a top folder or page added later …": the pulled files are written straight to the guides folder, no real git pull runs
- **AC3** `audience.test.ts` › "AC3: a folder or page keeps the audience it sets itself …", through a move and the trash too
- **AC4** `public.test.ts` › the three "AC4: …" tests of US-H12.3: visitors, members and group readers
- **AC5** `apps/web/src/portal/AudienceDialog.test.tsx` › "US-H12.3 the audience of all guides":
  - "AC5: SCR-MANAGE-CONTENT opens the dialog for all guides, and shows the tree's new marks once it is saved": renders `ContentScreen` from `apps/web/src/manage/ContentScreen.tsx`, clicks "Who can read…", finds the dialog "Who can read all guides", chooses Public, reads "3 pages become public", saves, and sees `{ guides: "all", audience: "public" }` sent and the tree loaded again
  - "AC5: choosing Public says how many pages become public before it is saved" and "AC5: one page is counted as one"
  - The count itself: `audience.test.ts` › "AC5: API-AUDIENCE-GET counts the pages …"
- **AC6** `audience.test.ts` › "AC6: API-PUBLISH-HISTORY shows each change …" and "AC6: moving a page into or out of …"

The ticks in the story are Melaio's Verify run's: the quick gate alone proves none of the criteria.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` — US-H12.3/AC1, US-H12.3/AC2, US-H12.3/AC3, US-H12.3/AC5, US-H12.3/AC6
- `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — US-H12.3/AC4
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx --reporter=verbose` — US-H12.3/AC5

## Outside touches

- `apps/web/src/screens/PublishHistory.tsx`: SCR-PUBLISH-HISTORY names the target "All guides" (AC6); it would show JSON otherwise. No test covers the label.

In the same branch, but not this story's:

- The Node 24.8.0 pin (`devEngines` in `apps/server/package.json`, and `pnpm-lock.yaml`) is commit `53df469`, made for US-H12.1: `isolated-vm` 6.2.0 has no native build for Node 26, so the server's tests could not load there. This story adds nothing to either file and leaves the pin in, as its server tests need it on Node 26 too.
- The uncommitted dependencies in those two files (`react`, `react-dom`, `react-markdown`, `remark-gfm`) are US-H12.2's.
- `apps/server/test/hub.ts`, which now empties the user groups between tests, is not this story's change either: US-H12.1's report names that file.

## Green

<!-- melaio:green-run -->
Melaio ran the story's Seam command again after its code phase.

- Command: `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts test/public.test.ts`
- Exit code: 0
- Last 30 lines of its output:

```text
✓ US-H5.4 public site > AC6: a workspace in the trash takes its public pages down at once; restoring it brings them back  306ms
   ✓ US-H12.1 languages on the public site > AC1: API-PUBLIC-TREE lists the languages in tree order with their own name and first public page; none with fewer than two  625ms
   ✓ US-H12.1 languages on the public site > AC3: a search with lang finds the pages of that language and of none; its counts and suggestion follow  1196ms
   ✓ US-H12.1 languages on the public site > AC5: a page's HTML has its language and an hreflang link for itself and each translation; the sitemap lists the same  602ms
   ✓ US-H12.1 languages on the public site > AC6: /<site> opens the browser's first language that the site has, else the first in tree order  668ms
   ✓ US-H12.1 languages on the public site > AC7: a private translation is in no switch, hreflang link or sitemap until it is public  569ms
   ✓ US-H12.2 a public page's HTML holds its text > AC2: links and images have the public URLs of API-PUBLIC-PAGE's links; a link to a private page is plain text  321ms
   ✓ US-H12.2 a public page's HTML holds its text > AC3: an endpoint's HTML holds its title, method, path and description; an API overview's its title and description  314ms
   ✓ US-H12.2 a public page's HTML holds its text > AC4: a crawler that follows the HTML's links from one page reaches every public page, and no other  816ms
   ✓ US-H12.2 a public page's HTML holds its text > AC5: raw HTML in the Markdown is dropped and an unsafe link target is removed  463ms
   ✓ US-H12.3 one audience for all guides > AC4: the public tree, pages, .md views, search, llms.txt and sitemap follow it; a page that sets members stays a 404  398ms
   ✓ US-H12.3 one audience for all guides > AC4: it alone makes a workspace a public site, and opens no API  550ms
   ✓ US-H12.3 one audience for all guides > AC4: the portal's tree marks it, and a reader of its group reads the pages, search and llms.txt; a visitor doesn't  405ms
 ✓ test/audience.test.ts (14 tests) 6119ms
   ✓ US-H5.2 audiences > AC1: an owner sets members, groups or public on each kind of target and inherit clears it; bad input 400, missing 404  405ms
   ✓ US-H5.2 audiences > AC1: below HUB_PUBLISH_ROLE 403 (owner by default, editor when set); public while HUB_PUBLIC_DOCS is off 409  455ms
   ✓ US-H5.2 audiences > AC4: settings follow a page or folder moved with API-GUIDE-MOVE; a move that changes who reads it needs the publish role  439ms
   ✓ US-H5.2 audiences > AC4: an OpenAPI re-sync keeps an endpoint's setting by operationId, else by method and path, and drops removed ones  519ms
   ✓ US-H12.3 one audience for all guides > AC1: { guides: all } is set, read and cleared; a page or folder with no setting on its path inherits it, else members  398ms
   ✓ US-H12.3 one audience for all guides > AC1: setting it needs the publish role, and public needs HUB_PUBLIC_DOCS  416ms
   ✓ US-H12.3 one audience for all guides > AC2: a top folder or page added later, in the hub or as a file a git pull writes, has that audience at once  488ms
   ✓ US-H12.3 one audience for all guides > AC3: a folder or page keeps the audience it sets itself, members included, through a move and the trash  641ms
   ✓ US-H12.3 one audience for all guides > AC5: API-AUDIENCE-GET counts the pages that follow the audience of all guides, for SCR-AUDIENCE-DIALOG  462ms
   ✓ US-H12.3 one audience for all guides > AC6: API-PUBLISH-HISTORY shows each change of it, and none when nothing changes  394ms
   ✓ US-H12.3 one audience for all guides > AC6: moving a page into or out of the audience of all guides needs the publish role when who reads it changes  654ms

 Test Files  2 passed (2)
      Tests  42 passed (42)
   Start at  17:05:06
   Duration  25.40s (transform 740ms, setup 0ms, collect 5.17s, tests 19.40s, environment 0ms, prepare 216ms)
```

## Verify results

verify: pass · commit 53df469f · diff acda13c3 · round 0 · by spec-manager · 2026-12-30 19:27

Run by Melaio, not by a model, on 2026-12-30 19:27: a batch of 3 built stories (US-H12.1, US-H12.3, US-H12.4), in the worktree /Users/duke/Documents/me/beepost-hub-wt/H12-public-site. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 32.9s
- **AC1** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 7.2s
- **AC2** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 7.2s
- **AC3** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 7.2s
- **AC5** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 7.2s; [V5](#v5) `pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx --reporter=verbose` pass · exit 0 · 2.9s
- **AC6** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` pass · exit 0 · 7.2s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — pass · exit 0 · 32.9s · proves US-H12.3/AC4 · also named by US-H12.1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/public.test.ts (28 tests) 19919ms
   ✓ US-H5.4 what search engines and proxies see > a page's own description goes before the start of its text  986ms
   ✓ US-H5.4 what search engines and proxies see > /robots.txt and /sitemap.xml name the public sites only  472ms
   ✓ US-H5.4 what search engines and proxies see > with nothing public, /robots.txt keeps crawlers out and /sitemap.xml is a 404  474ms
   ✓ US-H5.4 public site > AC1: a signed-out visitor gets the public tree and pages, without notebook or import source  496ms
   ✓ US-H5.4 public site > AC1: a public page's URL serves the web UI with its title and description in the head; a private one 404  656ms
   ✓ US-H5.4 public site > AC2: a private page answers the 404 of a missing one; with HUB_PUBLIC_DOCS off every public route answers 404  597ms
   ✓ US-H5.4 public site > a public page's links lead to public URLs, and API-PUBLIC-ASSET serves only the files a public page shows  581ms
   ✓ US-H5.4 public site > AC3: search, the .md views and llms.txt hold the public pages only  642ms
   ✓ US-H5.4 public site > AC4: public responses are cached for a minute, set no cookie and name no env, secret or member  818ms
   ✓ US-H5.4 public site > AC5: no limit by default; beyond HUB_PUBLIC_RATE_LIMIT requests a minute one IP gets 429 with Retry-After  856ms
   ✓ US-H5.4 public site > AC6: a workspace in the trash takes its public pages down at once; restoring it brings them back  482ms
   ✓ US-H12.1 languages on the public site > AC1: API-PUBLIC-TREE lists the languages in tree order with their own name and first public page; none with fewer than two  1256ms
   ✓ US-H12.1 languages on the public site > AC3: a search with lang finds the pages of that language and of none; its counts and suggestion follow  2198ms
   ✓ US-H12.1 languages on the public site > AC5: a page's HTML has its language and an hreflang link for itself and each translation; the sitemap lists the same  1465ms
   ✓ US-H12.1 languages on the public site > AC6: /<site> opens the browser's first language that the site has, else the first in tree order  1336ms
   ✓ US-H12.1 languages on the public site > AC7: a private translation is in no switch, hreflang link or sitemap until it is public  1361ms
   ✓ US-H12.2 a public page's HTML holds its text > AC1: a guide's HTML holds its title as h1 and its Markdown rendered, with tables and the web UI's heading ids  457ms
   ✓ US-H12.2 a public page's HTML holds its text > AC2: links and images have the public URLs of API-PUBLIC-PAGE's links; a link to a private page is plain text  501ms
   ✓ US-H12.2 a public page's HTML holds its text > AC3: an endpoint's HTML holds its title, method, path and description; an API overview's its title and description  535ms
   ✓ US-H12.2 a public page's HTML holds its text > AC4: a crawler that follows the HTML's links from one page reaches every public page, and no other  485ms
   ✓ US-H12.2 a public page's HTML holds its text > AC5: raw HTML in the Markdown is dropped and an unsafe link target is removed  329ms
   ✓ US-H12.2 a public page's HTML holds its text > AC6: a private or missing page answers 404 with the plain index.html, while a public one has its text  639ms
   ✓ US-H12.2 a public page's HTML holds its text > AC8: a page's HTML has its Open Graph title, description and URL  302ms
   ✓ US-H12.3 one audience for all guides > AC4: the public tree, pages, .md views, search, llms.txt and sitemap follow it; a page that sets members stays a 404  483ms
   ✓ US-H12.3 one audience for all guides > AC4: it alone makes a workspace a public site, and opens no API  443ms
   ✓ US-H12.3 one audience for all guides > AC4: the portal's tree marks it, and a reader of its group reads the pages, search and llms.txt; a visitor doesn't  790ms

 Test Files  1 passed (1)
      Tests  28 passed (28)
   Start at  19:31:22
   Duration  30.49s (transform 2.10s, setup 0ms, collect 8.34s, tests 19.92s, environment 0ms, prepare 341ms)
```

### V4

`pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts` — pass · exit 0 · 7.2s · proves US-H12.3/AC1, US-H12.3/AC2, US-H12.3/AC3, US-H12.3/AC5, US-H12.3/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/audience.test.ts (14 tests) 4838ms
   ✓ US-H5.2 audiences > AC1: an owner sets members, groups or public on each kind of target and inherit clears it; bad input 400, missing 404  463ms
   ✓ US-H5.2 audiences > AC1: below HUB_PUBLISH_ROLE 403 (owner by default, editor when set); public while HUB_PUBLIC_DOCS is off 409  642ms
   ✓ US-H5.2 audiences > AC4: settings follow a page or folder moved with API-GUIDE-MOVE; a move that changes who reads it needs the publish role  557ms
   ✓ US-H5.2 audiences > AC4: an OpenAPI re-sync keeps an endpoint's setting by operationId, else by method and path, and drops removed ones  411ms
   ✓ US-H12.3 one audience for all guides > AC1: { guides: all } is set, read and cleared; a page or folder with no setting on its path inherits it, else members  308ms
   ✓ US-H12.3 one audience for all guides > AC3: a folder or page keeps the audience it sets itself, members included, through a move and the trash  315ms
   ✓ US-H12.3 one audience for all guides > AC6: moving a page into or out of the audience of all guides needs the publish role when who reads it changes  377ms

 Test Files  1 passed (1)
      Tests  14 passed (14)
   Start at  19:32:52
   Duration  6.66s (transform 444ms, setup 0ms, collect 1.62s, tests 4.84s, environment 0ms, prepare 45ms)
```

### V5

`pnpm --filter @beepost-hub/web exec vitest run src/portal/AudienceDialog.test.tsx --reporter=verbose` — pass · exit 0 · 2.9s · proves US-H12.3/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/web

 ✓ src/portal/AudienceDialog.test.tsx > US-H5.2 SCR-AUDIENCE-DIALOG > AC5: shows where the inherited audience comes from, disables Public with the reason, and saves a groups audience 152ms
 ✓ src/portal/AudienceDialog.test.tsx > US-H5.2 SCR-AUDIENCE-DIALOG > US-H5.5/AC5: a public page shows its URL with Copy, and a slug field that sets its slug 91ms
 ✓ src/portal/AudienceDialog.test.tsx > US-H5.2 SCR-AUDIENCE-DIALOG > US-H5.5/AC5: an endpoint has no slug field 11ms
 ✓ src/portal/AudienceDialog.test.tsx > US-H5.2 SCR-AUDIENCE-DIALOG > AC5: is read-only for a caller below the publish role 11ms
 ✓ src/portal/AudienceDialog.test.tsx > US-H5.2 SCR-AUDIENCE-DIALOG > AC5: the guide tree marks items whose audience is not members, and a folder's ⋯ menu opens Who can read… 45ms
 ✓ src/portal/AudienceDialog.test.tsx > US-H5.2 SCR-AUDIENCE-DIALOG > AC5: the API sidebar marks the API, tag folders and endpoints, and their ⋯ menus open Who can read… 101ms
 ✓ src/portal/AudienceDialog.test.tsx > US-H12.3 the audience of all guides > AC5: choosing Public says how many pages become public before it is saved 54ms
 ✓ src/portal/AudienceDialog.test.tsx > US-H12.3 the audience of all guides > AC5: one page is counted as one 23ms
 ✓ src/portal/AudienceDialog.test.tsx > US-H12.3 the audience of all guides > AC5: SCR-MANAGE-CONTENT opens the dialog for all guides, and shows the tree's new marks once it is saved 147ms

 Test Files  1 passed (1)
      Tests  9 passed (9)
   Start at  19:32:59
   Duration  2.37s (transform 361ms, setup 181ms, collect 907ms, tests 638ms, environment 326ms, prepare 45ms)
```
