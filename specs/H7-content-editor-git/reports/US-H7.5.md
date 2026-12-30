# Report — US-H7.5 Attach a git repo as the workspace's source

## What changed

- `apps/server/src/git/run.ts` (new): runs `git` without a shell and hardened: `GIT_TERMINAL_PROMPT=0`, `core.hooksPath=/dev/null`, `protocol.allow=never` except https and ssh, `GIT_ALLOW_PROTOCOL=https:ssh`, no system/global config, an empty temp HOME, `core.symlinks=false`, no HTTP redirects, LFS smudge off. A token is sent as an `http.extraHeader` and never in the URL. SSH uses `GIT_SSH_COMMAND` with a temp key file (0600, deleted after) and a known-hosts file per workspace. Every call has a 60 s timeout, and a size watcher stops a clone over `HUB_GIT_MAX_MB`. Deploy keys are ed25519, made by `ssh-keygen`.
- `apps/server/src/git/source.ts` (new): `GitSources` handles the deploy key, test, attach, read and detach. Attach clones into a temp folder, checks the folder, adds `.beepost-hub/` to `.git/info/exclude`, moves existing pages to the trash once confirmed, swaps the clone into the guides folder, then reindexes.
- `apps/server/src/routes/sources.ts` (new): API-SOURCE-GET, API-SOURCE-KEY, API-SOURCE-TEST, API-SOURCE-SET, API-SOURCE-DELETE under `/api/workspaces/:ws/source`.
- `apps/server/src/db/schema.ts`: the `git_sources` table for SQLite and Postgres, in the DDL list both share.
- `apps/server/src/auth/roles.ts`: `ACCESS` rows. GET is open to viewers; KEY, TEST, SET and DELETE are owner only.
- `apps/server/src/config.ts`: `HUB_GIT_ALLOW_PRIVATE` (off by default) and `HUB_GIT_MAX_MB` (default 200).
- `apps/server/src/app.ts`: builds `GitSources` and registers the routes.
- `apps/server/src/storage/guides.ts`: the editors file moved to `.beepost-hub/editors.json`. The old `.editors.json` is still read and is removed on the next write. The guides root follows the source's folder.
- `apps/web/src/manage/SourcesScreen.tsx`: SCR-MANAGE-SOURCES gets the git source block. It has URL, branch, folder, a choice of token or deploy key (the public half shown with a copy button), Test access, Attach with a confirm dialog on 409, the attached source's state, and Detach. It is read-only for editors and viewers.
- `Dockerfile`: installs `git`, `openssh-client` and `ca-certificates` in the runtime image.

Choices the story didn't settle:
- I added an endpoint, API-SOURCE-KEY (owner), which makes the deploy key before the test. AC1 needs the public key shown before access can be checked.
- With `confirm`, pages in the guides folder go to the trash one by one (H3.2), and other non-page files there are deleted. The 409 answer lists both counts.
- Attaching when a source is already there answers 409 "detach first".

## Outside touches

- `apps/server/src/secrets/service.ts`: seals and opens the token or private key with an AAD per workspace, and re-seals `git_sources` on key rotation. AC3 says the credential is stored through `SecretService`.
- `apps/server/src/main.ts`: passes `HUB_GIT_ALLOW_PRIVATE` and `HUB_GIT_MAX_MB` from the config to the app (AC4).
- `apps/server/test/roles.test.ts`: the access matrix test must cover every `ACCESS` key, so the five new endpoints needed rows (AC6).
- `apps/web/src/api.ts`: client functions for the five endpoints used by SCR-MANAGE-SOURCES, each with its `API-…` comment (AC1).

## Evidence

- **AC1** `sources.test.ts` › "an owner generates an SSH deploy key and sees its public half to copy, never the private one", "checks access and answers the branch's head commit (default: the remote's default branch) without writing anything", and "an HTTPS token reaches a private repo; without it the test fails". The form is in `SourcesScreen.tsx`; no web test covers the form itself. Web typecheck and `ManageShell.test.tsx` pass.
- **AC2** `sources.test.ts` › "clones the branch into the guides folder and the Content tree shows the repo's pages from its folder", "on a guides folder with pages answers 409, and with confirm moves them to the trash (H3.2)", and "an empty guides folder is attached without asking; a second attach answers 409".
- **AC3** `sources.test.ts` › "answers the source and its sync state, never the token; the token is sealed by SecretService and in no file". `key-rotation.test.ts` passes with `git_sources` added to the rotation.
- **AC4** `sources.test.ts` › "HUB_GIT_ALLOW_PRIVATE is off and HUB_GIT_MAX_MB is 200 unless set", the 400 cases for `file://`, `ext::` and other schemes, "a host resolving to a private or loopback address answers 400 unless HUB_GIT_ALLOW_PRIVATE=1", and "a repo over HUB_GIT_MAX_MB stops the clone with 413 and leaves the guides folder as it was".
- **AC5** `sources.test.ts` › "detaches the repo: the files stay as plain guides, .git is removed, and the workspace works as one with no repo".
- **AC6** `sources.test.ts` › "editors and viewers see the source read-only and get 403 on API-SOURCE-SET, API-SOURCE-TEST, API-SOURCE-DELETE", "each endpoint answers X-Api-Id in a dev build, none in a release build, and has its row in ACCESS", and "the git_sources table is created on this database". `roles.test.ts` covers the five new rows. The test ran on SQLite locally; CI runs the same file on Postgres, and the table is in the DDL list both databases share.

## Commands and results

| Command | Passed | Failed |
|---|---|---|
| `pnpm --filter @beepost-hub/server exec vitest run test/sources.test.ts` (required, SQLite) | 24 | 0 |
| `pnpm --filter @beepost-hub/server exec vitest run test/roles.test.ts test/guides.test.ts test/trash.test.ts test/key-rotation.test.ts test/guide-assets.test.ts` | 665 | 0 |
| `pnpm --filter @beepost-hub/server typecheck` | pass | – |
| `pnpm --filter @beepost-hub/web typecheck` | pass | – |
| `pnpm --filter @beepost-hub/web exec vitest run src/manage/ManageShell.test.tsx` | 15 | 0 |
| `pnpm run check:prod` in `apps/web` (release build carries no screen IDs) | pass | – |

Not run locally: `sources.test.ts` on Postgres. The CI matrix runs it.

Output of the required tests, run again on 2026-12-19 before review:

```
$ pnpm --filter @beepost-hub/server exec vitest run test/sources.test.ts
 ✓ test/sources.test.ts (24 tests) 6363ms
 Test Files  1 passed (1)
      Tests  24 passed (24)
```

Output of the project's checks:

```
$ pnpm --filter @beepost-hub/server typecheck
$ tsc --noEmit

$ pnpm --filter @beepost-hub/web typecheck
$ tsc --noEmit

$ pnpm run check:prod   # in apps/web
✓ built in 10.05s
check-prod: ok, 189 files, none holds data-screen-id or screen-badge
```

Both typechecks print no errors. The build also warns that some chunks are over 500 kB; that warning was there before this story.
