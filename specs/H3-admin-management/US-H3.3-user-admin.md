---
id: US-H3.3
title: User detail and offboarding for admins
fr: FR-H3.2
persona: ADMIN
priority: M
status: done
after: [US-H3.1]
touches: [apps/server/src/routes/users.ts, apps/server/src/auth/service.ts, apps/server/src/auth/roles.ts, apps/web/src/api.ts, apps/web/src/screens/AdminUsers.tsx, apps/web/src/screens/AdminUserDetail.tsx]
---
# US-H3.3 — User detail and offboarding for admins

> [H3](spec.md) · **FR-H3.2 Users and tokens** — admins see where a user has access and remove it in one step.

## User story

As an org admin, I want to see a user's workspaces and roles, fix their email and admin right, and offboard them in one step, so that people who leave lose every access without me visiting each workspace.

## Acceptance criteria

- [x] **AC1** API-USER-WORKSPACES returns, for an admin, each workspace the user is a member of with the role, and the number of their API tokens; a non-admin gets 403.
- [x] **AC2** API-USER-UPDATE accepts `email`; a taken or invalid email returns 409 or 400, and a changed email signs the user out.
- [x] **AC3** API-USER-OFFBOARD disables the user, deletes their sessions, API tokens and memberships in one transaction; the user's next request with an old cookie or token gets 401.
- [x] **AC4** API-USER-OFFBOARD on the only owner of a workspace returns 409 listing those workspaces and changes nothing; offboarding the last active admin returns 409 too.
- [x] **AC5** Notebooks the offboarded user saved still show their name as author.
- [x] **AC6** SCR-ADMIN-USER-DETAIL shows the workspaces and roles, Edit email, an Admin toggle, Reset password, Disable/Enable and Offboard (type the email to confirm); SCR-ADMIN-USERS links each row to it.

## Implementation notes

- Disable already signs out and drops tokens (`auth/service.ts` `updateUser`); offboarding adds memberships and the sole-owner check.

## Required tests

- `apps/server/test/user-admin.test.ts` (AC1–AC5)
- `apps/server/test/roles.test.ts` (rows for the new endpoints)
- `apps/web` screen test for SCR-ADMIN-USER-DETAIL (AC6)
