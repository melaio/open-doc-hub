---
id: US-H1.3
title: Local users, roles and API tokens
fr: FR-H1.2
persona: ADMIN
priority: M
status: done
after: [US-H1.2]
touches: [apps/server/src/auth, apps/server/src/routes/users.ts, apps/server/src/routes/members.ts, apps/server/src/db/schema.ts, apps/server/src/app.ts, apps/server/src/config.ts, apps/server/src/main.ts, apps/server/src/routes/workspaces.ts, apps/server/package.json, pnpm-lock.yaml, apps/server/test/hub.ts, apps/server/test/auth.test.ts, apps/server/test/roles.test.ts, apps/server/test/tokens.test.ts]
---
# US-H1.3 — Local users, roles and API tokens

> [H1](spec.md) · **FR-H1.2 Access** — local accounts, an org admin, owner/editor/viewer per workspace, tokens for CI.

## User story

As an org admin, I want to create users and give each team's members a role in their workspace, so that every team sees and changes only its own notebooks, and CI can call the hub with a token.

## Acceptance criteria

- [x] **AC1** On first start with an empty database, `HUB_ADMIN_EMAIL` and `HUB_ADMIN_PASSWORD` create the first org admin; when they are not set, the server logs a one-time setup URL instead.
- [x] **AC2** Login (API-AUTH-LOGIN) with a correct password sets an HttpOnly session cookie; a wrong password returns 401 and, after 10 failures in 15 minutes for one account, 429.
- [x] **AC3** An org admin creates, disables and resets users (API-USER-CREATE, API-USER-UPDATE); a disabled user's sessions and tokens stop working at once.
- [x] **AC4** A workspace owner sets members' roles (API-MEMBER-SET); a workspace has at least one owner, so removing the last owner returns 409.
- [x] **AC5** Permission matrix, checked for every notebook, collection and member route: viewer can read and run; editor can also import, save and delete notebooks and collections; owner can also manage members and the workspace; a non-member gets 404 for that workspace.
- [x] **AC6** A user creates a personal API token (API-TOKEN-CREATE) scoped to one workspace with a role no higher than their own; the token is shown once, stored hashed, and works as `Authorization: Bearer`.
- [x] **AC7** Cookie-authenticated writes without a valid CSRF token return 403; Bearer requests don't need one.

## Implementation notes

- argon2id for passwords and token hashes; session ids random 256-bit, stored server-side.
- Roles are checked in one Fastify `preHandler` driven by a route → minimum-role table, so the matrix in AC5 is one test table.
- Screens: SCR-AUTH-LOGIN, SCR-ADMIN-USERS, SCR-WORKSPACE-MEMBERS (built in US-H1.6).

## Required tests

- `apps/server/test/auth.test.ts` (AC1, AC2, AC3, AC7)
- `apps/server/test/roles.test.ts` (AC4, AC5) — table-driven over every route
- `apps/server/test/tokens.test.ts` (AC6)

## Decisions

- 2026-12-01 · US-H1.3 needs new tables (users, sessions, api_tokens, members) in apps/server/src/db/schema.ts + DDL — a schema change outside the story's touches. Existing tables stay as they are. OK? → Add the 4 tables
- 2026-12-01 · Which argon2id library for password and token hashes? → @node-rs/argon2
- 2026-12-01 · Who creates workspaces, and does the org admin see every workspace? (AC5: a non-member gets 404.) → Any user, admin=owner
- 2026-12-01 · Existing routes (US-H1.2) will now require a session or token, so its tests must sign in. I'd change apps/server/test/hub.ts so startHub() seeds an admin and app.inject sends its Bearer token by default — tests keep their code. OK? → Helper signs in
