# US-H11.2 — Attach spec repositories: report

## What changed

- `apps/server/src/specs/repos.ts`: `SpecRepos` attaches, lists, fetches and removes the repositories. Each is a bare clone with every branch in `.spec-repos/<id>`.
- `apps/server/src/routes/specrepos.ts`, `auth/roles.ts`, `app.ts`: the endpoints, their access rows, the schedule and the clean-up.
- `apps/server/src/db/schema.ts`: the new table `spec_repos`, on SQLite and Postgres.
- `apps/server/src/git/source.ts`: `remoteInputOf`, `checkGitHost`, `signedBy` and `otherEvent` are extracted from the H7 code, which now calls them too.
- `apps/server/src/git/run.ts`: the token is masked in git's error messages.
- `apps/server/src/secrets/service.ts`: key rotation re-seals `spec_repos`.
- `apps/web/src/manage/SpecReposScreen.tsx`, `ManageSidebar.tsx`, `SourcesScreen.tsx` (two exports), `api.ts`, `App.tsx`: SCR-MANAGE-SPECREPOS at `/w/:ws/manage/spec-repos`.

## Choices to review

- Two owner-only endpoints the story doesn't name: API-SPECREPO-KEY (a deploy key must exist before the attach) and API-SPECREPO-WEBHOOK-GET (the owner copies the secret into the forge). Both follow US-H7.5 and US-H7.6.
- Each repository has its own deploy key, because GitHub refuses the same key on two repositories. A generated key waits as a row with no URL until an attach uses it.
- The masking is in the shared `runGit`, so errors of H7 sources are masked too.
- The clone is made with `git init --bare` and a fetch, not `git clone`: a clone that is missing, after a database restore for example, is made again by the next fetch.

## Red

<!-- melaio:red-run -->
Melaio ran the story's Seam command after its tests phase, before any code.

- Result: `red`

- Command: `pnpm --filter @beepost-hub/web test`
- Exit code: 1
- The end of its output (this section was overwritten once and put back; the longer output Melaio had quoted is shortened here):

```text
 Test Files  3 failed | 26 passed (29)
      Tests  13 failed | 179 passed (192)
   Start at  14:08:47
   Duration  37.78s (transform 3.64s, setup 53.29s, collect 62.59s, tests 137.77s, environment 108.65s, prepare 12.26s)
```

Notes of the code phase, also from before any code:

`pnpm --filter @beepost-hub/web test`

```
TestingLibraryElementError: Unable to find role="heading" and name "Spec repositories"
TestingLibraryElementError: Unable to find role="form" and name "Attach a spec repository"
AssertionError: expected [ 'Overview', 'Content', …(6) ] to deeply equal [ 'Overview', 'Content', …(7) ]
Tests  13 failed | 179 passed (192)
```

12 of the 13 are this story's. The other is `ContentScreen.test.tsx` (US-H7.4/AC5), which passed when its file was run alone (16 passed).

`pnpm --filter @beepost-hub/server exec vitest run test/spec-repos.test.ts test/key-rotation.test.ts test/roles.test.ts`

```
AssertionError: {"message":"Route POST:/api/workspaces/add/spec-repos not found",…}: expected 404 to be 201
AssertionError: expected [ 'API-APIREF-GET', …(120) ] to deeply equal [ 'API-APIREF-GET', …(114) ]
Tests  64 failed | 706 passed (770)
```

## Quick gate

Run on a temporary copy of the repository with this story's changes applied, before the files were saved here.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0
- Lint: the project has no lint script.

The tests were also run once on that copy, on SQLite:

- `spec-repos.test.ts` and `key-rotation.test.ts`: 21 passed
- `roles.test.ts` and `trash.test.ts`: 756 passed
- `sources.test.ts`, `sources-pull.test.ts` and `sources-push.test.ts` (H7, whose code was extracted): 45 passed
- `SpecReposScreen.test.tsx`, `ManageShell.test.tsx` and `SourcesScreen.test.tsx`: 30 passed

Run again on a copy of the files as saved here, with the same exit codes: both typechecks, both builds and `check-prod.mjs`. The tests on that copy:

- `pnpm --filter @beepost-hub/web test` (the whole web suite): 192 passed
- `spec-repos.test.ts`, `key-rotation.test.ts` and `roles.test.ts`: 770 passed
- `sources.test.ts`, `sources-pull.test.ts`, `sources-push.test.ts` and `trash.test.ts`: 52 passed

After Melaio's first green run failed on `ContentScreen.test.tsx` (US-H7.4/AC5), a race in that test was fixed: it looked for the dropped file's link without waiting for the preview, which renders after the text changes. On a temporary copy with the fix:

- That test, 10 runs at once: 7 of 10 passed before the fix, with the same error as Melaio's run; 10 of 10 after it
- `pnpm --filter @beepost-hub/web test`: 192 passed, twice
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/web check:prod`: exit 0

No server file changed since the server checks above.

Run once more in the repository itself, on the saved files: both typechecks exit 0, and `pnpm --filter @beepost-hub/web test` passes with 192 tests.

Nothing was run on Postgres, nor against a real GitHub or GitLab.

## Evidence

| AC | Evidence |
|---|---|
| AC1 | `spec-repos.test.ts` › "AC1 …": no credential, a token and a deploy key; several repositories; 409 for the same URL, also when both come at once; H7's guards. `SpecReposScreen.test.tsx` › "AC1 …" |
| AC2 | `spec-repos.test.ts` › "AC2 …": what each role gets, 404 for a non-member, no credential in an answer, the database or a file. `roles.test.ts`, `SpecReposScreen.test.tsx` › "AC2 …" |
| AC3 | `spec-repos.test.ts` › "AC3 …": signed pushes from GitHub, GitLab and Gitea, a deleted branch pruned, 401 for a bad signature, the schedule |
| AC4 | `spec-repos.test.ts` › "AC4 …": a remote that repeats the credential in its error. `SpecReposScreen.test.tsx` › "AC4 …" |
| AC5 | `spec-repos.test.ts` › "AC5 …": the clone, row and credential are gone, the remote got only GET requests and its refs are the same. Branch rules: see Follow-ups |
| AC6 | `spec-repos.test.ts` › "AC6 …": the H7 source's answers and every file of the workspace are the same before and after |
| AC7 | `key-rotation.test.ts` › "US-H11.2/AC7 …": with the new key alone, the token fetches, the deploy key attaches and the webhook secret is the same |

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/spec-repos.test.ts` — US-H11.2/AC1, US-H11.2/AC2, US-H11.2/AC3, US-H11.2/AC4, US-H11.2/AC5, US-H11.2/AC6
- `pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts` — US-H11.2/AC7
- `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — US-H11.2/AC2
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/SpecReposScreen.test.tsx src/manage/ManageShell.test.tsx` — US-H11.2/AC1, US-H11.2/AC2, US-H11.2/AC4

## Outside touches

- `apps/server/src/storage/store.ts`: deleting a workspace for good deletes its `spec_repos` rows, then its clones (implementation notes).

- `apps/web/src/manage/ContentScreen.test.tsx` (inside `touches`, but a test of US-H7.4): one assertion now waits for the preview, because its race made the story's Seam command fail. What it checks is the same.

## Follow-ups

- US-H11.5: AC5 also names branch rules, which the hub doesn't store yet. The `spec_rules` table needs `ON DELETE CASCADE` on the repository, and a test that removing the repository deletes its rules.

## Green

<!-- melaio:green-run -->
Melaio ran the story's Seam command again after its code phase.

- Command: `pnpm --filter @beepost-hub/web test`
- Exit code: 0
- Last 30 lines of its output:

