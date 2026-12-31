# US-H12.2 — A public page's HTML holds its text: report

## What changed

- `apps/server/src/routes/pagehtml.ts` (new): a page's title, Markdown and the site's links as HTML.
- `apps/server/src/routes/public.ts`: the HTML head comes with the page's `body`. The list of public APIs is now one method, used by API-PUBLIC-TREE and the page's links. `alternates` takes the tree and links its callers already read.
- `apps/server/src/routes/web.ts`: the Open Graph tags, and the body inside `#root`.
- `apps/server/package.json`: `react`, `react-dom`, `react-markdown` and `remark-gfm`, with the types of the first two, in the ranges `apps/web` has.
- `apps/server/test/public.test.ts`: 7 new tests. `apps/web/e2e/public.spec.ts`: 1 new test.
- `apps/web/src/main.tsx` did not need a change: `createRoot` clears `#root` when it renders.

## Choices to review

- **The web UI's renderer on the server:** react-markdown gives the same rules for raw HTML, unsafe links and tables as SCR-PUBLIC-DOCS. The handling of links and heading ids is a smaller version of the web UI's `guideMarkdown`, which lives in `apps/web`.
- **API pages:** their text is the Markdown of API-PUBLIC-MARKDOWN, so the parameters, responses and code samples are in the HTML too.
- **Links to the site's pages:** each page links to every public guide and API overview, and an API's pages to its public endpoints. `/<site>` of a site without languages has these links too.
- **An image that is private, missing or unsafe** is left out.
- **Cache:** the HTML of a page's text is kept in memory, at most 20 million characters, by a hash of its Markdown and links. A changed page or audience is therefore rendered again.

## Red

<!-- melaio:red-run -->
Melaio ran the story's Seam command after its tests phase, before any code.

- Result: `red`
- Stubs, for the code phase to fill: `pnpm-lock.yaml`, `apps/server/src/routes/pagehtml.ts`

- Command: `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts`
- Exit code: 1
- Last 30 lines of its output:

```text
[32m- Expected[39m
[31m+ Received[39m

[32m- {[39m
[32m-   "description": "Say &quot;hi&quot; &amp; go.",[39m
[32m-   "title": StringContaining "Share me",[39m
[32m-   "url": "https://docs.example.com/acme/start/card",[39m
[32m- }[39m
[31m+ {}[39m

 ❯ test/public.test.ts:657:48
    655|       [...body.slice(0, body.indexOf("</head>")).matchAll(/<meta\b[^>]…
    656|     );
    657|     expect(og(await html("/acme/start/card"))).toMatchObject({
       |                                                ^
    658|       title: expect.stringContaining("Share me"), description: "Say &q…
    659|     });

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[7/7]⎯


 Test Files  1 failed (1)
      Tests  7 failed | 18 passed (25)
   Start at  16:53:01
   Duration  33.76s (transform 1.46s, setup 0ms, collect 5.50s, tests 27.64s, environment 0ms, prepare 124ms)

Error: ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL

  × "pnpm recursive exec" failed in /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server
```

## Quick gate

Run on this worktree with the final code, after `pnpm install --frozen-lockfile`:

- `pnpm --filter @beepost-hub/server typecheck`: passed
- `pnpm --filter @beepost-hub/server build`: passed
- `pnpm --filter @beepost-hub/web typecheck`: passed
- Lint: the project has no lint command

The story's tests, on the same files:

- `test/public.test.ts` on SQLite: 25 passed
- `e2e/public.spec.ts` in Chromium: 3 passed

Before Melaio's red run, the same code also passed `test/slugs.test.ts`, `test/web-ui-api.test.ts` and `test/comments-access.test.ts`, which read this HTML too, in a temporary copy of the worktree. Those three were not run again on the final files.

## Speed

The spec asks for under 100 ms p95 for a public page of 100 KB of Markdown. Measured over 100 requests in a row, with a load average of about 20 on the computer:

| | First | p50 | p95 |
| --- | --- | --- | --- |
| `GET /<site>/<page>`, 100 KB | 436 ms | 57 ms | 102 ms |
| API-PUBLIC-PAGE of the same page, for comparison | 37 ms | 45 ms | 193 ms |

Without the cache, p50 was 422 ms and p95 891 ms. The limit is not proved: measure again on a quiet computer. The first read after a change or a restart is above it.

## Evidence

- **AC1** `public.test.ts` › "AC1: a guide's HTML holds its title as h1 …"
- **AC2** `public.test.ts` › "AC2: links and images have the public URLs …"
- **AC3** `public.test.ts` › "AC3: an endpoint's HTML holds its title, method, path and description …"
- **AC4** `public.test.ts` › "AC4: a crawler that follows the HTML's links …": it finds exactly the pages of the sitemap
- **AC5** `public.test.ts` › "AC5: raw HTML in the Markdown is dropped …"
- **AC6** `public.test.ts` › "AC6: a private or missing page answers 404 …"
- **AC7** `public.spec.ts` › "US-H12.2/AC7: the web UI replaces the text …", without the two 401s named in the story's Decisions
- **AC8** `public.test.ts` › "AC8: a page's HTML has its Open Graph title …"

