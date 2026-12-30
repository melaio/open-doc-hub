---
id: H7
title: Content editor & git sources — admin shell, Markdown editor, two-way git sync
status: approved
after: [H2, H3, H5]
owner: duke
---
# H7 — Content editor & git sources: admin shell, Markdown editor, two-way git sync

Goal: give the people who write a workspace's docs one place to manage them, and let a team bring its docs as they already are: a Markdown repo. A new admin shell at `/w/:ws/manage` has a left sidebar (Content, Sources, Members, Env, Trash, Settings, and Users and Groups for org admins) and a centre with a Markdown editor and live preview. An owner attaches a git repo to the workspace: the hub clones it into the workspace's guides folder, reads it by the Open Docs Folder standard (H8: first H1 is the title, a number prefix is the order, `index.md`/`README.md` is the folder's page, images next to the pages), pulls on a button, a webhook or a schedule, and turns every save in the editor into a commit by the hub user and a push. Content stays plain files: no page lives in the database, an existing repo works unmodified, and a workspace with no repo works as it does today. The public docs portal (H2, H5) is unchanged.

**Done when:** an owner attaches `https://git.example.com/acme/docs.git` (branch `main`, folder `docs/`) with a deploy key; the Content tree shows `docs/01-getting-started/README.md` as the group "Getting started" first, with its pages titled by their H1 and its PNG screenshots shown in the preview and on the portal; an editor fixes a typo and saves, and `git log` on the remote shows a commit authored by that editor; a push to the remote from a laptop reaches the hub through the webhook within seconds; an edit to the same line on both sides shows the editor a conflict to resolve instead of being lost or force-pushed; and a workspace with no repo edits its guides in the same editor exactly as before.

## Functional requirements

### FR-H7.1 Admin shell and editor
- [US-H7.1](US-H7.1-admin-shell.md) (M) — `/w/:ws/manage` shell with left sidebar; existing management screens moved in with their IDs
- [US-H7.2](US-H7.2-markdown-editor.md) (M) — content tree and Markdown editor with preview, frontmatter panel, create, rename, delete
- [US-H7.8](US-H7.8-workspace-overview.md) (S) — workspace overview dashboard: numbers, getting-started checklist, APIs, public site

### FR-H7.2 Reading a Markdown repo
- [US-H7.3](US-H7.3-repo-conventions.md) (M) — guides read by ODF (H8) through `packages/odf`: titles, order, folder pages, slugs, links
- [US-H7.4](US-H7.4-guide-assets.md) (M) — images and files next to the pages, served safely; new ones in ODF's `assets/`

### FR-H7.3 Git sources
- [US-H7.5](US-H7.5-git-source.md) (M) — attach, test and detach a git repo; credentials encrypted
- [US-H7.6](US-H7.6-pull-webhook-schedule.md) (M) — pull on a button, a webhook or a schedule
- [US-H7.7](US-H7.7-commit-push-conflicts.md) (M) — every save is a commit and a push; conflicts shown, never lost

## Non-functional requirements

- **Files, not a CMS:** guide content and assets are files under `$HUB_DATA_DIR/<ws>/guides/`; the database keeps only the source's settings, sync state and the H5 audiences. Hub bookkeeping inside the folder (`.editors.json`) moves to `.beepost-hub/` (ODF tool state), which the hub lists in `.git/info/exclude` and never commits.
- **Git safety:** only `https://` and `ssh://`/`git@` URLs; hosts that resolve to private or loopback addresses are refused unless `HUB_GIT_ALLOW_PRIVATE=1` (as the runner's SSRF guard, US-H1.5); git runs with hooks off, no submodules, no LFS smudge, a 60 s timeout and a clone size limit `HUB_GIT_MAX_MB` (default 200). The hub never force-pushes.
- **Secrets:** tokens and deploy keys are stored through the encrypted `SecretService`, never returned by an API, never in logs or git remote URLs on disk.
- **One writer:** git operations of a workspace run one at a time (a per-workspace queue); a save during a pull waits, it does not fail.
- **Performance:** a pull that changes 50 pages updates the tree and the search index (H2.5) in under 5 s for a 2 000-page repo.
- **Image:** the Docker image ships `git` and `openssh-client`.
- **Correlation IDs:** every new screen and endpoint follows AGENTS.md and has its row in `ACCESS`.

## Out of scope

- Pull requests or review branches instead of direct push; choosing a branch per save.
- More than one git repo per workspace; git sources for Collections (notebooks) or OpenAPI files.
- A WYSIWYG editor, real-time co-editing, MDX or custom components in pages.
- Changing the public portal's look or URLs.
- Hosting the git remote in the hub, or git over the hub's own HTTP.
- Moving guide content into the database.

## Decisions

- 2026-12-14 · Where does content come from? → A git repo with two-way sync: the hub clones it into the workspace's guides folder, pulls on a button, a webhook or a schedule, and each save in the web editor is a commit by the hub user followed by a push.
- 2026-12-14 · What is the editor's scope? → A new admin shell at `/w/:ws/manage` with a left sidebar (Content tree, Sources, Members, Env, Trash, Settings; Users and Groups for org admins) and a Markdown editor with preview; the public portal stays as it is.
- 2026-12-14 · Push straight to the branch or open a PR? → Assumed: push straight to the configured branch; PRs are out of scope for now.
- 2026-12-14 · Who attaches a repo and who edits? → Assumed: workspace owners attach, change and detach a source; editors edit, create, move and delete pages; viewers open the shell read-only.
- 2026-12-14 · What happens to guides already in the workspace when a repo is attached? → Assumed: attaching asks for confirmation and moves them to the trash (H3.2) before the clone; an empty guides folder is attached without asking.
- 2026-12-14 · Can the docs live in a subfolder of the repo? → Assumed: yes, an optional folder (e.g. `docs/`); only files under it are shown and edited.
- 2026-12-14 · Where does hub metadata live? → Assumed: audiences stay in the database; `.editors.json` moves to `.dochub/`, excluded through `.git/info/exclude`, so the repo gets no hub files.
- 2026-12-14 · What is a conflict? → Assumed: the push is rejected, the hub fetches and rebases its commit; if the same lines changed on both sides the save answers 409 with both versions and the editor shows them to resolve; the hub never merges silently or force-pushes.
- 2026-12-14 · How does the hub run git? → Assumed: the `git` CLI in the image, not a JavaScript git library, for full protocol and SSH support.
- 2026-12-14 · What is the default schedule? → Assumed: every 5 minutes per attached workspace (`HUB_GIT_PULL_INTERVAL`, `0` turns it off), on top of the webhook.
- 2026-12-14 · Is the spec approved with its assumptions? → Yes: approved as drafted; build starts with US-H7.3.
- 2026-12-14 · Approved by MACALLAN-BE-Duke · spec_hash e7a292b89b00
- 2026-12-15 · Are the repo conventions the hub's own? → No: they are the Open Docs Folder standard (H8), shared with Melaio One. US-H7.3 reads through `packages/odf` and waits for US-H8.4; new folders get `index.md` instead of `_group.md`; pasted assets go to `assets/`; hub state lives in `.beepost-hub/` instead of `.dochub/`. The spec changed after approval and needs approving again.
- 2026-12-15 · Where does the build start now? → Assumed: US-H7.1 (admin shell) while H8 is built; US-H7.3 starts once US-H8.4 is done.