```text
✓ US-H7.6/AC6 SCR-MANAGE-SOURCES > an editor has Pull now but no webhook; a viewer has neither; neither asks for the secret  304ms
stderr | src/portal/comments/CommentInbox.test.tsx > US-H6.7/AC2 SCR-COMMENT-INBOX > shows each thread's page title, quote and last comment, and opens a live one at its thread
No routes matched location "/w/w/guides/start/keys?thread=t-1" 

 ✓ src/portal/AudienceDialog.test.tsx (6 tests) 609ms
   ✓ US-H5.2 SCR-AUDIENCE-DIALOG > AC5: shows where the inherited audience comes from, disables Public with the reason, and saves a groups audience  309ms
 ✓ src/portal/comments/CommentInbox.test.tsx (3 tests) 360ms
 ✓ src/App.test.tsx (11 tests) 373ms
 ✓ src/theme.test.tsx (2 tests) 95ms
 ✓ src/Screen.test.tsx (1 test) 29ms
 ✓ src/portal/comments/CommentPanel.test.tsx (18 tests) 4661ms
   ✓ US-H6.6/AC1 the panel > opens from the comment button of a guide and lists open threads, the others behind filters  450ms
   ✓ US-H6.6/AC1 the panel > opens from the comment button of an API's overview and lists open threads, the others behind filters  353ms
   ✓ US-H6.6/AC2 selected text > shows no Comment button for a selection that isn't the page's text  303ms
   ✓ US-H6.6/AC3 what each caller may do > an owner deletes others' comments but doesn't edit them  376ms
   ✓ US-H6.6/AC3 what each caller may do > replies, edits, deletes, resolves and reopens  632ms
   ✓ US-H6.6/AC5 mentions > typing @ lists suggestions, and a picked one is sent as the user's id  437ms
   ✓ US-H6.6/AC5 mentions > asks about the thread in a reply, picks with a click, and Escape closes the list  412ms
 ✓ src/portal/GroupReader.test.tsx (3 tests) 58ms
 ✓ src/manage/FeedbackScreen.test.tsx (3 tests) 274ms
 ✓ src/screens/BrandSettings.test.tsx (2 tests) 145ms
 ✓ src/portal/comments/anchor.test.ts (3 tests) 2ms
 ✓ src/portal/comments/CommentText.test.tsx (3 tests) 45ms
 ✓ src/portal/markdown.test.ts (4 tests) 15ms
 ✓ src/manage/ManageOverview.test.tsx (4 tests) 201ms

 Test Files  29 passed (29)
      Tests  192 passed (192)
   Start at  14:26:56
   Duration  7.73s (transform 1.43s, setup 11.41s, collect 13.39s, tests 28.43s, environment 18.42s, prepare 2.61s)
```

## Verify results

verify: pass · commit 2782c748 · diff e7f7e2a8 · round 0 · by spec-manager · 2026-12-28 14:48

