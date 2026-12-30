# Report — US-H5.4 Public pages for signed-out visitors

## What changed

- `apps/server/src/routes/public.ts`:
  - `PublicSite` resolves a site, its public sight and its pages, and owns the rate limiter.
  - Routes: API-PUBLIC-TREE (`/api/public/:site`), API-PUBLIC-PAGE (`/page?path=`), API-PUBLIC-SEARCH, API-PUBLIC-MARKDOWN (`/<site>/….md`) and API-PUBLIC-LLMS (`/<site>/llms.txt`).
  - An `onRequest` hook applies the rate limit. An `onSend` hook sets `Cache-Control: public, max-age=60` and removes any `Set-Cookie`.
  - Guide pages leave out `updatedBy`. API pages carry no notebook and no import source.
- `apps/server/src/routes/web.ts`: a public page's URL serves `index.html` with the title and description in the head. A hidden or missing page gets the plain file with a 404. The app's own paths are served as before.
- `apps/server/src/auth/ratelimit.ts`: `RateLimit` counts per IP and per minute, read from `HUB_PUBLIC_RATE_LIMIT` (default 120). Over the limit it answers 429 with `Retry-After`.
- `apps/server/src/storage/audience.ts`: `publicSight(ws)` is undefined when public docs are off or the workspace is in the trash. `docsIn(ws, sight)` is now shared by reader search and public search.
- `apps/server/src/routes/markdown.ts` exports the page and llms.txt builders so the public routes can reuse them.
- `auth/roles.ts`: the five API-PUBLIC-* rows are `public`. `config.ts`, `main.ts`, `app.ts`, `.env.example` and `README.md` add `HUB_PUBLIC_RATE_LIMIT`.
- Web:
  - `src/public/api.ts` and `src/public/PublicDocs.tsx` add SCR-PUBLIC-DOCS: the portal shell with a "Public docs" sidebar and search, a Sign in link (or "Your workspaces" when signed in), and no Manage, Run or Try it.
  - `App.tsx` serves `/:site/*` outside the signed-in routes.
  - `ApiRefPage.tsx` exports `OverviewView` and `EndpointView` for reuse.

### Run of 2026-12-29

The code above was already in the working tree and no product code changed. The tests were strengthened:

- `public.test.ts`: AC4 seeds a named member who wrote a public page, a shared variable and a secret. AC2 also covers the HTML URL with `HUB_PUBLIC_DOCS` off. AC5 checks the default of 120. The HTML page is checked for cookies, and AC3 checks the search status.
- `public.spec.ts`: AC7 opens an endpoint page, where a member would get Run. The old check looked for Run on a guide page, which never has it.

## Red

The code existed before this run, so the red was reconstructed in a temporary copy of the repository with the behaviour stubbed out.

Server (AC1–AC6), with `publicSight()` returning `undefined`: `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts`

```
× AC1: a signed-out visitor gets the public tree and pages… → {"error":"no public site acme"}: expected 404 to be 200
× AC1: a public page's URL serves the web UI… → expected 404 to be 200
× AC2: … → expected { error: 'no public site acme' } to deeply equal { error: 'no guide start/secret' }
× AC3: search, the .md views and llms.txt hold the public pages only
× AC4: … → /api/public/acme/page?path=start/team: {"error":"no public site acme"}: expected 404 to be 200
× AC5: … → expected 404 to be 200
× AC6: … → expected 404 to be 200
Tests  7 failed (7)
```

In the first run AC3 stopped on a `TypeError` while reading the 404 body. It was given a status check and run again: 7 failed (7).

Web (AC7), with `canRun` turned on in `PublicDocs.tsx`: `playwright test e2e/public.spec.ts`

```
✘ AC7: a signed-out visitor reads a public page with Sign in, without Manage, Run or private pages
  Error: expect(locator).toHaveCount(expected) failed
  Locator:  getByText('Run', { exact: true })
  Expected: 0
  Received: 1
1 failed, 1 did not run
```

The tests are serial, so the signed-in member's test did not run in the red.

## Quick gate

Run on 2026-12-29 in the temporary copy, with the same source as the working tree, which also holds later stories' uncommitted changes.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0
- Lint: the project has no lint script.

The story's own tests, run beside the gate:

- `public.test.ts`: 7 passed.
- `roles.test.ts`: 825 passed.
- `e2e/public.spec.ts`: 2 passed.

Not run: Postgres, and the rest of the server, web and e2e suites.

## Evidence

- **AC1** `public.test.ts` › both "AC1" tests: the tree and pages hold public content only, and the page's HTML has its title and description.
- **AC2** `public.test.ts` › "AC2 …": a private page gives the 404 of a missing one, and with the switch off the JSON, `.md` and `llms.txt` routes answer 404. The second "AC1" test checks the HTML URL with the switch off.
- **AC3** `public.test.ts` › "AC3 …": search, `.md` and `llms.txt` hold public pages only.
- **AC4** `public.test.ts` › "AC4 …": ten public calls, signed out and with a member's session, send `public, max-age=60`, set no cookie and hold none of the seeded emails, member name, variable, secret name or values.
- **AC5** `public.test.ts` › "AC5 …": the default is 120, and with a limit of 3 the fourth request gets 429 with `Retry-After`.
- **AC6** `public.test.ts` › "AC6 …": trashing the workspace gives 404 at once, and restoring it brings the page and its search hit back.
- **AC7** `public.spec.ts` › both "AC7" tests: a guide and an endpoint page without Manage or Run, signed out (with Sign in) and as a member.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — US-H5.4/AC1, US-H5.4/AC2, US-H5.4/AC3, US-H5.4/AC4, US-H5.4/AC5, US-H5.4/AC6
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H5.4/AC2
- `pnpm --filter @beepost-hub/web exec playwright test e2e/public.spec.ts` — US-H5.4/AC7

## Outside touches

None.

## First run, when the story was built

| AC | Evidence |
|---|---|
| AC1 | `public.test.ts` › "AC1: a signed-out visitor gets the public tree and pages…": the tree has only `start` and `start/quick` plus the API `billing`. Guide and API pages answer 200 without `updatedBy`, notebook or source. › "AC1: a public page's URL serves the web UI…": `<title>start/quick · acme</title>` and the meta description, with the public cache header. Private pages, a hidden endpoint and an unknown site answer 404. |
| AC2 | › "AC2 …": a private page gives the exact error of a missing one, even with a member's session. With `publicDocs: false` all five routes answer `no public site acme`. |
| AC3 | › "AC3 …": search hits and counts come from public pages only, there are no collections, and no "did you mean" word comes from a private page. The `.md` views are filtered the same way. `llms.txt` lists only public pages and endpoints. |
| AC4 | › "AC4 …": six public calls, made anonymously and with a member's session, each send `public, max-age=60`, set no cookie and don't contain the member's email. Env and secret names weren't tested then; they are since the run of 2026-12-29. |
| AC5 | › "AC5 …": with a limit of 3, the fourth request (to `llms.txt`) answers 429 with `Retry-After` > 0. Member routes aren't counted. |
| AC6 | › "AC6 …": trashing the workspace makes its page and `llms.txt` answer 404. Restoring it through `/api/trash/:id/restore` brings back the page and its search hit. |
| AC7 | `e2e/public.spec.ts` › "AC7: a signed-out visitor reads a public page…": Sign in is shown; Manage, Run and the private guide aren't. › "AC7: a signed-in member opening a public URL sees the same page". |

`roles.test.ts`: the five public rows answer 404 from every caller while the site doesn't exist.

### Commands and results

- `pnpm -r exec tsc --noEmit`: no errors.
- `cd apps/server && npx vitest run`: 28 files, **609 passed, 0 failed**.
- `cd apps/web && npx vitest run`: 13 files, **73 passed, 0 failed**.
- `cd apps/web && npx playwright test e2e/public.spec.ts`: **2 passed**.

## Left out and follow-ups

- The site is the workspace name until US-H5.5. Workspaces named after app paths (`w`, `api`, `admin`, `account`, `login`, `trash`, `assets`, `setup`) can't be public sites, and a guide folder named `api` is hidden behind the API pages. US-H5.5 slugs fix both.
- Any unknown first path segment now opens the public screen, which shows its "doesn't exist or isn't public" page, instead of redirecting to `/`.
- The rate limit lives in memory, per process, keyed on `req.ip`. Several replicas each count on their own, and a hub behind a reverse proxy needs `trustProxy` so `req.ip` is the visitor's address.
- The suite was run on SQLite only; the Postgres run (`HUB_DATABASE_URL`) is still to do.

