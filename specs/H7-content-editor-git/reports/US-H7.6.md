# Report — US-H7.6 Pull on a button, a webhook or a schedule

## What changed

- `apps/server/src/git/queue.ts` (new): `GitQueue` runs a workspace's git work one job at a time. A pull asked while another is still waiting joins it.
- `apps/server/src/git/source.ts`: `pull()` runs `git fetch` on the branch, then `merge --ff-only`. It reindexes the pages in `git diff --name-only old..new` (under the source's folder) and stores `head` and `last_pull_at`; a failure goes to `last_error`. Attach, detach and the deploy key share the queue. A branch that can't fast-forward answers 409 until AC5.
- `apps/server/src/routes/sources.ts`: API-SOURCE-PULL `POST /api/workspaces/:ws/source/pull`.
- `apps/server/src/auth/roles.ts`: `"API-SOURCE-PULL": "editor"`.
- `apps/server/src/app.ts`: the `pulled` hook calls `search.guide` for each changed page only.
- AC2: attach seals a new 32-byte webhook secret. API-SOURCE-WEBHOOK (`POST /api/workspaces/:ws/source/webhook`, public) keeps the raw body and checks it in constant time against GitHub's `X-Hub-Signature-256`, Gitea's `X-Gitea-Signature` or GitLab's `X-Gitlab-Token`. A signed push to the branch queues a pull and answers 202 `{queued: true}`. Another branch or another event answers 202 `{queued: false, reason}`.
- AC3: `config.ts` reads `HUB_GIT_PULL_INTERVAL` as whole seconds (default 300; 0 or anything invalid as said in the test). `GitSources.start()` sets one timer that queues a pull for every attached workspace not in the trash; `app.ts` starts it and stops it on close, waiting for the git work in progress.
- AC4: `GuideStore.gitWork` (set by `GitSources`) makes every guide write of a workspace with an attached repo wait in its git queue: save, create, move, trash, restore, folder removal and asset upload. While attaching, the source isn't attached yet, so moving the pages to the trash doesn't wait for itself.
- AC5: a branch that can't fast-forward is rebased (`git -c user.name=Beepost Hub -c user.email=… rebase --no-autostash`). The hub is the committer and the authors stay. A failed rebase runs `rebase --abort` and answers 409 ("… can't be rebased …, nothing was changed"). The error goes to `last_error` and to a `failed` sync event.
- AC6: `git_sync_events` stores the attach and each pull: time, kind (`attach`, `manual`, `webhook`, `schedule`), commit, result and error. Only the last 20 per workspace are kept, and detaching deletes them. API-SOURCE-EVENTS (`GET …/source/events`, viewer) answers them newest first. SCR-MANAGE-SOURCES shows Pull now (editors), the webhook URL and secret with copy buttons (owners; the secret stays hidden until shown) and the events table.

Choices the story didn't settle:
- API-SOURCE-WEBHOOK-GET (owner) answers the path and the secret. The secret stays out of API-SOURCE-GET, which viewers can call. A source attached before this story gets its secret on the first read.
- A workspace with no repo answers 401 on the webhook, like a bad signature, so a caller can't tell the two apart.

Decided with the owner on 2026-12-19: the webhook secret goes in a new `webhook_secret` column of `git_sources`, and sync events in a new `git_sync_events` table (AC2, AC6). The rebase of AC5 is built in this story.

## Outside touches

- `apps/server/test/roles.test.ts`: the access matrix test must cover every `ACCESS` key, so API-SOURCE-PULL (AC1), API-SOURCE-WEBHOOK and API-SOURCE-WEBHOOK-GET (AC2) and API-SOURCE-EVENTS (AC6) needed rows.
- `apps/server/src/db/schema.ts`: the `webhook_secret` column on `git_sources`, in the SQLite and Postgres tables, `CREATE TABLE` and `ADDED_COLUMNS` (AC2). Also the new `git_sync_events` table with its index (AC6). The owner approved both on 2026-12-19.
- `apps/server/src/storage/guides.ts`: the `gitWork` hook and `writeIn`, so guide writes wait in the git queue (AC4: "a save during a pull waits").
- `apps/web/src/api.ts`: the client functions `pullSource`, `getWebhook` and `getSyncEvents`, and their types, for SCR-MANAGE-SOURCES (AC6).
- `apps/server/src/secrets/service.ts`: the webhook secret is sealed and opened with its own AAD (`webhook`) and re-sealed on key rotation (AC2: "stored through `SecretService`").
- `apps/server/src/main.ts`: passes `HUB_GIT_PULL_INTERVAL` from the config to the app (AC3).

## Evidence

- **AC1** `sources-pull.test.ts` › "an editor pulls: the branch is fast-forwarded and the tree, the search index, the head and the last pull time follow". A push changes `docs/02-reference.md`, adds `docs/04-faq.md` and edits `README.md`, which is outside `docs/`. A viewer gets 403. The editor gets 200 with `X-Api-Id: API-SOURCE-PULL`, `result: updated` and `changed: ["02-reference", "04-faq"]`, so only those pages are reindexed. The clone's HEAD is the pushed commit, and the tree shows "Reference v2" and "FAQ". A search for `zebracorn` finds "Reference v2". API-SOURCE-GET answers the new `head`, a later `lastPullAt` and no `lastError`. The second test checks that a pull with nothing new answers `unchanged` and keeps the head, and that a workspace with no repo answers 404. Run on 2026-12-19: `pnpm --filter @beepost-hub/server exec vitest run test/sources-pull.test.ts test/roles.test.ts test/sources.test.ts` → 3 files, 629 passed, 0 failed (`roles.test.ts` covers the new ACCESS row; `sources.test.ts` still passes on the queue). `pnpm --filter @beepost-hub/server typecheck` → no errors.
- **AC2** `sources-pull.test.ts` › "US-H7.6/AC2 API-SOURCE-WEBHOOK", 4 tests:
  - The owner reads `{ path: "/api/workspaces/w/source/webhook", secret }` (64 hex characters, made on attach). Editors and viewers get 403. API-SOURCE-GET never shows the secret.
  - A GitHub push signed with `X-Hub-Signature-256: sha256=<HMAC>` answers 202 `{queued: true}` with `X-Api-Id: API-SOURCE-WEBHOOK`. The queued pull brings the pushed commit.
  - A GitLab push (`X-Gitlab-Token`) and a Gitea push (`X-Gitea-Signature`) each answer 202 `{queued: true}` and bring their commits.
  - These answer 401: no signature, a wrong HMAC, an empty `sha256=`, a wrong Gitea HMAC, a wrong GitLab token, a body changed after signing, a workspace with no repo and an unknown workspace. A signed push to `refs/heads/release` and a signed `ping` answer 202 `{queued: false}`. 800 ms later the head and `lastPullAt` haven't moved.
  
  Run on 2026-12-19: `pnpm --filter @beepost-hub/server exec vitest run test/sources-pull.test.ts test/roles.test.ts test/sources.test.ts test/key-rotation.test.ts` → 4 files, 647 passed, 0 failed (`roles.test.ts` covers both new ACCESS rows; `key-rotation.test.ts` re-seals the new `webhook_secret` column). `pnpm --filter @beepost-hub/server typecheck` → no errors. These ran on SQLite; CI runs them on Postgres.
- **AC3** `sources-pull.test.ts` › "US-H7.6/AC3 the schedule", 2 tests. In `configFromEnv`, `HUB_GIT_PULL_INTERVAL` is 300 when unset; `0` reads as 0, `60` as 60, and `soon` falls back to 300. With 0 (this file's hub), a push isn't pulled after 1.5 s: `head` and `lastPullAt` stay the same, and a pull by hand still brings it. A hub restarted with `pullInterval: 0.3` has two workspaces, `s1` and `s2`, attached to `plain`. After one push, each pulls the commit by itself and shows "Home v2". Run on 2026-12-19: `pnpm --filter @beepost-hub/server exec vitest run test/sources-pull.test.ts` → 1 file, 8 passed, 0 failed. `pnpm --filter @beepost-hub/server typecheck` → no errors.
- **AC4** `sources-pull.test.ts` › "US-H7.6/AC4 one git job at a time", 2 tests:
  - With the test git server slowed to 700 ms a request, a guide save (API-GUIDE-SAVE) is sent 150 ms after a pull starts. It answers 200 only after the pull (`order = ["pull", "save"]`). The file then holds the saved text and HEAD is the pulled commit.
  - With 300 ms a request, 10 signed webhook calls sent together all answer 202 `{queued: true}` in under 1 s. API-SOURCE-EVENTS then shows 1 or 2 `webhook` pulls since the calls, none failed.
- **AC5** `sources-pull.test.ts` › "US-H7.6/AC5 a pull that can't fast-forward", 2 tests on workspace `r`:
  - A hub commit that isn't pushed, plus a laptop push: the pull answers `result: rebased` and `changed: ["b"]`. `HEAD^` is the laptop's commit, the hub commit keeps its message and author, both edits are in the files, and the source's `head` follows.
  - A conflicting hub commit: the pull answers 409 "… can't be rebased …, nothing was changed". HEAD is still the hub commit, the branch is `main`, `git status` is clean and the file is unchanged. `head` and `lastPullAt` stay the same, and `lastError` holds the error. The newest event is `{kind: manual, result: failed, commit, error}`, before it the `rebased` one, and the oldest is `attach`.
- **AC6** `SourcesScreen.test.tsx`, 5 tests (`ManageShell.test.tsx` still passes):
  - An owner sees the webhook URL (`origin + /api/workspaces/w/source/webhook`) and a hidden secret. Show secret reveals it, and Copy URL / Copy secret put each on the clipboard.
  - An editor gets Pull now but no webhook. A viewer gets neither, and neither one calls API-SOURCE-WEBHOOK-GET.
  - The table shows the 20 events, newest first, with time, kind, the commit's first 12 characters and the result ("Failed: …" with its error).
  - Pull now calls API-SOURCE-PULL. It then shows "Pulled …: 2 page(s) changed.", the new head, and the new event on top.
  - A failed pull (409) shows its error under the button, as "Last error" and in the top event (AC5).

## Test runs (2026-12-19, SQLite)

- `pnpm --filter @beepost-hub/server typecheck` → no errors
- `pnpm --filter @beepost-hub/web typecheck` → no errors
- `pnpm --filter @beepost-hub/server exec vitest run test/sources-pull.test.ts test/roles.test.ts test/sources.test.ts test/key-rotation.test.ts test/guides.test.ts` → 5 files, 711 passed, 0 failed (`sources-pull.test.ts`: 12)
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/SourcesScreen.test.tsx src/manage/ManageShell.test.tsx` → 2 files, 20 passed, 0 failed (`SourcesScreen.test.tsx`: 5)
