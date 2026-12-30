---
id: US-H11.2
title: Attach spec repositories
fr: FR-H11.1
persona: ADMIN
priority: M
status: done
after: []
touches: [apps/server/src/specs, apps/server/src/git, apps/server/src/routes/specrepos.ts, apps/server/src/db/schema.ts, apps/server/src/secrets/service.ts, apps/server/src/storage/store.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/src/main.ts, apps/server/src/storage/store.ts, apps/server/test/spec-repos.test.ts, apps/server/test/key-rotation.test.ts, apps/server/test/roles.test.ts, apps/web/src/manage, apps/web/src/api.ts, apps/web/src/App.tsx]
---
# US-H11.2 — Attach spec repositories

> [H11](spec.md) · **FR-H11.1 Reading spec repositories**

## User story

As a workspace owner, I want to attach the repositories that hold our specs, so that members read them in the hub and always see the latest push.

## Acceptance criteria

- [x] **AC1** On SCR-MANAGE-SPECREPOS an owner attaches a repository by URL, with no credential, a token or a deploy key (API-SPECREPO-ADD). A workspace can have several; the same URL twice answers 409.
- [x] **AC2** Every member sees the attached repositories with their default branch, last fetched commit and time (API-SPECREPO-LIST). Only owners add and remove; a non-member gets 404. No answer holds a credential.
- [x] **AC3** A push to any branch shows in the hub at the next scheduled fetch (`HUB_GIT_PULL_INTERVAL`), or within seconds when the forge calls API-SPECREPO-WEBHOOK with a valid signature. A bad signature answers 401.
- [x] **AC4** A failed fetch keeps the last commit and time readable and shows git's error, with credentials masked.
- [x] **AC5** Removing a repository (API-SPECREPO-REMOVE) deletes its clone, credential and branch rules from the hub and changes nothing on the forge.
- [x] **AC6** Attaching or removing a spec repository leaves the workspace's H7 source and guides unchanged.
- [x] **AC7** Rotating `HUB_SECRET_KEY` re-seals the credentials and webhook secrets of spec repositories with the others.

## Implementation notes

- Reuse `remoteOf`, the host guard, `runGit`, `newDeployKey`, `GitQueue` and the webhook signature check of US-H7.5 and US-H7.6; export or extract them rather than copying.
- A bare clone per repository under `$HUB_DATA_DIR/.spec-repos/<id>`, outside every workspace's folder. Branches deleted on the forge are pruned.
- New table `spec_repos`. Deleting the workspace for good deletes its clones.
- The form tells the owner that every member of the workspace will read the specs and pull requests of the repository.

## Required tests

Seam: the hub's HTTP API and the Manage screens — `pnpm --filter @beepost-hub/server test` and `pnpm --filter @beepost-hub/web test`

- `apps/server/test/spec-repos.test.ts` (AC1–AC6), `apps/server/test/key-rotation.test.ts` (AC7), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/manage/SpecReposScreen.test.tsx` (AC1, AC2, AC4)
