---
id: H14
title: Many docs repositories in one workspace
status: approved
---
# H14 — Many docs repositories in one workspace

Let a team with very many services keep each service's docs where they choose, and still read them all in one place. Today a workspace has one git repository at most. With this spec an owner picks, per workspace, any mix of:

- **one shared repository** for everything (as today);
- **a repository per service**, each shown at its own folder, such as `services/billing`;
- **both**: a shared repository at the root and service repositories in folders below it.

One workspace per service stays possible too; it needs nothing new.

**Done when:** a workspace shows `team-docs` at the root and 50 service repositories under `services/`; a page edited on the web or over MCP is committed to the repository it came from and to no other; one unreachable repository doesn't delay or break the rest; and a workspace attached before this spec works on with no change, its webhook address included.

The behaviour is in [UC-002](../../docs/domain/UC-002-bring-docs-from-several-repositories.md) and [UC-003](../../docs/domain/UC-003-change-a-page-in-its-own-repository.md); the technical design is in [design.md](design.md). This replaces H7's out-of-scope line "More than one git repo per workspace".

## Non-functional requirements

- **Git safety, secrets:** H7's rules hold for each repository; `HUB_GIT_MAX_MB` is per repository.
- **One writer per repository:** git work on one repository runs one job at a time; different repositories don't wait for each other. At most 4 scheduled pulls run at once.
- **Performance:** the content tree of 50 repositories and 5 000 pages answers in under 500 ms p95.
- **Storage:** works on SQLite and Postgres; existing sources are carried over at start-up.
- **Correlation IDs:** existing `API-SOURCE-…` IDs stay; new endpoints get new ones and rows in `ACCESS`. Design: [design.md](design.md).

## Items

- [H14.1](H14.1-sources-get-their-own-id-and-folder.md) Sources get their own id and folder
- [H14.2](H14.2-attach-a-repository-at-a-folder.md) Attach a repository at a folder
- [H14.3](H14.3-detach-one-keep-the-others-and-the-old-webhook.md) Detach one, keep the others and the old webhook
- [H14.4](H14.4-save-a-page-to-the-repository-it-belongs-to.md) Save a page to the repository it belongs to
- [H14.5](H14.5-pull-each-repository-on-its-own.md) Pull each repository on its own
- [H14.6](H14.6-move-a-page-between-repositories.md) Move a page between repositories
- [H14.7](H14.7-manage-the-repositories-on-the-sources-screen.md) Manage the repositories on the sources screen
- [H14.8](H14.8-attach-a-list-of-repositories-at-once.md) Attach a list of repositories at once

## Out of scope

- Finding repositories by itself in a GitHub organisation or a GitLab group.
- Changing a repository's folder in place: detach it and attach it at the new folder.
- Git repositories for collections, notebooks or OpenAPI files.
- Pull requests or review branches instead of a direct push.
- Repositories inside each other's folders, except below the one at the root.

## Decisions

- 2026-12-30 · One shared repository, one workspace per service, or many repositories in one workspace? → The team chooses; all three must be possible.
- 2026-12-30 · Which of the three parts are wanted? → All of them; this one comes after H13.
- 2026-12-30 · May repositories be inside each other's folders? → Assumed: only below the one at the root.
- 2026-12-30 · What happens to the pages of a detached repository? → Assumed: they stay as the workspace's own when no repository is at the root; else they go to the trash, since they would otherwise be uncommitted files of the root's repository.
- 2026-12-30 · What if a repository is attached at a folder that is already shared? → Assumed: the owner is told who will read its pages and must confirm.
- 2026-12-30 · What if the root's repository and an attached one have the same folder? → Assumed: attaching is refused while the root has pages there; when they come later by a pull, the attached one is shown and the root's has a warning.
- 2026-12-30 · How are very many repositories attached? → Assumed: by pasting a list that shares one token, at most 100 at a time; no discovery from the git host.
- 2026-12-30 · Approved by MACALLAN-BE-Duke
