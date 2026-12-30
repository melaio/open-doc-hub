---
id: H11
title: Spec review — read and approve specs in the browser
status: approved
after: [H3, H7]
owner: duke
---
# H11 — Spec review: read and approve specs in the browser

Goal: let people who don't use Melaio read and approve specs in the hub. An owner attaches the repositories that hold a workspace's `specs/` folder. Members then read every spec, story and design on any branch, see the open pull requests that change specs, and approve one with a button: the hub commits `status: approved` to the pull request's branch and approves it on GitHub or GitLab, both in the reader's own name. The hub shows what the files and the forge say and adds no approval rule of its own. H11 replaces Melaio's P130, which was started as a separate server.

In this spec, **pull request** also means a GitLab merge request, and **forge** means GitHub or GitLab.

**Done when:** on one real GitHub repository and one real GitLab repository, a member who only uses a browser reads a spec and its stories on the default branch, finds the pull request `spec/a` → `feature/b` in the list, connects their forge account and clicks Approve; on the forge, that pull request then has a `status: approved` commit and an approval, both under that member's name.

## Functional requirements

### FR-H11.1 Reading spec repositories
- [US-H11.1](US-H11.1-spec-reader-package.md) (M) — `packages/specs`: reads specs from any commit, by the same rules as Melaio
- [US-H11.2](US-H11.2-spec-repositories.md) (M) — attach spec repositories to a workspace and keep them fresh

### FR-H11.2 Spec explorer
- [US-H11.3](US-H11.3-spec-list.md) (M) — a repository's specs on the chosen branch
- [US-H11.4](US-H11.4-spec-pages.md) (M) — spec, story, design and report pages

### FR-H11.3 Pull requests
- [US-H11.5](US-H11.5-pull-request-list.md) (M) — open pull requests, filtered by branch rules
- [US-H11.6](US-H11.6-pull-request-changes.md) (M) — what a pull request changes in the specs

### FR-H11.4 Approval
- [US-H11.7](US-H11.7-forge-accounts.md) (M) — connect a GitHub or GitLab account
- [US-H11.8](US-H11.8-approve.md) (M) — approve specs from the pull request's page

## Non-functional requirements

- **Secrets:** repository tokens, OAuth client secrets and members' forge tokens never appear in a log, an error or an API answer. Stored ones are sealed by `SecretService` and re-sealed by key rotation (US-H3.7).
- **Writes:** the hub writes to a spec repository or its forge only when a member clicks Approve.
- **Git safety:** H7's rules apply: allowed URL schemes, the private-address guard, hooks off, time and size limits, one git job at a time per repository.
- **Performance:** the list of a repository with 150 specs answers in under 1 s once it is cloned.
- **Both databases:** new tables work on SQLite and Postgres.
- **Correlation IDs:** every new screen and endpoint follows AGENTS.md and has its row in `ACCESS` and in `roles.test.ts`.

## Out of scope

- Signing in to the hub with GitHub or GitLab: members keep their hub account.
- Checking each reader's access on the forge: the workspace role decides who reads.
- Specs for group readers (US-H5.3), on the public site (US-H5.4), in search or over MCP.
- Merging, commenting on or requesting changes to a pull request, and editing a spec.
- Approving a pull request that comes from a fork.
- Proof that an approver read the spec, and acceptance of built stories.
- Spec Kit, Kiro and OpenSpec formats; forges other than GitHub and GitLab.
- Any change to the Melaio app or to H7's two-way sync.

## Decisions

- 2026-12-28 · Keep the separate spec server? → No: its features move into this hub, and `melaio-spec-server` is deleted once they are ported.
- 2026-12-28 · Who reads specs? → Any member of the workspace. A forge account is needed only to approve, so someone removed from the repository on the forge still reads until they leave the workspace.
- 2026-12-28 · Is a spec repository the workspace's H7 source? → Assumed: no. H7 checks out one branch to edit it; specs need every branch, read-only. They are separate bare clones, and a workspace can have several.
- 2026-12-28 · With whose token does the hub fetch and list pull requests? → Assumed: the repository's own token, set by the owner. Members therefore see the pull requests of a private repository attached to their workspace.
- 2026-12-28 · Who may approve? → Assumed: any member, viewers included. The forge decides through the member's own account.
- 2026-12-28 · Whose name is on the `status: approved` commit? → Assumed: the member who clicks Approve, never a bot.
- 2026-12-28 · Commit first or approve first? → Assumed: commit first, then approve the new commit, because a later commit can dismiss an approval.
- 2026-12-28 · Do branch rules restrict anything? → Assumed: no, they only filter the list. Without a rule, it shows every open pull request that changes `specs/`.
- 2026-12-28 · Port the Go code or run it next to the hub? → Assumed: rewrite it in TypeScript, so the hub stays one process with one database. The Go tests are the reference for behaviour.
- 2026-12-28 · Approved by MACALLAN-BE-Duke
