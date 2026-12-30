# US-H11.3 — Spec list by branch: report

## What changed

- `apps/server/src/specs/lists.ts`: `SpecLists` reads a branch's specs with `@beepost-hub/specs`. It keeps the lists of the 16 most recently used commits.
- `apps/server/src/specs/repos.ts`: `reader` gives read access to a repository's clone.
- `apps/server/src/routes/specs.ts`, `auth/roles.ts`, `app.ts`: API-SPEC-LIST, `GET /api/workspaces/:ws/spec-repos/:id/specs?ref=<branch>`, for every member.
- `apps/web/src/specs/SpecList.tsx`, `apps/web/src/specs/api.ts`, `App.tsx`: SCR-SPEC-LIST at `/w/:ws/specs` and `/w/:ws/specs/:repo?branch=<branch>`.
- `apps/web/src/portal/PortalShell.tsx`: the Specs tab.

## Choices to review

- `/w/:ws/specs` opens the oldest attached repository. With several, a Repository selector switches between them and drops the branch from the URL.
- Only a branch's name is accepted in `ref`. A commit id or another git expression answers 404.
- When the hub's clone is missing, after a database restore for example, API-SPEC-LIST answers 503 until the next fetch makes it again. No test covers this.
- Group readers don't get the tab: the spec puts them out of scope. For members, each portal page makes one more request, API-SPECREPO-LIST.
- Titles are not links yet: the spec pages are US-H11.4.

## Quick gate

Run on a temporary copy of the repository with this story's changes applied, before the files were saved here.

- `pnpm install --frozen-lockfile`: done, the lockfile matches
- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0
- Lint: the project has no lint script.

The tests were also run once on that copy, on SQLite:

- `specs.test.ts`: 8 passed, the 150 specs in under 1 s included
- `roles.test.ts`: 758 passed
- `spec-repos.test.ts` (US-H11.2, whose class got `reader`): 16 passed
- `pnpm --filter @beepost-hub/web test` (the whole web suite): 202 passed

Nothing was run on Postgres or against a real GitHub or GitLab, and the Docker image was not built.

## Evidence

| AC | Evidence |
|---|---|
| AC1 | `specs.test.ts` › "AC1 …": id, title, status, stories done; a viewer reads, a non-member gets 404. `SpecList.test.tsx` › "AC1 …" |
| AC2 | `specs.test.ts` › "AC2 …": another branch, 404 for one that is gone, the new commit after a push. `SpecList.test.tsx` › "AC2 …": the URL opened by another member, the link to the default branch |
| AC3 | `SpecList.test.tsx` › "AC3 …" |
| AC4 | `SpecList.test.tsx` › "AC4 …" |
| AC5 | `specs.test.ts` › "AC5 …": matched by id, archived and renamed folders included. `SpecList.test.tsx` › "AC5 …": the label |
| AC6 | `specs.test.ts` › "AC6 …" and `SpecList.test.tsx` › "AC6 …" |
| AC7 | `SpecList.test.tsx` › "AC7 …": every role, no repository, a group reader, several repositories |

## Verify

- `pnpm install --frozen-lockfile && pnpm --filter @beepost-hub/server exec vitest run test/specs.test.ts test/roles.test.ts` — US-H11.3/AC1, US-H11.3/AC2, US-H11.3/AC5, US-H11.3/AC6
- `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecList.test.tsx` — US-H11.3/AC1, US-H11.3/AC2, US-H11.3/AC3, US-H11.3/AC4, US-H11.3/AC5, US-H11.3/AC6, US-H11.3/AC7

## Outside touches

- `apps/server/package.json`: the server depends on `@beepost-hub/specs` to read the specs.
- `pnpm-lock.yaml`: the same dependency, or `pnpm install --frozen-lockfile` fails.
- `Dockerfile`: copies the package's `package.json` in both install stages, which the image's frozen install needs.

## Red

<!-- melaio:red-run -->
Melaio ran the story's Seam command after its tests phase, before any code.

