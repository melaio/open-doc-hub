# US-H10.1 — System, Light and Dark themes: report

## What changed

- `apps/web/src/theme.ts` (new): the choice, kept in localStorage (`odh-theme`) and set as `data-theme` on `<html>`. System follows the OS while the page is open.
- `apps/web/src/ThemeToggle.tsx` (new), with its icons in `Icon.tsx`: the "Theme: <current>" button, in the top bars of `Layout.tsx`, `PortalShell.tsx` and `PublicDocs.tsx`.
- `apps/web/index.html`: a small script in the head sets the theme before the first paint. `main.tsx` sets it again and starts following the OS.
- `apps/web/src/styles.css`: the dark value of each colour token.
- `apps/web/src/portal/portal.css`: the dark value of the colours written outside the tokens.
- `apps/web/src/theme.test.tsx` (new): 10 tests.

## Fixed while writing this report

The code passed the gate, but two criteria were not met:

- **AC2:** only `main.tsx`, a deferred module, set the theme, so a light page could paint first. The script in `index.html` fixes it.
- **AC3:** 30 colours of `portal.css` had no dark value: borders, hover states, the code switch, the endpoint's host, the comment count. The dark rule for code tabs also hid the active tab's accent colour.

## Choices to review

- **Rule written twice:** the script in `index.html` repeats the key and the rule of `theme.ts`, because it must run before any module loads. A test runs that script against choices saved by `theme.ts`.
- **Mermaid diagrams:** they keep their light colours (spec, Out of scope), so their box stays white in the dark theme.
- **Same colour in both themes:** the test lists the few that are meant to be, such as the method badges' tints and the comment highlights.

## Quick gate

Run on a temporary copy of the workspace with these changes applied, before the files were saved here.

- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0
- Lint: the project has no lint script.

The story's test file was also run on that copy: `src/theme.test.tsx`, 10 passed. Before the fixes, 2 of the 10 failed: the first paint (AC2) and the colours outside the tokens (AC3).

Not run: the rest of the web suite, e2e, and a real browser.

## Evidence

| AC | Evidence |
|---|---|
| AC1 | `theme.test.tsx` › "AC1 …": no choice follows the OS, also when it changes while open; a choice stops it |
| AC2 | `theme.test.tsx` › "AC2 …": the order and the kept choice; the button in the top bar of SCR-MANAGE-SHELL, SCR-WORKSPACE-LIST, SCR-GUIDE-DETAIL, SCR-APIREF-LIST and SCR-PUBLIC-DOCS; the script in the head of `index.html` |
| AC3 | `theme.test.tsx` › "US-H10.1/AC3 …": each colour token, and each colour written outside them in `styles.css` and `portal.css`, has a dark value |

The AC3 tests read the stylesheets. They don't judge how the page looks or its contrast.

## Verify

- `pnpm --filter @beepost-hub/web exec vitest run src/theme.test.tsx` — US-H10.1/AC1, US-H10.1/AC2, US-H10.1/AC3

## Left to do

- By hand, in a browser: look at the portal, a manage screen and the public site in the dark theme, and reload to see that nothing flashes.

## Outside touches

- `apps/web/index.html`: the script that sets the theme before the first paint (AC2).

## Verify results

verify: pass · commit 2782c748 · diff 49253461 · round 0 · by spec-manager · 2026-12-29 22:31

Run by Melaio, not by a model, on 2026-12-29 22:31: a batch of 2 built stories (US-H10.1, US-H10.2), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/web exec vitest run src/theme.test.tsx` pass · exit 0 · 2.9s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/web exec vitest run src/theme.test.tsx` pass · exit 0 · 2.9s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/web exec vitest run src/theme.test.tsx` pass · exit 0 · 2.9s

### V1

`pnpm --filter @beepost-hub/web exec vitest run src/theme.test.tsx` — pass · exit 0 · 2.9s · proves US-H10.1/AC1, US-H10.1/AC2, US-H10.1/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/theme.test.tsx (10 tests) 150ms

 Test Files  1 passed (1)
      Tests  10 passed (10)
   Start at  22:31:20
   Duration  2.18s (transform 501ms, setup 204ms, collect 1.03s, tests 150ms, environment 429ms, prepare 82ms)
```
