# US-H10.2 — A workspace's logo, site name and brand colour: report

## What changed

- `apps/server/src/db/schema.ts`: the `workspace_brand` table, one row per workspace.
- `apps/server/src/storage/brand.ts` (new): reads, checks and saves the brand.
- `apps/server/src/routes/brand.ts` (new), registered in `app.ts`: API-BRAND-GET and API-BRAND-SET. `auth/roles.ts` opens the first to every reader and the second to owners.
- `apps/server/src/routes/public.ts`: API-PUBLIC-TREE also answers `brand`.
- `apps/web/src/brand.tsx` (new): the colour as CSS variables, the text colour on it, and the logo and name.
- `apps/web/src/portal/PortalShell.tsx` and `apps/web/src/public/PublicDocs.tsx`: the brand in the top bar. `portal.css` derives the darker and softer shades for each theme.
- `apps/web/src/screens/BrandSettings.tsx` (new): the Branding section of SCR-WORKSPACE-SETTINGS, which only owners see.
- `apps/web/src/api.ts` and `apps/web/src/public/api.ts`: the client calls and types.

## Added while writing this report

The tests left parts of two criteria unproven, so these were added:

- **AC3:** the logo's preview, Remove logo, the 100 KB limit, the colour picker, Default colour, and that only owners see the section.
- **AC4:** the brand in the top bars of the portal and the public site, in API-PUBLIC-TREE, and in the rules of both themes.

## Fixed in review

Two accents in `apps/web/src/portal/portal.css` kept the hub's green under a workspace's colour (AC4). Both now come from `--brand`:

- `.tree a.active`, the active sidebar entry: its background, seen in the light theme.
- `.api-list li:hover`: its border, in both themes.

The AC4 test of the accents now fails when `portal.css` holds the hub's green, as `rgba(43, 136, 97, …)` or `#2b8861`. `styles.css` still has it in the login page's glow, which is outside the portal.

## Choices to review

- **"Black" text:** the dark text on a light brand colour is `#0d1117`, the dark theme's background, not pure black.
- **Hover in the dark theme:** the Run button's hover shade is lighter than the brand colour, but its text colour stays the same. White text on a dark brand colour may be hard to read there.
- **Logo by https URL:** the API takes one, but the Branding section only offers a file, as AC3 asks.

## Red

The code was written before these tests, so there was no red run before it. Instead, the tests were run on a temporary copy where the brand code was stubbed: the store saved nothing and answered empty text, the Branding section and the top bar's brand were left out, and the `.portal.branded` rules were removed.

`pnpm --filter @beepost-hub/server exec vitest run test/brand.test.ts`: 4 failed of 4

```
× AC1: no brand until an owner sets one
  AssertionError: expected { Object (color, logo, ...) } to deeply equal { color: null, logo: null, …(2) }
× AC2: a bad colour, a long name or a logo that is no image is refused
  AssertionError: {"color":"red"}: expected 200 to be 400
× AC4: API-PUBLIC-TREE gives a signed-out visitor the brand
  AssertionError: expected { Object (color, logo, ...) } to match object { color: '#ff6600', …(2) }
```

`pnpm --filter @beepost-hub/web exec vitest run src/screens/BrandSettings.test.tsx`: 11 failed of 12

```
× AC3: an owner saves the site name and brand colour
  TestingLibraryElementError: Unable to find role="button" and name "Save branding"
× AC4: SCR-PUBLIC-DOCS shows the logo, name and colour
  TestingLibraryElementError: Unable to find role="link" and name "Acme Docs"
× AC4: the accents come from the brand colour in both themes
  AssertionError: expected '' to contain '--brand: var(--ws-brand)'
```

The one that passed checks that an editor doesn't see the Branding section, which is also true without the code.

The check for the hub's green was run on the real stylesheet before it was fixed, with the same command: 1 failed of 12

```
× AC4: the accents come from the brand colour in both themes
  AssertionError: expected [ …(2) ] to deeply equal []
  + ".tree a.active { background: rgba(43, 136, 97, 0.08); color: var(--brand); font-weight: 500; }",
  + ".api-list li:hover { border-color: rgba(43, 136, 97, 0.45); box-shadow: 0 4px 16px -8px rgba(15, 23, 42, 0.1); }",
```

## Quick gate

Run again on 2026-12-29 at 22:37: the server's commands in the repository, the web app's on a temporary copy with the review's fix applied, before the files were saved here.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0
- Lint: the project has no lint script.