- Result: `red`

- Command: `pnpm --filter @beepost-hub/web test`
- Exit code: 1
- Last 30 lines of its output:

```text
[33mclass[39m=[32m"logo-mark"[39m
                [33mfill[39m=[32m"currentColor"[39m
                [33mfocusable[39m=[32m"false"[39m
                [33mviewBox[39m=[32m"0 0 64 64"[39m
              [36m>[39m
                [36m<path[39m
                  [33md[39m=[32m"M33.66 2.06C33.99 2.31 34.28 2.54 34.53 2.88C34.58 2.94 34.63 3 34.69 3.07C35.28 3.87 35.58 4.72 35.53 5.72C35.39 6.54 35.01 7.15 34.38 7.69C34 7.94 33.65 8.13 33.22 8.26C33.15 8.28 33.09 8.3 33.02 8.32C32 8.59 30.92 8.43 30 7.94C29.25 7.45 28.73 6.85 28.51 5.97C28.35 4.93 28.66 4.02 29.25 3.16C30.33 1.73 32.03 0.96 33.66 2.06ZM23.94 3.19C24.65 3.71 24.93 4.37 25.09 5.22C25.12 5.45 25.13 5.66 25.12 5.88C25.12 5.96 25.12 6.03 25.12 6.11C25.12 6.27 25.12 6.42 25.12 6.58C25.12 8.03 25.57 9.4 26.5 10.53C27.89 11.92 30.12 12.32 32 12.32C33.92 12.32 35.98 11.88 37.47 10.57C38.35 9.58 38.89 8.15 38.88 6.83C38.88 6.76 38.88 6.68 38.87 6.61C38.87 6.46 38.87 6.3 38.87 6.15C38.86 5.14 39.01 4.22 39.72 3.46C40.13 3.08 40.58 2.98 41.13 2.96C42.48 3.02 43.55 4.01 44.44 4.94C44.56 5.08 44.67 5.22 44.78 5.38C44.81 5.42 44.84 5.46 44.87 5.5C45.46 6.3 45.98 7.23 45.84 8.26C45.7 8.85 45.44 9.2 44.92 9.52C44.19 9.89 43.47 9.9 42.67 9.85C41.1 9.76 39.85 10.05 38.61 11.07C37.32 12.22 36.53 13.81 36.34 15.53C36.33 15.86 36.32 16.19 36.31 16.52C36.27 17.6 35.98 18.51 35.22 19.31C35.18 19.35 35.14 19.4 35.1 19.44C34.23 20.26 33.04 20.69 31.84 20.67C30.52 20.59 29.48 20.02 28.56 19.09C27.93 18.23 27.72 17.39 27.69 16.33C27.67 15.78 27.65 15.25 27.53 14.72C27.52 14.69 27.52 14.69 27.49 14.55C27.08 12.88 26.03 11.38 24.57 10.47C23.48 9.82 22.37 9.79 21.14 9.86C20.21 9.91 19.4 9.82 18.65 9.22C18.26 8.82 18.12 8.33 18.13 7.78C18.24 6.8 18.73 5.97 19.34 5.22C19.39 5.17 19.43 5.11 19.48 5.05C20.48 3.86 22.28 2.35 23.94 3.19ZM13.95 8.22C14.2 8.39 14.32 8.61 14.38 8.91C14.42 9.49 14.28 10.03 14.16 10.59C14.13 10.73 14.09 10.87 14.07 11.01C14.04 11.11 14.02 11.21 14 11.31C13.86 12.15 14.04 12.96 14.45 13.7C15.03 14.48 16.09 14.8 17 14.97C17.66 15.05 18.35 15.02 19.01 14.93C19.9 14.81 20.76 14.93 21.51 15.46C22.19 16.09 22.67 16.78 22.81 17.72C22.87 19.14 22.45 20.29 21.51 21.36C20.73 22.17 19.62 22.78 18.47 22.82C17.39 22.83 16.52 22.57 15.73 21.8C15.15 21.21 14.88 20.44 14.88 19.63C14.89 19.3 14.93 18.99 14.97 18.67C15.13 17.27 14.89 15.96 14.07 14.8C13.63 14.31 13.01 14.11 12.38 13.97C11.8 13.93 11.28 13.99 10.72 14.13C10.54 14.16 10.36 14.2 10.18 14.24C10.1 14.26 10.01 14.28 9.93 14.3C9.5 14.39 9.01 14.46 8.59 14.28C8.34 14.12 8.26 14.03 8.16 13.75C8.09 12.76 8.86 11.89 9.47 11.19C9.94 10.65 10.43 10.12 10.97 9.66C11.02 9.61 11.07 9.56 11.13 9.51C12.97 7.87 12.97 7.87 13.95 8.22ZM51.06 8.28C51.84 8.64 52.5 9.18 53.12 9.75C53.19 9.81 53.25 9.86 53.31 9.92C53.66 10.25 54 10.58 54.31 10.94C54.37 11 54.42 11.05 54.48 11.11C55.12 11.82 55.88 12.74 55.84 13.75C55.73 14.07 55.63 14.13 55.34 14.31C54.68 14.48 54.06 14.3 53.41 14.16C53.27 14.12 53.13 14.1 52.99 14.07C52.89 14.04 52.79 14.02 52.69 14C51.83 13.86 51 14.03 50.26 14.48C49.47 15.14 49.12 16.26 49 17.25C48.98 17.84 48.99 18.43 49.07 19.02C49.19 19.9 49.07 20.76 48.54 21.51C47.92 22.2 47.22 22.67 46.28 22.81C44.87 22.87 43.73 22.46 42.66 21.52C41.84 20.74 41.22 19.62 41.18 18.48C41.17 17.39 41.43 16.52 42.2 15.72C42.74 15.19 43.43 14.94 44.19 14.88C44.52 14.88 44.84 14.91 45.17 14.96C46.59 15.13 48.02 14.94 49.18 14.07C49.7 13.66 49.93 12.98 50.03 12.34C50.07 11.78 50 11.27 49.88 10.72C49.83 10.54 49.8 10.36 49.76 10.18C49.74 10.1 49.72 10.02 49.7 9.93C49.6 9.46 49.55 8.98 49.75 8.53C50.1 8.05 50.54 8.1 51.06 8.28ZM9.13 18.56C9.75 19.2 9.88 19.99 9.87 20.84C9.86 21.02 9.86 21.2 9.84 21.37C9.75 23.02 10.12 24.31 11.22 25.56C12.74 27.15 14.68 27.66 16.82 27.71C17.92 27.76 18.82 28.24 19.56 29.03C20.34 30.03 20.76 31.2 20.64 32.47C20.49 33.64 19.96 34.63 19.09 35.44C18.32 36.01 17.55 36.27 16.59 36.29C14.52 36.36 12.8 36.95 11.26 38.38C10.25 39.47 9.77 40.73 9.82 42.22C9.83 42.45 9.85 42.69 9.86 42.93C9.92 43.83 9.8 44.63 9.22 45.35C8.81 45.74 8.33 45.88 7.78 45.87C6.26 45.69 4.92 44.58 3.97 43.43C3.38 42.64 2.93 41.85 2.97 40.84C3.09 40.17 3.34 39.75 3.91 39.34C4.68 38.91 5.5 38.86 6.36 38.87C7.89 38.89 9.31 38.51 10.51 37.52C10.79 37.24 10.97 36.96 11.16 36.63C11.19 36.57 11.21 36.52 11.25 36.47C12.42 34.39 12.63 31.74 12.04 29.44C11.88 28.87 11.66 28.31 11.37 27.78C11.34 27.72 11.31 27.66 11.28 27.6C10.6 26.32 9.52 25.7 8.16 25.28C7.71 25.17 7.29 25.12 6.83 25.13C6.76 25.13 6.68 25.13 6.61 25.13C6.46 25.13 6.3 25.13 6.15 25.13C5.13 25.14 4.23 24.99 3.46 24.29C3.03 23.81 2.95 23.25 2.97 22.63C3.24 21.18 4.33 19.96 5.5 19.13C5.55 19.09 5.61 19.05 5.66 19.01C6.68 18.33 8.01 17.69 9.13 18.56ZM58.91 19.44C59.85 20.26 60.87 21.33 61.03 22.62C61.06 23.23 60.98 23.76 60.59 24.22C59.96 24.85 59.18 25.1 58.3 25.13C58.08 25.13 57.86 25.13 57.63 25.13C56.11 25.11 54.69 25.49 53.49 26.48C53.21 26.75 53.03 27.04 52.84 27.38C52.82 27.43 52.78 27.48 52.76 27.53C51.58 29.61 51.37 32.25 51.96 34.56C52.12 35.13 52.34 35.69 52.62 36.22C52.66 36.28 52.69 36.34 52.72 36.4C53.4 37.68 54.48 38.3 55.84 38.72C56.29 38.83 56.71 38.88 57.17 38.88C57.24 38.88 57.32 38.88 57.39 38.87C57.54 38.87 57.7 38.87 57.85 38.87C58.87 38.86 59.77 39.01 60.54 39.71C60.97 40.19 61.05 40.75 61.03 41.38C60.76 42.82 59.67 44.04 58.5 44.88C58.45 44.91 58.39 44.95 58.34 44.99C57.56 45.51 56.71 45.97 55.75 45.84C55.23 45.71 54.88 45.51 54.57 45.07C54.11 44.28 54.1 43.51 54.16 42.63C54.26 40.98 53.88 39.69 52.78 38.44C51.26 36.85 49.32 36.34 47.18 36.29C46.08 36.24 45.18 35.76 44.44 34.97C43.66 33.98 43.24 32.8 43.36 31.53C43.51 30.36 44.04 29.37 44.91 28.56C45.68 27.99 46.45 27.73 47.41 27.71C49.48 27.64 51.21 27.05 52.74 25.62C53.76 24.53 54.23 23.27 54.18 21.78C54.17 21.54 54.15 21.31 54.14 21.07C54.08 20.17 54.2 19.38 54.78 18.65C56.03 17.44 57.81 18.57 58.91 19.44ZM7.09 29.03C7.88 29.68 8.32 30.59 8.44 31.59C8.49 32.8 8.18 33.85 7.37 34.75C6.69 35.35 5.96 35.57 5.06 35.53C3.99 35.38 2.96 34.78 2.26 33.95C1.67 33.15 1.51 32.49 1.56 31.5C1.7 30.68 2.23 29.98 2.88 29.47C2.94 29.42 3 29.37 3.07 29.32C4.29 28.41 5.79 28.12 7.09 29.03ZM60.84 29.25C61.6 29.83 62.26 30.52 62.44 31.5C62.49 32.57 62.26 33.3 61.59 34.12C61.44 34.27 61.29 34.4 61.12 34.53C61.06 34.58 61 34.63 60.93 34.68C60.07 35.32 59.12 35.64 58.05...
 ❯ waitForWrapper ../../node_modules/.pnpm/@testing-library+dom@10.4.2/node_modules/@testing-library/dom/dist/wait-for.js:163:27
 ❯ ../../node_modules/.pnpm/@testing-library+dom@10.4.2/node_modules/@testing-library/dom/dist/query-helpers.js:86:33
 ❯ row src/specs/SpecList.test.tsx:63:36
     61| 
     62| const open = (url = "/w/w/specs") => render(<MemoryRouter initialEntri…
     63| const row = (id: string) => screen.findByRole("row", { name: new RegEx…
       |                                    ^
     64| /** The ids listed, in order. */
     65| const ids = () => screen.queryAllByRole("row").map((r) => within(r).qu…
 ❯ src/specs/SpecList.test.tsx:234:11

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[10/10]⎯


 Test Files  1 failed | 29 passed (30)
      Tests  10 failed | 192 passed (202)
   Start at  14:29:57
   Duration  11.87s (transform 1.12s, setup 11.22s, collect 14.39s, tests 35.45s, environment 22.39s, prepare 3.09s)

[ELIFECYCLE] Test failed. See above for more details.
Error: ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL

  × "pnpm recursive run" failed in /Users/duke/Documents/me/beepost-hub/apps/web
```

