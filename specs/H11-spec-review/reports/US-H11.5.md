# US-H11.5 — Pull requests by branch rule: report

## What changed

- `apps/server/src/forge/index.ts`: finds the forge a repository is on, and reads its open pull requests, their files and approval state from GitHub or GitLab.
- `apps/server/src/specs/pulls.ts`, `routes/specpulls.ts`, `auth/roles.ts`: API-SPECPULL-LIST, API-SPECRULE-LIST, API-SPECRULE-SET and API-SPECRULE-PREVIEW.
- `apps/server/src/specs/repos.ts`: `access` gives a repository's URL and token to the forge client.
- `apps/server/src/db/schema.ts`: the table `spec_rules`, on SQLite and Postgres. It is created at start-up and goes with its repository.
- `apps/server/src/config.ts`, `README.md`, `docker-compose.yml`: `HUB_GITHUB_URL` and `HUB_GITLAB_URL`. A value that isn't an `https://` URL stops the start-up.
- `apps/web/src/specs/SpecPulls.tsx`: SCR-SPEC-PULLS, at `/w/<ws>/specs/<repository>/pulls`, linked from SCR-SPEC-LIST.
- `apps/web/src/manage/SpecRules.tsx`: the branch rules on SCR-MANAGE-SPECREPOS.

## Choices to review

- **Two more endpoints:** the story names API-SPECPULL-LIST and API-SPECRULE-PREVIEW. AC5 also needs the rules read (API-SPECRULE-LIST, every member) and saved (API-SPECRULE-SET, owners).
- **Deploy key:** SCR-SPEC-PULLS says that a token is needed and links owners to SCR-MANAGE-SPECREPOS, to attach the repository again by its `https://` URL. There is no token field for a repository attached over SSH.
- **No rule:** the checkbox stays on and disabled, since AC3 always limits that list to `specs/`.
- **Preview:** it shows every open pull request the rule matches, and marks those that change no specs.
- **Changed specs:** a row names the spec's folder. A file right under `specs/`, such as `specs/README.md`, shows by its own name.
- **Rate limit:** the changed files are kept in memory per commit. The approval state is asked again each time the list opens, one call per pull request shown.
- **GitLab "changes requested":** it comes from `detailed_merge_status`. A version that doesn't send it shows Not approved.

## Quick gate

Run on a temporary copy of the repository with this story's changes applied, before the files were saved here.

- `pnpm --filter @beepost-hub/server typecheck`: passed
- `pnpm --filter @beepost-hub/web typecheck`: passed
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0
- Lint: the project has no lint script.

Tests were also run on that copy, on SQLite:

- `pnpm --filter @beepost-hub/web test`: 241 passed
- `spec-pulls.test.ts`: 25 passed
- `roles.test.ts`: 803 passed
- `spec-repos.test.ts` and `specs.test.ts`: 2 of 24 failed while the full web suite ran beside them: "a bad or missing signature answers 401 and fetches nothing", and the 1 s limit for 150 specs (1,017 ms). Run alone, all 24 passed, twice.

Nothing was run on Postgres, against a real GitHub or GitLab, or in a real browser. The server tests were not seen failing before the code: the red step runs the web command only.

## Evidence

The quick gate alone proves no criterion; each waits for Verify.