The story's tests were also run:

- `test/brand.test.ts`, in the repository: 4 passed
- `test/roles.test.ts`, in the repository: 825 passed
- `src/screens/BrandSettings.test.tsx`, on that copy: 12 passed of 12, the five "AC4: … shows the logo, name and colour" cases included (SCR-GUIDE-DETAIL, SCR-APIREF-PICKER, SCR-APIREF-OVERVIEW, SCR-APIREF-ENDPOINT, SCR-PUBLIC-DOCS)
- `src/theme.test.tsx` (US-H10.1, reads the same stylesheet), on that copy: 10 passed

Not run: the rest of both suites, e2e, Postgres, and a real browser.

## Evidence

- **AC1** `brand.test.ts` › "AC1 …": all null until an owner sets a brand; `roles.test.ts`: every reader may call API-BRAND-GET
- **AC2** `brand.test.ts` › "AC2 …": set, read back, empty goes back to the default, and each refused value is a 400; `roles.test.ts`: only owners may call API-BRAND-SET
- **AC3** `BrandSettings.test.tsx` › "AC3 …": the section shows to an owner and not to an editor; name and colour saved, by picker and by hex; Default colour; logo previewed, removed and saved; a file over 100 KB refused
- **AC4** `BrandSettings.test.tsx` › "AC4 …": logo, name and colour in the top bar of SCR-GUIDE-DETAIL, SCR-APIREF-PICKER, SCR-APIREF-OVERVIEW, SCR-APIREF-ENDPOINT and SCR-PUBLIC-DOCS, the text colour, the rules of both themes, no hub green written out in `portal.css`; `brand.test.ts` › "AC4 …": `brand` in API-PUBLIC-TREE

The theme test reads the stylesheet; it doesn't judge how the page looks. The quick gate builds and typechecks but proves no criterion: the commands below do, and Verify ticks the criteria from them.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/brand.test.ts` — US-H10.2/AC1, US-H10.2/AC2, US-H10.2/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H10.2/AC1, US-H10.2/AC2
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/BrandSettings.test.tsx` — US-H10.2/AC3, US-H10.2/AC4

## Left to do

- By hand, in a browser: set a logo and a dark and a light brand colour, then look at the portal and the public site in both themes, the Run button's hover included.

## Follow-ups

- The Run button's text on hover in the dark theme with a dark brand colour (see Choices to review): no criterion covers it.
- `apps/web/src/theme.test.tsx` (US-H10.1) names the screen at `/w/w/api` SCR-APIREF-LIST; its ID is SCR-APIREF-PICKER.

## Outside touches

None.

## Verify results

verify: pass · commit 2782c748 · diff d29386cd · round 0 · by spec-manager · 2026-12-29 22:38

Run by Melaio, not by a model, on 2026-12-29 22:38: a batch of 1 built story (US-H10.2), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/brand.test.ts` pass · exit 0 · 2.9s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.4s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/brand.test.ts` pass · exit 0 · 2.9s; [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 12.4s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/brand.test.ts` pass · exit 0 · 2.9s; [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/screens/BrandSettings.test.tsx` pass · exit 0 · 2.7s
- **AC3** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/screens/BrandSettings.test.tsx` pass · exit 0 · 2.7s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/brand.test.ts` — pass · exit 0 · 2.9s · proves US-H10.2/AC1, US-H10.2/AC2, US-H10.2/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/brand.test.ts (4 tests) 459ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  22:38:29
   Duration  2.24s (transform 512ms, setup 0ms, collect 1.55s, tests 459ms, environment 0ms, prepare 68ms)
```

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 12.4s · proves US-H10.2/AC1, US-H10.2/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (825 tests) 8279ms

 Test Files  1 passed (1)
      Tests  825 passed (825)
   Start at  22:38:33
   Duration  11.71s (transform 1.05s, setup 0ms, collect 3.06s, tests 8.28s, environment 0ms, prepare 108ms)
```

### V3

`pnpm --filter @beepost-hub/web exec vitest run src/screens/BrandSettings.test.tsx` — pass · exit 0 · 2.7s · proves US-H10.2/AC3, US-H10.2/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/screens/BrandSettings.test.tsx (12 tests) 359ms

 Test Files  1 passed (1)
      Tests  12 passed (12)
   Start at  22:38:45
   Duration  2.15s (transform 383ms, setup 204ms, collect 837ms, tests 359ms, environment 414ms, prepare 54ms)
```
