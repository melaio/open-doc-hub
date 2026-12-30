---
id: US-H7.5
title: Attach a git repo as the workspace's source
fr: FR-H7.3
persona: ADMIN
priority: M
status: done
after: [US-H7.1, US-H7.3]
touches: [apps/server/src/db/schema.ts, apps/server/src/git/source.ts, apps/server/src/git/run.ts, apps/server/src/routes/sources.ts, apps/server/src/auth/roles.ts, apps/server/src/config.ts, apps/server/src/app.ts, apps/server/src/storage/guides.ts, apps/web/src/manage/SourcesScreen.tsx, Dockerfile, apps/server/test/sources.test.ts, apps/server/src/secrets/service.ts, apps/server/src/main.ts, apps/server/test/roles.test.ts, apps/web/src/api.ts]
---
# US-H7.5 — Attach a git repo as the workspace's source

> [H7](spec.md) · **FR-H7.3 Git sources** — bring the docs repo in one go.

## User story

As a workspace owner, I want to attach our docs repo to the workspace, so that its Markdown becomes the workspace's guides without copying anything by hand.

## Acceptance criteria

- [x] **AC1** SCR-MANAGE-SOURCES lets an owner enter a URL, a branch (default: the remote's default), an optional folder and either an HTTPS token or a generated SSH deploy key whose public half is shown to copy; API-SOURCE-TEST checks access and lists the branch's head commit without writing anything.
- [x] **AC2** API-SOURCE-SET clones the branch into the guides folder and the Content tree shows the repo's pages; on an existing non-empty guides folder it answers 409 unless the request confirms moving them to the trash (H3.2).
- [x] **AC3** API-SOURCE-GET returns URL, branch, folder, credential kind, public key, last pull and push times, head commit and last error, never a token or private key; the credential is stored through `SecretService` encrypted.
- [x] **AC4** A `file://`, `ext::` or other URL scheme answers 400; a host resolving to a private or loopback address answers 400 unless `HUB_GIT_ALLOW_PRIVATE=1`; a repo over `HUB_GIT_MAX_MB` stops the clone with 413 and leaves the guides folder as it was.
- [x] **AC5** API-SOURCE-DELETE (owner) detaches the repo: the files stay as plain guides, `.git` is removed, and the workspace works as one with no repo.
- [x] **AC6** Editors and viewers see the source read-only and get 403 on API-SOURCE-SET, API-SOURCE-TEST and API-SOURCE-DELETE; each endpoint answers `X-Api-Id` in dev builds and has its row in `ACCESS`; the table is created on SQLite and Postgres.

## Implementation notes

- Table `git_sources` (workspace, url, branch, folder, credential kind, secret ref, public key, head, last pull, last push, last error).
- Run git via `child_process` with `GIT_TERMINAL_PROMPT=0`, `core.hooksPath=/dev/null`, `protocol.allow` limited to https and ssh, `GIT_SSH_COMMAND` with a temp key file (0600, deleted after) and a known-hosts file kept per workspace.
- `.editors.json` moves to `.beepost-hub/editors.json` (ODF tool state), listed in `.git/info/exclude`.

## Required tests

- `apps/server/test/sources.test.ts` against a local bare repo with `HUB_GIT_ALLOW_PRIVATE=1` (AC1–AC6)