Run by Melaio, not by a model, on 2026-12-28 14:48: a batch of 3 built stories (US-H11.2, US-H11.3, US-H11.4), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/spec-repos.test.ts` pass · exit 0 · 24.9s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/manage/SpecReposScreen.test.tsx src/manage/ManageShell.test.tsx` pass · exit 0 · 2.9s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/spec-repos.test.ts` pass · exit 0 · 24.9s; [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` pass · exit 0 · 9.4s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/manage/SpecReposScreen.test.tsx src/manage/ManageShell.test.tsx` pass · exit 0 · 2.9s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/spec-repos.test.ts` pass · exit 0 · 24.9s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/spec-repos.test.ts` pass · exit 0 · 24.9s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/manage/SpecReposScreen.test.tsx src/manage/ManageShell.test.tsx` pass · exit 0 · 2.9s
- **AC5** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/spec-repos.test.ts` pass · exit 0 · 24.9s
- **AC6** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/spec-repos.test.ts` pass · exit 0 · 24.9s
- **AC7** ticked by Verify — [V2](#v2) `pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts` pass · exit 0 · 5.5s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/spec-repos.test.ts` — pass · exit 0 · 24.9s · proves US-H11.2/AC1, US-H11.2/AC2, US-H11.2/AC3, US-H11.2/AC4, US-H11.2/AC5, US-H11.2/AC6

```text
Scope: 6 of 9 workspace projects
✓ Lockfile passes supply-chain policies (verified 16m ago)
Lockfile is up to date, resolution step is skipped
✓ Lockfile passes supply-chain policies (verified 16m ago)
Already up to date

dependencies:
+ @beepost-hub/specs <- packages/specs  apps/server

Done in 278ms using pnpm v12.23.0

 RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/spec-repos.test.ts (16 tests) 21508ms
   ✓ US-H11.2/AC1 API-SPECREPO-ADD > attaches a public repository: a bare clone with every branch, outside the workspace's folder  1031ms
   ✓ US-H11.2/AC1 API-SPECREPO-ADD > a workspace has several; the same URL twice answers 409, also when both come at once; another workspace may attach it  1382ms
   ✓ US-H11.2/AC1 API-SPECREPO-ADD > a token reaches a private repository; without it git's error is answered and nothing is kept  605ms
   ✓ US-H11.2/AC1 API-SPECREPO-ADD > a deploy key (API-SPECREPO-KEY) attaches over SSH once the forge has its public half; each repository gets its own  1773ms
   ✓ US-H11.2/AC1 API-SPECREPO-ADD > keeps H7's guards: the URL's scheme, private hosts and HUB_GIT_MAX_MB  982ms
   ✓ US-H11.2/AC2 API-SPECREPO-LIST > every member sees the repositories, only owners change them, a non-member gets 404, and no answer holds a credential  632ms
   ✓ US-H11.2/AC2 API-SPECREPO-LIST > the token is sealed in the database and in no file of the hub  709ms
   ✓ US-H11.2/AC3 API-SPECREPO-WEBHOOK > a signed push to any branch is fetched within seconds, and a branch deleted on the forge goes  1966ms
   ✓ US-H11.2/AC3 API-SPECREPO-WEBHOOK > takes GitLab's token and Gitea's signature too  1091ms
   ✓ US-H11.2/AC3 API-SPECREPO-WEBHOOK > a bad or missing signature answers 401 and fetches nothing; an event that isn't a push is ignored  1275ms
   ✓ US-H11.2/AC4 a failed fetch > keeps the last commit and time, shows git's error with the credential masked, and clears it on the next good fetch  1564ms
   ✓ US-H11.2/AC5 API-SPECREPO-REMOVE > deletes the clone, the credential and the row, leaves the other repositories, and changes nothing on the forge  1534ms
   ✓ US-H11.2/AC5 API-SPECREPO-REMOVE > a workspace in the trash keeps its clones; deleted for good, they go  655ms
   ✓ US-H11.2/AC6 the workspace's H7 source and guides > stay byte for byte as they were when a spec repository, even the same one, is attached and removed  931ms
   ✓ US-H11.2/AC3 the schedule > every HUB_GIT_PULL_INTERVAL each repository is fetched by itself, all its branches  4128ms

 Test Files  1 passed (1)
      Tests  16 passed (16)
   Start at  14:48:01
   Duration  23.74s (transform 572ms, setup 0ms, collect 1.94s, tests 21.51s, environment 0ms, prepare 64ms)
```

### V2

`pnpm --filter @beepost-hub/server exec vitest run test/key-rotation.test.ts` — pass · exit 0 · 5.5s · proves US-H11.2/AC7

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/key-rotation.test.ts (5 tests) 3172ms
   ✓ US-H11.2/AC7 spec repositories in a key rotation > re-seals the token, the deploy key and the webhook secret: each still works with the new key alone  1900ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
   Start at  14:48:26
   Duration  4.91s (transform 453ms, setup 0ms, collect 1.48s, tests 3.17s, environment 0ms, prepare 99ms)
```

### V3

`pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts` — pass · exit 0 · 9.4s · proves US-H11.2/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (767 tests) 7440ms

 Test Files  1 passed (1)
      Tests  767 passed (767)
   Start at  14:48:31
   Duration  8.86s (transform 362ms, setup 0ms, collect 1.22s, tests 7.44s, environment 0ms, prepare 41ms)
```

### V4

`pnpm --filter @beepost-hub/web exec vitest run src/manage/SpecReposScreen.test.tsx src/manage/ManageShell.test.tsx` — pass · exit 0 · 2.9s · proves US-H11.2/AC1, US-H11.2/AC2, US-H11.2/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/manage/ManageShell.test.tsx (15 tests) 325ms
 ✓ src/manage/SpecReposScreen.test.tsx (10 tests) 776ms

 Test Files  2 passed (2)
      Tests  25 passed (25)
   Start at  14:48:41
   Duration  2.40s (transform 342ms, setup 347ms, collect 1.49s, tests 1.10s, environment 827ms, prepare 125ms)
```
