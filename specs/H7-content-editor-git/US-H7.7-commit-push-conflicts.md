---
id: US-H7.7
title: Every save is a commit and a push; conflicts are shown
fr: FR-H7.3
persona: USER
priority: M
status: done
after: [US-H7.2, US-H7.6]
touches: [apps/server/src/git/source.ts, apps/server/src/git/queue.ts, apps/server/src/storage/guides.ts, apps/server/src/routes/guides.ts, apps/web/src/manage/MarkdownEditor.tsx, apps/web/src/manage/ConflictView.tsx, apps/server/test/sources-push.test.ts, apps/web/src/manage/ConflictView.test.tsx, apps/web/src/manage/ContentScreen.tsx, apps/web/src/portal/api.ts, apps/server/test/sources-pull.test.ts, apps/server/test/sources.test.ts]
---
# US-H7.7 — Every save is a commit and a push; conflicts are shown

> [H7](spec.md) · **FR-H7.3 Git sources** — the repo stays the source of truth.

## User story

As an editor, I want each save in the hub to land in the repo under my name, and to see a conflict when someone changed the same lines, so that no one's work is lost.

## Acceptance criteria

- [x] **AC1** On an attached workspace, API-GUIDE-SAVE, API-GUIDE-MOVE, API-GUIDE-DELETE and API-GUIDE-ASSET-UPLOAD each make one commit authored by the hub user's name and email (committer: the hub), message `docs: <verb> <path>`, then push to the branch.
- [x] **AC2** A push rejected as non-fast-forward fetches, rebases the hub's commit and pushes again; the save succeeds when the remote changed other lines.
- [x] **AC3** When the rebase conflicts, the hub aborts it, keeps the remote's version on disk and answers 409 with the page's remote text and the user's text; the editor shows both and saving the resolved text with the remote version succeeds.
- [x] **AC4** A push that fails for another reason (network, auth) keeps the commit, shows "not pushed" with the error on the page and SCR-MANAGE-SOURCES, and is retried on the next pull or save; the hub never force-pushes.
- [x] **AC5** Files under `.beepost-hub/` and hub bookkeeping are never in a commit; `git status` after a save shows a clean tree.
- [x] **AC6** On a workspace with no repo, saves write files exactly as before and run no git command.

## Implementation notes

- All of a workspace's git steps go through US-H7.6's queue.
- A user with no email in the hub commits as `<name> <user-id@users.hub.invalid>`.

## Required tests

- `apps/server/test/sources-push.test.ts` against a local bare repo with a second clone pushing concurrently (AC1–AC6)
- `apps/web/src/manage/ConflictView.test.tsx` (AC3 UI)