## Verify results

verify: pass · commit 2782c748 · diff 5b896cd7 · round 0 · by spec-manager · 2026-12-29 22:44

Run by Melaio, not by a model, on 2026-12-29 22:44: a batch of 6 built stories (US-H5.1, US-H5.2, US-H5.3, US-H5.4, US-H5.5, US-H5.6), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC2** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.4s; [V14](#v14) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 6.5s
- **AC1** ticked by Verify — [V14](#v14) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 6.5s
- **AC3** ticked by Verify — [V14](#v14) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 6.5s
- **AC4** ticked by Verify — [V14](#v14) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 6.5s
- **AC5** ticked by Verify — [V14](#v14) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 6.5s
- **AC6** ticked by Verify — [V14](#v14) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 6.5s
- **AC7** ticked by Verify — [V15](#v15) `pnpm --filter @beepost-hub/web exec playwright test e2e/public.spec.ts` pass · exit 0 · 19.7s

### V6

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.4s · proves US-H5.4/AC2 · also named by US-H5.2, US-H5.5, US-H5.6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 9922ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:45:14
   Duration  11.81s (transform 520ms, setup 0ms, collect 1.65s, tests 9.92s, environment 0ms, prepare 49ms)
```

### V14

`pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — pass · exit 0 · 6.5s · proves US-H5.4/AC1, US-H5.4/AC2, US-H5.4/AC3, US-H5.4/AC4, US-H5.4/AC5, US-H5.4/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/public.test.ts (7 tests) 2500ms
   ✓ US-H5.4 public site > AC1: a signed-out visitor gets the public tree and pages, without notebook or import source  508ms
   ✓ US-H5.4 public site > AC1: a public page's URL serves the web UI with its title and description in the head; a private one 404  340ms
   ✓ US-H5.4 public site > AC2: a private page answers the 404 of a missing one; with HUB_PUBLIC_DOCS off every public route answers 404  426ms
   ✓ US-H5.4 public site > AC3: search, the .md views and llms.txt hold the public pages only  326ms
   ✓ US-H5.4 public site > AC4: public responses are cached for a minute, set no cookie and name no env, secret or member  391ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  22:46:57
   Duration  5.48s (transform 862ms, setup 0ms, collect 2.55s, tests 2.50s, environment 0ms, prepare 130ms)
```

### V15

`pnpm --filter @beepost-hub/web exec playwright test e2e/public.spec.ts` — pass · exit 0 · 19.7s · proves US-H5.4/AC7

```text
[WebServer] $ vite build
[WebServer] [plugin vite:reporter] 
[WebServer] (!) /Users/duke/Documents/me/beepost-hub/apps/web/src/beepost/melaio/lib/beequest/save.ts is dynamically imported by /Users/duke/Documents/me/beepost-hub/apps/web/src/beepost/melaio/lib/beequest/run.ts, /Users/duke/Documents/me/beepost-hub/apps/web/src/beepost/melaio/lib/beequest/run.ts but also statically imported by /Users/duke/Documents/me/beepost-hub/apps/web/src/beepost/melaio/screens/beequest/SaveStep.tsx, dynamic import will not move module into another chunk.
[WebServer] 
[WebServer] 
[WebServer] (!) Some chunks are larger than 500 kB after minification. Consider:
[WebServer] - Using dynamic import() to code-split the application
[WebServer] - Use build.rollupOptions.output.manualChunks to improve chunking: https://rollupjs.org/configuration-options/#output-manualchunks
[WebServer] - Adjust chunk size limit for this warning via build.chunkSizeWarningLimit.
[WebServer] $ node --no-node-snapshot --import tsx src/main.ts

Running 2 tests using 1 worker

  ✓  1 [chromium] › e2e/public.spec.ts:58:1 › AC7: a signed-out visitor reads a public page with Sign in, without Manage, Run or private pages (411ms)
  ✓  2 [chromium] › e2e/public.spec.ts:76:1 › AC7: a signed-in member opening a public URL sees the same page (397ms)

  2 passed (19.1s)
```
