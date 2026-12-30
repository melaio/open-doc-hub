---
id: US-H11.5
title: Pull requests by branch rule
fr: FR-H11.3
persona: USER
priority: M
status: done
after: [US-H11.3]
touches: [apps/server/src/forge, apps/server/src/specs, apps/server/src/routes/specpulls.ts, apps/server/src/config.ts, apps/server/src/db/schema.ts, apps/server/src/auth/roles.ts, apps/server/test/spec-pulls.test.ts, apps/server/test/roles.test.ts, apps/web/src/specs, apps/web/src/manage, README.md, docker-compose.yml, apps/server/src/app.ts, apps/server/src/main.ts, apps/web/src/App.tsx]
---
# US-H11.5 — Pull requests by branch rule

> [H11](spec.md) · **FR-H11.3 Pull requests**

## User story

As an approver, I want the list to show only the pull requests that match our branch rules, so that I don't sift through code reviews.

## Acceptance criteria

- [x] **AC1** With the rule `spec/*` → `feature/*`, SCR-SPEC-PULLS (API-SPECPULL-LIST) shows the pull request `spec/a` → `feature/b`, and neither `feature/b` → `main` nor `fix/c` → `feature/b`.
- [x] **AC2** `*` also matches `/`: `spec/*` matches `spec/team/a`. A pull request is shown when at least one rule matches.
- [x] **AC3** Without a rule, the list shows every open pull request that changes a file under `specs/`.
- [x] **AC4** Only pull requests that touch specs/ is on by default; turned off, those that match a rule without changing `specs/` show too.
- [x] **AC5** While an owner edits a rule on SCR-MANAGE-SPECREPOS, the open pull requests it would match show before saving (API-SPECRULE-PREVIEW). Other members see the rules read-only.
- [x] **AC6** Each row has the number, title, author, source and target branch, changed specs and approval state on the forge.
- [x] **AC7** A repository on a host that is neither the configured GitHub nor GitLab keeps its spec pages, and says why it has no pull requests. A forge that is down or refuses the token is reported, never shown as an empty list.

## Implementation notes

- The hub calls the forge's API with the repository's own token; a public repository works without one, within the forge's rate limit. A deploy key can't call the API: the screen then asks the owner for a token.
- `HUB_GITHUB_URL` (default `https://github.com`) and `HUB_GITLAB_URL` (default `https://gitlab.com`) accept self-managed servers. The private-address guard also covers these calls.
- New table `spec_rules`: repository, source pattern, target pattern, position.

## Required tests

Seam: the hub's HTTP API against a fake forge, and the screens — `pnpm --filter @beepost-hub/server test` and `pnpm --filter @beepost-hub/web test`

- `apps/server/test/spec-pulls.test.ts` (AC1–AC7, on GitHub and GitLab), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/specs/SpecPulls.test.tsx` (AC4–AC7)
