---
id: H3
title: Admin & workspace management — users, workspaces, env
status: approved
after: [H1]
owner: duke
---
# H3 — Admin & workspace management: users, workspaces, env

Goal: give the people who run a hub the management H1 left out — owners rename, transfer and delete (to a trash they can restore from) their workspaces and collections; an org admin sees each user's workspaces and roles, changes emails and admin rights, and offboards a user in one step; every user manages their own API tokens; editors see and manage all env notebooks and secrets of a workspace on one screen, share variables across the workspace, and owners see who revealed which secret; an admin rotates `HUB_SECRET_KEY` without losing secrets.

**Done when:** an admin offboards a user who owned a workspace (after transferring it), an owner renames a workspace, deletes a collection and restores it from the trash with its secrets intact, an editor sets a workspace-shared token that a run picks up, the owner sees the reveal of that token in its history, and the hub restarts with a new `HUB_SECRET_KEY` and still runs with every secret.

## Functional requirements

### FR-H3.1 Workspaces and collections
- [US-H3.1](US-H3.1-workspace-settings.md) (M) — workspace settings: rename workspace and collections, transfer ownership
- [US-H3.2](US-H3.2-trash.md) (M) — delete a workspace or collection to a trash, restore it, purge after the retention period

### FR-H3.2 Users and tokens
- [US-H3.3](US-H3.3-user-admin.md) (M) — user detail for admins: workspaces and roles, email, admin toggle, offboarding
- [US-H3.4](US-H3.4-api-token-screen.md) (S) — a screen to create, list and revoke one's own API tokens

### FR-H3.3 Env and secrets
- [US-H3.5](US-H3.5-env-screen.md) (M) — one env screen per workspace: env notebooks, profiles, which variables are set, delete a secret
- [US-H3.6](US-H3.6-workspace-shared-env.md) (S) — workspace-shared variables and secrets that every run in the workspace layers under the notebook env
- [US-H3.7](US-H3.7-secret-key-rotation.md) (S) — rotate `HUB_SECRET_KEY` at start-up, re-sealing every secret
- [US-H3.8](US-H3.8-secret-reveal-history.md) (C) — reveal history of a workspace's secrets for its owners

## Non-functional requirements

- **Permissions:** every new endpoint has a row in the ACCESS table (`apps/server/src/auth/roles.ts`) covered by `apps/server/test/roles.test.ts`; a non-member still gets 404, including for trashed workspaces.
- **Safety:** destructive actions (delete, offboard, transfer) ask to type the name or email to confirm in the UI; the API never returns a secret value outside API-SECRET-REVEAL.
- **Consistency:** rename, delete, restore and rotation are atomic — after a crash the hub has either the old state or the new one on disk and in the database, never a mix.
- **Search:** a renamed workspace or collection is found under its new name within 2 s; trashed content is never in search results (H2 NFR).
- **Compatibility:** notebooks stay plain Melaio files; a workspace-shared env lives in the database, so exporting a notebook stays unchanged.
- **Correlation IDs:** every new screen and endpoint follows AGENTS.md.

## Out of scope

- User groups or teams as entities: a team stays a workspace's member list (H1).
- OIDC/SSO, SCIM and invitations by email.
- A general audit log UI: only the secret reveal history of US-H3.8.
- Hard-deleting a user: offboarding disables and revokes, the record stays.
- Redirects from the old name after a rename.
- Several active secret keys or an external KMS.

## Decisions

- 2026-12-14 · Which management gaps go into H3? → All four groups: advanced users, workspace/collection management, an env & secret screen, and workspace-shared env with key rotation and reveal history.
- 2026-12-14 · Deleting a workspace or collection? → Soft delete to a trash, restorable for a retention period, then files and secrets are purged.
- 2026-12-14 · Deleting a user? → Disable and revoke only (sessions, tokens, memberships); a user who is the only owner of a workspace can't be offboarded until it is transferred.
- 2026-12-14 · How long does the trash keep things? → Assumed: 30 days, set by `HUB_TRASH_DAYS`; purge runs at start-up and once a day.
- 2026-12-14 · Who restores a trashed workspace? → Assumed: its owners (they still see it in the trash) and org admins.
- 2026-12-14 · Where does the workspace-shared env live? → Assumed: in the database (plain and encrypted values), not as a notebook; at run time it layers under the chosen env and profile, which win on the same name.
- 2026-12-14 · How is the key rotated? → Assumed: start with the new `HUB_SECRET_KEY` and the old one in `HUB_SECRET_KEY_PREVIOUS`; the hub re-seals every secret in one transaction, then the old variable can be dropped.
- 2026-12-14 · How long is reveal history kept? → Assumed: 90 days; it holds user, time, env, profile and variable, never the value.
- 2026-12-14 · Does H3 add groups or SSO? → Assumed: no, they stay out of scope as in H1.
- 2026-12-14 · Approved
