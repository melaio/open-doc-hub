---
id: US-H7.6
title: Pull on a button, a webhook or a schedule
fr: FR-H7.3
persona: ADMIN
priority: M
status: done
after: [US-H7.5]
touches: [apps/server/src/git/source.ts, apps/server/src/git/queue.ts, apps/server/src/routes/sources.ts, apps/server/src/auth/roles.ts, apps/server/src/config.ts, apps/server/src/app.ts, apps/server/src/search/index.ts, apps/web/src/manage/SourcesScreen.tsx, apps/server/test/sources-pull.test.ts, apps/server/test/roles.test.ts, apps/server/src/db/schema.ts, apps/server/src/secrets/service.ts, apps/server/src/main.ts, apps/server/src/storage/guides.ts, apps/web/src/api.ts, apps/web/src/manage/SourcesScreen.test.tsx]
---
# US-H7.6 — Pull on a button, a webhook or a schedule

> [H7](spec.md) · **FR-H7.3 Git sources** — changes pushed to the repo reach the hub by themselves.

## User story

As a doc writer who also edits in my own editor, I want what I push to the repo to show in the hub soon after, so that the repo and the hub never drift.

## Acceptance criteria

- [x] **AC1** API-SOURCE-PULL (editor) fetches and fast-forwards the branch; the tree, the search index (H2.5) and the source's head commit and last pull time reflect it.
- [x] **AC2** API-SOURCE-WEBHOOK (public) accepts a push event signed with the source's webhook secret (GitHub `X-Hub-Signature-256`, GitLab `X-Gitlab-Token`, Gitea `X-Gitea-Signature`) and queues a pull; a bad or missing signature answers 401 and a push to another branch is ignored with 202.
- [x] **AC3** Each attached workspace pulls every `HUB_GIT_PULL_INTERVAL` (default 300 s); `0` turns the schedule off.
- [x] **AC4** Git work of one workspace runs one job at a time: a save during a pull waits and then succeeds; ten webhook calls in a second run at most two pulls.
- [x] **AC5** A pull that cannot fast-forward because the hub has unpushed commits rebases them as US-H7.7 does; a failed pull keeps the files as they were and shows its error on SCR-MANAGE-SOURCES.
- [x] **AC6** SCR-MANAGE-SOURCES shows the webhook URL and secret to copy (owner only), a Pull now button and the last 20 sync events with time, kind, commit and result.

## Implementation notes

- The webhook URL carries the workspace name; the secret is generated on attach and stored through `SecretService`.
- Search reindexes only the changed paths from `git diff --name-only old..new`.

## Required tests

- `apps/server/test/sources-pull.test.ts` (AC1–AC5)
- `apps/web/src/manage/SourcesScreen.test.tsx` (AC6)

## Decisions

- 2026-12-19 · US-H7.6 needs a schema change, which you asked me to check with you first. The webhook secret (AC2, sealed through SecretService) and the last 20 sync events (AC6) both need storage, but `git_sources` has neither. How should I store them? → Column + new table
- 2026-12-19 · AC5 says a pull that can't fast-forward rebases the hub's unpushed commits "as US-H7.7 does", but US-H7.7 is still todo, so there's no commit-on-save and no rebase code yet. What should US-H7.6 do? → Build the rebase here
