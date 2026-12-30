---
id: US-H11.6
title: Spec changes of a pull request
fr: FR-H11.3
persona: USER
priority: M
status: done
after: [US-H11.4, US-H11.5]
touches: [apps/server/src/forge, apps/server/src/specs, apps/server/src/routes/specpulls.ts, apps/server/src/auth/roles.ts, apps/server/test/spec-pull.test.ts, apps/server/test/roles.test.ts, apps/web/src/specs, apps/web/src/App.tsx]
---
# US-H11.6 — Spec changes of a pull request

> [H11](spec.md) · **FR-H11.3 Pull requests**

## User story

As an approver, I want to see what a pull request changes in the specs as rendered text, so that I approve the content instead of reading a raw diff.

## Acceptance criteria

- [x] **AC1** SCR-SPEC-PULL (API-SPECPULL-GET) lists each changed spec at the source branch's last commit, with its stories and criteria marked Added, Changed or Removed against the merge base.
- [x] **AC2** A reworded criterion shows the old and the new text. One whose box alone changed is marked Ticked or Unticked.
- [x] **AC3** A Diff tab shows the raw diff of every file under `specs/`. Files outside it are only counted, with a link to the forge.
- [x] **AC4** The page shows the commit being read, who approved on the forge, and Open on GitHub or Open on GitLab.
- [x] **AC5** When a new commit arrives while the page is open, it says New commits and offers Reload; the text being read doesn't change by itself.
- [x] **AC6** A pull request that matches no branch rule still opens by its link.

## Implementation notes

- Contents come from the bare clone. A pull request from a fork needs its head fetched by the forge's own ref (`refs/pull/<n>/head`, `refs/merge-requests/<n>/head`).
- Compare the results of `packages/specs` at the two commits; criteria are matched by id.

## Required tests

Seam: the hub's HTTP API against a fake forge, and SCR-SPEC-PULL — `pnpm --filter @beepost-hub/server test` and `pnpm --filter @beepost-hub/web test`

- `apps/server/test/spec-pull.test.ts` (AC1–AC4, AC6, and a pull request from a fork), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/specs/SpecPull.test.tsx` (AC1–AC5)