| AC | Evidence |
|---|---|
| AC1 | `spec-pulls.test.ts` › "AC1 …", on GitHub and GitLab |
| AC2 | `spec-pulls.test.ts` › "AC2 …" and "a pattern with many * …" |
| AC3 | `spec-pulls.test.ts` › "AC3 …": also a file on the second page and one moved out of `specs/` |
| AC4 | `spec-pulls.test.ts` › "AC4 …"; `SpecPulls.test.tsx` › "AC4 …" |
| AC5 | `spec-pulls.test.ts` › "AC5 …" and "API-SPECRULE-SET"; `SpecPulls.test.tsx` › "AC5 …"; `roles.test.ts`: only owners preview and save |
| AC6 | `spec-pulls.test.ts` › "AC6 …"; `SpecPulls.test.tsx` › "AC6 …" |
| AC7 | `spec-pulls.test.ts` › "AC7 …": another host, a deploy key, a forge that is down, fails, refuses the token or limits the calls, and the private-address guard; `SpecPulls.test.tsx` › "AC7 …" |

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/spec-pulls.test.ts test/roles.test.ts` — US-H11.5/AC1, US-H11.5/AC2, US-H11.5/AC3, US-H11.5/AC4, US-H11.5/AC5, US-H11.5/AC6, US-H11.5/AC7
- `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecPulls.test.tsx src/manage/SpecReposScreen.test.tsx` — US-H11.5/AC4, US-H11.5/AC5, US-H11.5/AC6, US-H11.5/AC7

## Outside touches

- `apps/server/src/app.ts`: registers the four endpoints and takes the two forge URLs.
- `apps/server/src/main.ts`: passes `HUB_GITHUB_URL` and `HUB_GITLAB_URL` to the app.
- `apps/web/src/App.tsx`: the route of SCR-SPEC-PULLS.

## Red

<!-- melaio:red-run -->
Melaio ran the story's Seam command after its tests phase, before any code.

- Result: `red`

- Command: `pnpm --filter @beepost-hub/web test`
- Exit code: 1
- Last 30 lines of its output:

```text
⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[9/11]⎯

 FAIL  src/specs/SpecPulls.test.tsx > US-H11.5/AC7 SCR-SPEC-PULLS: no pull requests to show > a forge that fails is reported, never shown as an empty list, which has its own words
