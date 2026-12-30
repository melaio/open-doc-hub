---
id: US-H11.8
title: Approve specs from a pull request
fr: FR-H11.4
persona: USER
priority: M
status: done
after: [US-H11.6, US-H11.7]
touches: [apps/server/src/forge, apps/server/src/specs, apps/server/src/routes/specpulls.ts, apps/server/src/auth/roles.ts, apps/server/test/spec-approve.test.ts, apps/server/test/roles.test.ts, apps/web/src/specs, apps/server/src/app.ts, apps/server/test/testdata/fake-forge.ts, apps/server/test/testdata/fake-repo.ts]
---
# US-H11.8 — Approve specs from a pull request

> [H11](spec.md) · **FR-H11.4 Approval**

## User story

As an approver, I want one button that marks the specs approved and approves the pull request, so that I don't edit the file and then approve again on the forge.

## Acceptance criteria

- [x] **AC1** Given a pull request with one `status: draft` spec, when a member clicks Approve and confirms (API-SPECPULL-APPROVE), then the source branch has exactly one new commit that changes only the `status` line of that `spec.md`, its author is that member's forge account, and the pull request is approved at that commit.
- [x] **AC2** The confirmation lists the specs that will become approved, all selected, each of which can be deselected. Several specs go into one commit.
- [x] **AC3** When every selected spec is already approved, no commit is made and the pull request is approved at the commit being read.
- [x] **AC4** When the source branch has moved past the commit being read before Approve is clicked, nothing is written or approved, and the page says the pull request changed and asks to reload.
- [x] **AC5** When the commit is written but the forge refuses the approval, the page says so with the forge's reason. Approve again retries the approval only, with no second commit.
- [x] **AC6** The button is disabled, with its reason, for a pull request from a fork, a closed or merged one, and on GitHub for the pull request's own author.
- [x] **AC7** A member who may not push to the source branch writes nothing and is told which permission is missing.
- [x] **AC8** Without a connected forge account the button is Connect GitHub or Connect GitLab, and returns to the same pull request.

## Implementation notes

- Steps: read the pull request again, compare its head with the one the page sent, commit, then approve the new commit.
- GitHub: create the tree and the commit on the head being read, then update the branch without force, so a branch that moved is refused.
- GitLab: the Commits API with `last_commit_id` per file, then check the new commit's parent. If another commit slipped in between, stop before approving and report the commit that was written.
- Some repositories don't let the last person who pushed approve: AC5 covers the refusal, and a second member can then approve without a new commit.
- The endpoint takes a session, never an API token.

## Required tests

Seam: the hub's HTTP API against a fake forge, and SCR-SPEC-PULL — `pnpm --filter @beepost-hub/server test` and `pnpm --filter @beepost-hub/web test`

- `apps/server/test/spec-approve.test.ts` (AC1–AC7 on GitHub and GitLab, and GitLab's commit that slips in between), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/specs/SpecApprove.test.tsx` (AC2, AC4–AC8)
- By hand, on one real GitHub and one real GitLab repository: the spec's Done when