## Green

<!-- melaio:green-run -->
Melaio ran the story's Seam command again after its code phase.

- Command: `pnpm --filter @beepost-hub/web test`
- Exit code: 0
- Last 30 lines of its output:

```text
✓ src/portal/comments/CommentPanel.test.tsx (18 tests) 5663ms
   ✓ US-H6.6/AC1 the panel > opens from the comment button of a guide and lists open threads, the others behind filters  578ms
   ✓ US-H6.6/AC1 the panel > opens from the comment button of an API's overview and lists open threads, the others behind filters  371ms
   ✓ US-H6.6/AC1 the panel > opens from the comment button of an endpoint and lists open threads, the others behind filters  427ms
   ✓ US-H6.6/AC2 selected text > shows a Comment button; posting makes an anchored thread and highlights the passage  494ms
   ✓ US-H6.6/AC2 selected text > shows no Comment button for a selection that isn't the page's text  318ms
   ✓ US-H6.6/AC3 what each caller may do > replies, edits, deletes, resolves and reopens  941ms
   ✓ US-H6.6/AC5 mentions > typing @ lists suggestions, and a picked one is sent as the user's id  419ms
   ✓ US-H6.6/AC5 mentions > asks about the thread in a reply, picks with a click, and Escape closes the list  465ms
   ✓ US-H6.6/AC5 mentions > an edit shows a stored mention by name and keeps its id  309ms
 ✓ src/manage/ManageOverview.test.tsx (4 tests) 839ms
   ✓ US-H7.8 SCR-MANAGE-OVERVIEW > AC4: editors see the page views, the most read pages and the searches with no result  312ms
stderr | src/portal/comments/CommentInbox.test.tsx > US-H6.7/AC2 SCR-COMMENT-INBOX > shows each thread's page title, quote and last comment, and opens a live one at its thread
No routes matched location "/w/w/guides/start/keys?thread=t-1" 

 ✓ src/theme.test.tsx (2 tests) 175ms
 ✓ src/Screen.test.tsx (1 test) 61ms
 ✓ src/portal/comments/CommentInbox.test.tsx (3 tests) 437ms
 ✓ src/portal/comments/anchor.test.ts (3 tests) 63ms
 ✓ src/portal/GroupReader.test.tsx (3 tests) 158ms
 ✓ src/screens/BrandSettings.test.tsx (2 tests) 370ms
   ✓ US-H10.2 branding > AC3: an owner saves the site name and brand colour  367ms
 ✓ src/portal/comments/CommentText.test.tsx (3 tests) 56ms
 ✓ src/App.test.tsx (11 tests) 301ms
 ✓ src/portal/markdown.test.ts (4 tests) 13ms

 Test Files  30 passed (30)
      Tests  202 passed (202)
   Start at  14:34:29
   Duration  10.21s (transform 1.81s, setup 14.03s, collect 19.89s, tests 35.59s, environment 27.79s, prepare 3.46s)
```

