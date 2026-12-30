---
id: US-H5.1
title: Org-wide user groups
fr: FR-H5.1
persona: ADMIN
priority: M
status: done
touches: [apps/server/src/db/schema.ts, apps/server/src/auth/groups.ts, apps/server/src/auth/service.ts, apps/server/src/routes/groups.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/web/src/api.ts, apps/web/src/screens/AdminGroups.tsx, apps/server/test/groups.test.ts, apps/server/test/roles.test.ts]
---
# US-H5.1 — Org-wide user groups

> [H5](spec.md) · **FR-H5.1 Groups** — admins keep the groups that audiences name.

## User story

As an org admin, I want to keep named groups of hub users (Partners, Support…), including people who belong to no workspace, so that owners can share docs with a group instead of making each person a workspace member.

## Acceptance criteria

- [x] **AC1** API-GROUP-CREATE by an admin creates a group with a name unique without regard to case and returns 201; a taken name returns 409, a blank or over-60-character name 400, a non-admin 403.
- [x] **AC2** API-GROUP-MEMBER-SET adds an existing user (in a workspace or not) and API-GROUP-MEMBER-REMOVE removes one; an unknown user returns 404; both are admin-only.
- [x] **AC3** API-GROUP-UPDATE renames a group; API-GROUP-DELETE deletes it and every audience entry naming it, and a page whose audience named only that group falls back to members, never to public.
  - The audience cleanup is tested in `apps/server/test/audience.test.ts` (built with US-H5.2).
- [x] **AC4** API-USER-OFFBOARD also removes the user's group memberships, and a disabled user's group access ends on their next request.
- [x] **AC5** API-GROUP-LIST returns ids and names to any signed-in user (for the audience picker) and member lists only to admins (API-GROUP-GET).
- [x] **AC6** SCR-ADMIN-GROUPS lists groups with their member counts, creates, renames and deletes them (type the name to confirm), and adds or removes members by email.

## Implementation notes

- Tables `user_groups` and `user_group_members` in both the SQLite and Postgres schemas; add them to `DDL`.
- Groups give read access only; they never appear in `members` and never carry a role.

## Required tests

- `apps/server/test/groups.test.ts` (AC1–AC5)
- `apps/server/test/roles.test.ts` (rows for the new endpoints)
- `apps/web` screen test for SCR-ADMIN-GROUPS (AC6)
