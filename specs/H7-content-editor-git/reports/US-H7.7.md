# Report — US-H7.7 Every save is a commit and a push; conflicts are shown

## What changed

- `apps/server/src/storage/guides.ts`: each write tells `gitWork` what it changed (`GitChange`: verb, the absolute paths, the user, and for a save its guide path and text). That covers save/create (`add`/`update`), asset upload (`add`), move, delete, folder delete and restore. On a workspace with a repo the answer gets `git: { commit, pushed, error? }`. A save re-reads its version from disk after git (AC2).
- `apps/server/src/git/source.ts`:
  - `writing` commits and pushes in the same turn of the workspace's queue.
  - `commitPush` stages only the named paths (`:(literal)`; `.beepost-hub/` and `.editors.json` excluded) and commits with `--author=<user>` as `Beepost Hub` (committer), message `docs: <verb> <path>` (a move: `docs: move <a> to <b>`).
  - `pushBranch` runs `git push -- <url> HEAD:refs/heads/<branch>`, never with force. When the push is refused it fetches. If HEAD doesn't hold the remote's head, it rebases and pushes again (AC2). A rebase conflict on a save calls `conflicted`: the commit is dropped, the files take the remote's version, and the save answers 409 `{ conflict: { path, remote, mine, version } }` (AC3). Any other failure keeps the commit, answers `git.pushed: false` and sets `lastError: "Not pushed: …"` (AC4).
  - `pullNow` pushes the commits a failed push left (AC4).
  - A user with no email commits as `<name> <user-id@users.hub.invalid>`.
  - A write made inside another one (API-GUIDE-CREATE's save) runs at once instead of waiting in the queue behind itself (AsyncLocalStorage). Before this it deadlocked on an attached workspace.
- `apps/server/src/routes/guides.ts`: move, folder delete and asset upload pass the user (the commit's author).
- `apps/web/src/manage/ConflictView.tsx` (new): the repository's text beside the user's, a "Resolved text" box, Use theirs / Use mine / Save resolved / Discard mine. Save resolved saves on the remote's version.

## Outside touches

- `apps/web/src/manage/ContentScreen.tsx`: the save lives here, not in `MarkdownEditor.tsx`. It opens ConflictView on the git 409 (AC3) and shows "not pushed" after a save that wasn't pushed (AC4, "on the page").
- `apps/web/src/portal/api.ts`: the `GuideSaved` (with `git`) and `GuideConflict` types of API-GUIDE-SAVE's answers (AC3, AC4).
- `apps/web/src/manage/ConflictView.test.tsx`: the story's required UI test (AC3).
- `apps/server/test/sources-pull.test.ts` (US-H7.6's test): its laptop now runs `git pull --rebase` before pushing, because the hub pushes too (AC1, AC4). The "save during a pull" test checks `HEAD^` = the pulled commit, because the save is now a commit on top of it (AC1).
- `apps/server/test/sources.test.ts` (US-H7.5's test): after a save on an attached workspace it expected `?? docs/notes.md`. The page is now committed, so it expects a clean tree with only `docs/notes.md` in HEAD (AC1, AC5).

## Evidence

- **AC1** `sources-push.test.ts` › "API-GUIDE-SAVE, -ASSET-UPLOAD, -MOVE and -DELETE each make one commit…". After each call the remote's `main` is exactly one commit further, authored by `Ann Editor <ann@hub.test>`, committed by `Beepost Hub <hub@beepost-hub.invalid>`, and is the hub's HEAD. The messages are `docs: update docs/guide.md`, `docs: add docs/<asset path>`, `docs: move docs/other.md to docs/moved.md` (A/D of the two files) and `docs: delete docs/moved.md`. The save answers `git: { pushed: true, commit }`.
- **AC2** `sources-push.test.ts` › "fetches, rebases the hub's commit and pushes again…": the laptop pushes another line of the same page and `index.md` after the hub's read. The save answers 200 with `pushed: true`. `main^` is the laptop's commit, the file holds both edits, and the answered version is the sha256 of the merged text. › "a hub save and a laptop push at the same time both land" (git server slowed by 150 ms): both changes are on `main` and the hub's HEAD is the remote's.
- **AC3** `sources-push.test.ts` › "answers 409 with the remote's text and mine…": same line on both sides → 409 `{ conflict: { path: "guide", remote, mine, version: sha256(remote) } }`. The remote keeps the laptop's commit, the hub's HEAD is that commit on `main`, the file is the remote's text and `git status` is clean. Saving the resolved text with `If-Match: <conflict.version>` answers 200, pushed on top of the laptop's commit. UI: `ConflictView.test.tsx`, 5 tests on AC3. The view shows both versions, and Use theirs / Use mine fill the resolved text. Save resolved sends `If-Match: "v-remote"`, and a failure keeps the view. In SCR-MANAGE-CONTENT a git 409 opens the view, disables Save, and the resolved save ends it with "Saved.". Discard mine shows the remote's text.
- **AC4** `sources-push.test.ts` › "keeps the commit, answers Not pushed…": with the git server answering 503, the save answers 200 `git: { pushed: false, commit, error: /503/ }`. The commit is the hub's HEAD, the remote hasn't moved, and API-SOURCE-GET's `lastError` (shown on SCR-MANAGE-SOURCES) is `Not pushed: …503`. The next save pushes both commits and clears `lastError`. › "is pushed by the next pull": API-SOURCE-PULL pushes the kept commit. › "the hub never force-pushes": every recorded `git push` (more than 5) has no `-f`/`--force*`/`--mirror`/`--delete` and ends with `HEAD:refs/heads/main`. The page notice: `ConflictView.test.tsx` › "AC4: a save that was committed but not pushed says so on the page".
- **AC5** `sources-push.test.ts` › "a save commits the page alone…": `.beepost-hub/editors.json` exists, `git status --porcelain --untracked-files=all` is empty, HEAD holds only `docs/guide.md`, and no commit on the remote names `.beepost-hub` or `.editors.json`. `sources.test.ts` (US-H7.5/AC2) checks the same after a new page.
- **AC6** `sources-push.test.ts` › "saves, uploads, moves and deletes write files as before and run no git command": on workspace `plain`, create, save, asset upload, move and delete each write their files and answer no `git`. There is no `.git`, and the wrapped `runGit` recorded no call.

## Test runs (2026-12-19, SQLite)

- `pnpm --filter @beepost-hub/server typecheck` → no errors
- `pnpm --filter @beepost-hub/web typecheck` → no errors
- `pnpm --filter @beepost-hub/server exec vitest run test/sources-push.test.ts test/sources-pull.test.ts test/sources.test.ts test/guides.test.ts test/guide-assets.test.ts` → 5 files, 105 passed, 0 failed (`sources-push.test.ts`: 10)
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ConflictView.test.tsx src/manage/ContentScreen.test.tsx` → 2 files, 22 passed, 0 failed (`ConflictView.test.tsx`: 6)