## Verify results

verify: pass · commit 2782c748 · diff cc5d5492 · round 0 · by spec-manager · 2026-12-28 14:48

Run by Melaio, not by a model, on 2026-12-28 14:48: a batch of 3 built stories (US-H11.2, US-H11.3, US-H11.4), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V5](#v5) `pnpm install --frozen-lockfile && pnpm --filter @beepost-hub/server exec vitest run test/specs.test.ts test/roles.test.ts` pass · exit 0 · 22.5s; [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecList.test.tsx` pass · exit 0 · 2.8s
- **AC2** ticked by Verify — [V5](#v5) `pnpm install --frozen-lockfile && pnpm --filter @beepost-hub/server exec vitest run test/specs.test.ts test/roles.test.ts` pass · exit 0 · 22.5s; [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecList.test.tsx` pass · exit 0 · 2.8s
- **AC5** ticked by Verify — [V5](#v5) `pnpm install --frozen-lockfile && pnpm --filter @beepost-hub/server exec vitest run test/specs.test.ts test/roles.test.ts` pass · exit 0 · 22.5s; [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecList.test.tsx` pass · exit 0 · 2.8s
- **AC6** ticked by Verify — [V5](#v5) `pnpm install --frozen-lockfile && pnpm --filter @beepost-hub/server exec vitest run test/specs.test.ts test/roles.test.ts` pass · exit 0 · 22.5s; [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecList.test.tsx` pass · exit 0 · 2.8s
- **AC3** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecList.test.tsx` pass · exit 0 · 2.8s
- **AC4** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecList.test.tsx` pass · exit 0 · 2.8s
- **AC7** ticked by Verify — [V6](#v6) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecList.test.tsx` pass · exit 0 · 2.8s

### V5

`pnpm install --frozen-lockfile && pnpm --filter @beepost-hub/server exec vitest run test/specs.test.ts test/roles.test.ts` — pass · exit 0 · 22.5s · proves US-H11.3/AC1, US-H11.3/AC2, US-H11.3/AC5, US-H11.3/AC6

```text
Scope: all 9 workspace projects
✓ Lockfile passes supply-chain policies (verified 16m ago)
Lockfile is up to date, resolution step is skipped
Done in 53ms using pnpm v12.23.0

 RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (767 tests) 6746ms
 ✓ test/specs.test.ts (8 tests) 12592ms
   ✓ US-H11.3/AC1 API-SPEC-LIST: the default branch > lists each spec's id, title, draft or approved, and stories done out of the total  1179ms
   ✓ US-H11.3/AC1 API-SPEC-LIST: the default branch > a viewer reads it; a non-member, and a repository asked for through another workspace, get 404  950ms
   ✓ US-H11.3/AC2 API-SPEC-LIST: another branch > ?ref= lists that branch; a branch that doesn't exist, or a ref that isn't a branch's name, answers 404  1386ms
   ✓ US-H11.3/AC2 API-SPEC-LIST: another branch > after a push the branch's new commit is listed, not the one read before  1740ms
   ✓ US-H11.3/AC5 API-SPEC-LIST: approved on this branch only > marks a spec approved here and not on the default branch, matched by id, so an archived one counts as approved  1316ms
   ✓ US-H11.3/AC6 API-SPEC-LIST: malformed files, no specs/ > answers a malformed file's path and reason, and still lists the rest  941ms
   ✓ US-H11.3/AC6 API-SPEC-LIST: malformed files, no specs/ > tells a repository without specs/ from one with an empty list  1351ms
   ✓ US-H11.3 API-SPEC-LIST: 150 specs > answers in under 1 s the first time the commit is read  3149ms

 Test Files  2 passed (2)
      Tests  775 passed (775)
   Start at  14:48:44
   Duration  21.90s (transform 416ms, setup 0ms, collect 2.19s, tests 19.34s, environment 0ms, prepare 85ms)
```

### V6

`pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecList.test.tsx` — pass · exit 0 · 2.8s · proves US-H11.3/AC1, US-H11.3/AC2, US-H11.3/AC3, US-H11.3/AC4, US-H11.3/AC5, US-H11.3/AC6, US-H11.3/AC7

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/specs/SpecList.test.tsx (10 tests) 594ms

 Test Files  1 passed (1)
      Tests  10 passed (10)
   Start at  14:49:06
   Duration  2.27s (transform 333ms, setup 250ms, collect 690ms, tests 594ms, environment 369ms, prepare 47ms)
```