All eight are ticked in the story: these tests passed on the final code (see Quick gate).

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — US-H12.2/AC1, US-H12.2/AC2, US-H12.2/AC3, US-H12.2/AC4, US-H12.2/AC5, US-H12.2/AC6, US-H12.2/AC8
- `pnpm --filter @beepost-hub/web exec playwright test e2e/public.spec.ts` — US-H12.2/AC7

## Outside touches

- `pnpm-lock.yaml`: the server's new dependencies, written by `pnpm install`. No package version is new to the project.

## Follow-ups

- SCR-PUBLIC-DOCS asks for API-AUTH-ME and API-HUB-CONFIG when signed out, and the browser logs their 401 on every page.
- Measure the speed on a quiet computer. If the first read matters, a page could be rendered when it is saved.

## Green

<!-- melaio:green-run -->
Melaio ran the story's Seam command again after its code phase.

- Command: `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts`
- Exit code: 0
- Last 30 lines of its output:

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/public.test.ts (25 tests) 7608ms
   ✓ US-H5.4 what search engines and proxies see > a page's own description goes before the start of its text  400ms
   ✓ US-H5.4 public site > AC1: a public page's URL serves the web UI with its title and description in the head; a private one 404  302ms
   ✓ US-H5.4 public site > AC4: public responses are cached for a minute, set no cookie and name no env, secret or member  300ms
   ✓ US-H12.1 languages on the public site > AC1: API-PUBLIC-TREE lists the languages in tree order with their own name and first public page; none with fewer than two  449ms
   ✓ US-H12.1 languages on the public site > AC3: a search with lang finds the pages of that language and of none; its counts and suggestion follow  773ms
   ✓ US-H12.1 languages on the public site > AC5: a page's HTML has its language and an hreflang link for itself and each translation; the sitemap lists the same  501ms
   ✓ US-H12.1 languages on the public site > AC6: /<site> opens the browser's first language that the site has, else the first in tree order  507ms
   ✓ US-H12.1 languages on the public site > AC7: a private translation is in no switch, hreflang link or sitemap until it is public  481ms
   ✓ US-H12.2 a public page's HTML holds its text > AC3: an endpoint's HTML holds its title, method, path and description; an API overview's its title and description  429ms
   ✓ US-H12.2 a public page's HTML holds its text > AC4: a crawler that follows the HTML's links from one page reaches every public page, and no other  427ms

 Test Files  1 passed (1)
      Tests  25 passed (25)
   Start at  16:56:34
   Duration  9.14s (transform 397ms, setup 0ms, collect 1.35s, tests 7.61s, environment 0ms, prepare 42ms)