Error: [2mexpect([22m[31melement[39m[2m).toHaveTextContent()[22m

Expected element to have text content:
[32m  GitHub refused the repository's token[39m
Received:
[31m  no mock for /api/workspaces/w/guides[39m
 ❯ src/specs/SpecPulls.test.tsx:225:46
    223|     failing = "GitHub refused the repository's token";
    224|     const failed = open();
    225|     expect(await screen.findByRole("alert")).toHaveTextContent(failing…
       |                                              ^
    226|     expect(screen.queryByText(NONE)).toBeNull();
    227|     failed.unmount();

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[10/11]⎯


 Test Files  1 failed | 31 passed (32)
      Tests  11 failed | 230 passed (241)
   Start at  14:58:59
   Duration  12.77s (transform 1.65s, setup 14.94s, collect 19.84s, tests 40.94s, environment 26.53s, prepare 3.72s)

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
✓ US-H3.4 SCR-ACCOUNT-TOKENS > AC2: a new token is shown once, with Copy and a warning; a reload no longer shows it  333ms
stderr | src/portal/comments/CommentInbox.test.tsx > US-H6.7/AC2 SCR-COMMENT-INBOX > shows each thread's page title, quote and last comment, and opens a live one at its thread
No routes matched location "/w/w/guides/start/keys?thread=t-1" 

 ✓ src/NotifyBell.test.tsx (4 tests) 1197ms
   ✓ US-H6.5/AC5 SCR-NOTIFY-BELL > shows the unread count in the header and lists the notifications with links to their threads  347ms
   ✓ US-H6.5/AC5 SCR-NOTIFY-BELL > opens the page scrolled to the thread's passage, and the notification is read  426ms
   ✓ US-H6.5/AC5 SCR-NOTIFY-BELL > from the page itself, scrolls again; a thread on the whole page opens it at its top  370ms
 ✓ src/portal/comments/CommentInbox.test.tsx (3 tests) 582ms
   ✓ US-H6.7/AC2 SCR-COMMENT-INBOX > shows each thread's page title, quote and last comment, and opens a live one at its thread  340ms
 ✓ src/manage/ManageShell.test.tsx (15 tests) 951ms
 ✓ src/screens/BrandSettings.test.tsx (2 tests) 460ms
   ✓ US-H10.2 branding > AC3: an owner saves the site name and brand colour  458ms
 ✓ src/manage/ManageOverview.test.tsx (4 tests) 851ms
   ✓ US-H7.8 SCR-MANAGE-OVERVIEW > AC2: shows the workspace's numbers, each linking its section  530ms
 ✓ src/manage/FeedbackScreen.test.tsx (3 tests) 727ms
   ✓ US-H9.1 SCR-MANAGE-FEEDBACK > AC3, AC4: lists the rated pages and the comments; an editor marks one done  496ms
 ✓ src/Screen.test.tsx (1 test) 68ms
 ✓ src/portal/comments/CommentText.test.tsx (3 tests) 126ms
 ✓ src/theme.test.tsx (2 tests) 212ms
 ✓ src/portal/CopyPage.test.tsx (14 tests) 1174ms
 ✓ src/portal/GroupReader.test.tsx (3 tests) 118ms
 ✓ src/App.test.tsx (11 tests) 348ms
 ✓ src/portal/comments/anchor.test.ts (3 tests) 4ms
 ✓ src/portal/markdown.test.ts (4 tests) 18ms

 Test Files  32 passed (32)
      Tests  241 passed (241)
   Start at  15:08:51
   Duration  9.97s (transform 1.33s, setup 14.41s, collect 18.84s, tests 36.06s, environment 27.05s, prepare 3.14s)
```

## Verify results

verify: pass · commit 2782c748 · diff fcdb66f8 · round 0 · by spec-manager · 2026-12-28 15:29

Run by Melaio, not by a model, on 2026-12-28 15:29: a batch of 3 built stories (US-H11.4, US-H11.5, US-H11.6), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/spec-pulls.test.ts test/roles.test.ts` pass · exit 0 · 50.5s
- **AC2** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/spec-pulls.test.ts test/roles.test.ts` pass · exit 0 · 50.5s
- **AC3** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/spec-pulls.test.ts test/roles.test.ts` pass · exit 0 · 50.5s
- **AC4** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/spec-pulls.test.ts test/roles.test.ts` pass · exit 0 · 50.5s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecPulls.test.tsx src/manage/SpecReposScreen.test.tsx` pass · exit 0 · 8.1s
- **AC5** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/spec-pulls.test.ts test/roles.test.ts` pass · exit 0 · 50.5s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecPulls.test.tsx src/manage/SpecReposScreen.test.tsx` pass · exit 0 · 8.1s
- **AC6** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/spec-pulls.test.ts test/roles.test.ts` pass · exit 0 · 50.5s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecPulls.test.tsx src/manage/SpecReposScreen.test.tsx` pass · exit 0 · 8.1s
- **AC7** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/spec-pulls.test.ts test/roles.test.ts` pass · exit 0 · 50.5s; [V4](#v4) `pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecPulls.test.tsx src/manage/SpecReposScreen.test.tsx` pass · exit 0 · 8.1s

### V3

`pnpm --filter @beepost-hub/server exec vitest run test/spec-pulls.test.ts test/roles.test.ts` — pass · exit 0 · 50.5s · proves US-H11.5/AC1, US-H11.5/AC2, US-H11.5/AC3, US-H11.5/AC4, US-H11.5/AC5, US-H11.5/AC6, US-H11.5/AC7

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/roles.test.ts (812 tests) 24069ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-SECRET-DELETE as owner (API token) → 204  304ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-CREATE as editor (API token) → 201  343ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-CREATE as owner (session) → 201  338ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-CREATE as owner (API token) → 201  503ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-DELETE as editor (session) → 204  339ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-OPENAPI-PREVIEW as editor (session) → 200  442ms
   ✓ US-H1.3/AC5 permission matrix: routes outside a workspace > API-TRASH-PURGE: anonymous 401, member 404, org admin 404, API token 403  317ms
 ✓ test/spec-pulls.test.ts (25 tests) 16049ms
   ✓ US-H11.5 pull requests on github > AC1: with the rule spec/* → feature/*, shows spec/a → feature/b and neither of the others  729ms
   ✓ US-H11.5 pull requests on github > AC2: * also matches /, the rest of a pattern is literal and matches the whole name, and one matching rule is enough  733ms
   ✓ US-H11.5 pull requests on github > AC3: without a rule, shows every open pull request that changes a file under specs/, and only those  738ms
   ✓ US-H11.5 pull requests on github > AC4: only those that touch specs/ by default; ?all=1 adds the ones that match a rule without changing specs/  481ms
   ✓ US-H11.5 pull requests on github > AC5: a rule is previewed without being saved, whether or not the pull requests change specs/  453ms
   ✓ US-H11.5 pull requests on github > AC6: each row has the number, title, author, branches, changed specs and approval state  319ms
   ✓ US-H11.5 pull requests on github > AC6: a private repository is read with its own token, also one kept as user:token, which no answer holds  1027ms
   ✓ US-H11.5 pull requests on github > AC7: a forge that is down, refuses the token or limits the calls is an error, never an empty list  451ms
   ✓ US-H11.5 pull requests on github > AC7: a repository attached with a deploy key says that it needs a token, and the forge isn't asked  492ms
   ✓ US-H11.5 pull requests on github > AC7: the private-address guard covers the calls to the forge  450ms
   ✓ US-H11.5 pull requests on gitlab > AC1: with the rule spec/* → feature/*, shows spec/a → feature/b and neither of the others  523ms
   ✓ US-H11.5 pull requests on gitlab > AC2: * also matches /, the rest of a pattern is literal and matches the whole name, and one matching rule is enough  388ms
   ✓ US-H11.5 pull requests on gitlab > AC3: without a rule, shows every open pull request that changes a file under specs/, and only those  387ms
   ✓ US-H11.5 pull requests on gitlab > AC4: only those that touch specs/ by default; ?all=1 adds the ones that match a rule without changing specs/  604ms
   ✓ US-H11.5 pull requests on gitlab > AC5: a rule is previewed without being saved, whether or not the pull requests change specs/  560ms
   ✓ US-H11.5 pull requests on gitlab > AC6: each row has the number, title, author, branches, changed specs and approval state  526ms
   ✓ US-H11.5 pull requests on gitlab > AC6: a private repository is read with its own token, also one kept as user:token, which no answer holds  1024ms
   ✓ US-H11.5 pull requests on gitlab > AC7: a forge that is down, refuses the token or limits the calls is an error, never an empty list  646ms
   ✓ US-H11.5 pull requests on gitlab > AC7: a repository attached with a deploy key says that it needs a token, and the forge isn't asked  630ms
   ✓ US-H11.5 pull requests on gitlab > AC7: the private-address guard covers the calls to the forge  687ms
   ✓ US-H11.5/AC5 API-SPECRULE-SET > keeps the rules in order, replaces them as a whole, and refuses what isn't a rule  693ms
   ✓ US-H11.5/AC5 API-SPECRULE-SET > rules belong to their repository: another workspace gets 404, and they go with it  759ms
   ✓ US-H11.5/AC5 API-SPECRULE-SET > a pattern with many * is matched at once  357ms
   ✓ US-H11.5/AC7 a host that is neither the configured GitHub nor GitLab > keeps its spec pages, and says why it has no pull requests  673ms

 Test Files  2 passed (2)
      Tests  837 passed (837)
   Start at  15:30:50
   Duration  48.67s (transform 1.39s, setup 0ms, collect 7.24s, tests 40.12s, environment 0ms, prepare 285ms)
```

### V4

`pnpm --filter @beepost-hub/web exec vitest run src/specs/SpecPulls.test.tsx src/manage/SpecReposScreen.test.tsx` — pass · exit 0 · 8.1s · proves US-H11.5/AC4, US-H11.5/AC5, US-H11.5/AC6, US-H11.5/AC7

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/manage/SpecReposScreen.test.tsx (10 tests) 1469ms
   ✓ US-H11.2/AC1 SCR-MANAGE-SPECREPOS: attach and remove > an owner attaches several repositories by URL, told that every member will read them  495ms
 ✓ src/specs/SpecPulls.test.tsx (11 tests) 2053ms
   ✓ US-H11.5/AC5 SCR-MANAGE-SPECREPOS: branch rules > while an owner edits a rule, the open pull requests it matches show before it is saved  499ms
   ✓ US-H11.5/AC5 SCR-MANAGE-SPECREPOS: branch rules > says that a rule matches nothing, and reports a forge that fails instead of saying so  824ms

 Test Files  2 passed (2)
      Tests  21 passed (21)
   Start at  15:31:41
   Duration  6.49s (transform 835ms, setup 701ms, collect 3.67s, tests 3.52s, environment 2.21s, prepare 254ms)
```
