---
id: US-H11.3
title: Spec list by branch
fr: FR-H11.2
persona: USER
priority: M
status: done
after: [US-H11.1, US-H11.2]
touches: [apps/server/src/specs, apps/server/src/routes/specs.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/test/specs.test.ts, apps/server/test/roles.test.ts, apps/web/src/specs, apps/web/src/portal/PortalShell.tsx, apps/web/src/App.tsx, apps/server/package.json, pnpm-lock.yaml, Dockerfile]
---
# US-H11.3 — Spec list by branch

> [H11](spec.md) · **FR-H11.2 Spec explorer**

## User story

As a member, I want to see every spec of a repository on the branch I choose, so that I know which ones are drafts, which are approved and how far each has got.

## Acceptance criteria

- [x] **AC1** SCR-SPEC-LIST shows the specs of the default branch (API-SPEC-LIST): id, title, `draft` or `approved`, and stories done out of the total.
- [x] **AC2** Choosing another branch changes the list and the URL, and that URL opens the same branch for another member. A branch that no longer exists is reported with a link to the default branch.
- [x] **AC3** The search box matches id and title, and works together with the status filter.
- [x] **AC4** Specs in `specs/_archive` stay hidden until Show archived is on.
- [x] **AC5** A spec approved on the viewed branch but not on the default one is labelled `Approved on <branch>, not in <default branch> yet`. It is matched by id, so an archived spec counts.
- [x] **AC6** Malformed files are listed under Problems with path and reason. A repository without `specs/` shows an empty state that says so.
- [x] **AC7** The portal shows a Specs tab to members of a workspace with at least one spec repository, and to nobody else. With several repositories the member chooses one.

## Implementation notes

- Port of `server/repos/specs.go` and `web/src/components/SpecList.tsx` in `melaio-spec-server`. Any status other than `draft` reads as `approved`, as in Melaio.
- Cache a list by commit, not by branch, with a bound on how many are kept.

## Required tests

Seam: the hub's HTTP API and SCR-SPEC-LIST — `pnpm --filter @beepost-hub/server test` and `pnpm --filter @beepost-hub/web test`

- `apps/server/test/specs.test.ts` (AC1, AC2, AC5, AC6, and 150 specs in under 1 s), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/specs/SpecList.test.tsx` (AC1–AC7)