```

## Verify results

verify: pass · commit 53df469f · diff f24c273a · round 0 · by spec-manager · 2026-12-30 17:05

Run by Melaio, not by a model, on 2026-12-30 17:05: a batch of 3 built stories (US-H12.1, US-H12.2, US-H12.3), in the worktree /Users/duke/Documents/me/beepost-hub-wt/H12-public-site. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 37.4s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 37.4s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 37.4s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 37.4s
- **AC5** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 37.4s
- **AC6** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 37.4s
- **AC8** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 37.4s
- **AC7** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/web exec playwright test e2e/public.spec.ts` pass · exit 0 · 35.8s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — pass · exit 0 · 37.4s · proves US-H12.2/AC1, US-H12.2/AC2, US-H12.2/AC3, US-H12.2/AC4, US-H12.2/AC5, US-H12.2/AC6, US-H12.2/AC8 · also named by US-H12.1, US-H12.3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/public.test.ts (28 tests) 33315ms
   ✓ US-H5.4 what search engines and proxies see > a page's own description goes before the start of its text  3288ms
   ✓ US-H5.4 what search engines and proxies see > /robots.txt and /sitemap.xml name the public sites only  3479ms
   ✓ US-H5.4 what search engines and proxies see > with nothing public, /robots.txt keeps crawlers out and /sitemap.xml is a 404  3740ms
   ✓ US-H5.4 what search engines and proxies see > HUB_TRUST_PROXY: each visitor behind the proxy has their own rate limit; without it the header is ignored  600ms
   ✓ US-H5.4 public site > AC1: a signed-out visitor gets the public tree and pages, without notebook or import source  1759ms
   ✓ US-H5.4 public site > AC1: a public page's URL serves the web UI with its title and description in the head; a private one 404  754ms
   ✓ US-H5.4 public site > AC2: a private page answers the 404 of a missing one; with HUB_PUBLIC_DOCS off every public route answers 404  909ms
   ✓ US-H5.4 public site > a public page's links lead to public URLs, and API-PUBLIC-ASSET serves only the files a public page shows  686ms
   ✓ US-H5.4 public site > AC3: search, the .md views and llms.txt hold the public pages only  935ms
   ✓ US-H5.4 public site > AC4: public responses are cached for a minute, set no cookie and name no env, secret or member  749ms
   ✓ US-H5.4 public site > AC5: no limit by default; beyond HUB_PUBLIC_RATE_LIMIT requests a minute one IP gets 429 with Retry-After  741ms
   ✓ US-H5.4 public site > AC6: a workspace in the trash takes its public pages down at once; restoring it brings them back  696ms
   ✓ US-H12.1 languages on the public site > AC1: API-PUBLIC-TREE lists the languages in tree order with their own name and first public page; none with fewer than two  1330ms
   ✓ US-H12.1 languages on the public site > AC3: a search with lang finds the pages of that language and of none; its counts and suggestion follow  1562ms
   ✓ US-H12.1 languages on the public site > AC5: a page's HTML has its language and an hreflang link for itself and each translation; the sitemap lists the same  1013ms
   ✓ US-H12.1 languages on the public site > AC6: /<site> opens the browser's first language that the site has, else the first in tree order  1051ms
   ✓ US-H12.1 languages on the public site > AC7: a private translation is in no switch, hreflang link or sitemap until it is public  1370ms
   ✓ US-H12.2 a public page's HTML holds its text > AC1: a guide's HTML holds its title as h1 and its Markdown rendered, with tables and the web UI's heading ids  903ms
   ✓ US-H12.2 a public page's HTML holds its text > AC2: links and images have the public URLs of API-PUBLIC-PAGE's links; a link to a private page is plain text  910ms
   ✓ US-H12.2 a public page's HTML holds its text > AC3: an endpoint's HTML holds its title, method, path and description; an API overview's its title and description  1194ms
   ✓ US-H12.2 a public page's HTML holds its text > AC4: a crawler that follows the HTML's links from one page reaches every public page, and no other  1577ms
   ✓ US-H12.2 a public page's HTML holds its text > AC5: raw HTML in the Markdown is dropped and an unsafe link target is removed  708ms
   ✓ US-H12.2 a public page's HTML holds its text > AC6: a private or missing page answers 404 with the plain index.html, while a public one has its text  627ms
   ✓ US-H12.2 a public page's HTML holds its text > AC8: a page's HTML has its Open Graph title, description and URL  486ms
   ✓ US-H12.3 one audience for all guides > AC4: the public tree, pages, .md views, search, llms.txt and sitemap follow it; a page that sets members stays a 404  1104ms
   ✓ US-H12.3 one audience for all guides > AC4: it alone makes a workspace a public site, and opens no API  562ms
   ✓ US-H12.3 one audience for all guides > AC4: the portal's tree marks it, and a reader of its group reads the pages, search and llms.txt; a visitor doesn't  564ms

 Test Files  1 passed (1)
      Tests  28 passed (28)
   Start at  17:05:34
   Duration  36.63s (transform 786ms, setup 0ms, collect 3.01s, tests 33.32s, environment 0ms, prepare 80ms)
```

### V4

`pnpm --filter @beepost-hub/web exec playwright test e2e/public.spec.ts` — pass · exit 0 · 35.8s · proves US-H12.2/AC7

```text
[WebServer] $ vite build
[WebServer] [plugin vite:reporter] 
[WebServer] (!) /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/web/src/beepost/melaio/lib/beequest/save.ts is dynamically imported by /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/web/src/beepost/melaio/lib/beequest/run.ts, /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/web/src/beepost/melaio/lib/beequest/run.ts but also statically imported by /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/web/src/beepost/melaio/screens/beequest/SaveStep.tsx, dynamic import will not move module into another chunk.
[WebServer] 
[WebServer] 
[WebServer] (!) Some chunks are larger than 500 kB after minification. Consider:
[WebServer] - Using dynamic import() to code-split the application
[WebServer] - Use build.rollupOptions.output.manualChunks to improve chunking: https://rollupjs.org/configuration-options/#output-manualchunks
[WebServer] - Adjust chunk size limit for this warning via build.chunkSizeWarningLimit.
[WebServer] $ node --no-node-snapshot --import tsx src/main.ts

Running 3 tests using 1 worker

  ✓  1 [chromium] › e2e/public.spec.ts:59:1 › AC7: a signed-out visitor reads a public page with Sign in, without Manage, Run or private pages (543ms)
  ✓  2 [chromium] › e2e/public.spec.ts:77:1 › AC7: a signed-in member opening a public URL sees the same page (519ms)
  ✓  3 [chromium] › e2e/public.spec.ts:88:1 › US-H12.2/AC7: the web UI replaces the text of the page's HTML, with no error in the console (395ms)

  3 passed (34.6s)
```
