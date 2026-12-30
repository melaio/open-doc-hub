---
id: US-H11.7
title: Connect a GitHub or GitLab account
fr: FR-H11.4
persona: USER
priority: M
status: done
after: [US-H11.5]
touches: [apps/server/src/forge, apps/server/src/routes/forge.ts, apps/server/src/config.ts, apps/server/src/db/schema.ts, apps/server/src/secrets/service.ts, apps/server/src/auth/service.ts, apps/server/src/auth/roles.ts, apps/server/test/forge-accounts.test.ts, apps/server/test/key-rotation.test.ts, apps/server/test/user-admin.test.ts, apps/server/test/roles.test.ts, apps/web/src/screens, apps/web/src/App.tsx, README.md, docker-compose.yml, apps/server/src/app.ts, apps/server/src/main.ts, apps/server/test/testdata/fake-forge.ts, apps/web/src/api.ts, apps/web/src/Layout.tsx]
---
# US-H11.7 — Connect a GitHub or GitLab account

> [H11](spec.md) · **FR-H11.4 Approval**

## User story

As an approver, I want to connect my GitHub or GitLab account to my hub account, so that my approvals carry my own name on the forge.

## Acceptance criteria

- [x] **AC1** SCR-ACCOUNT-FORGES offers only the forges whose OAuth client is configured. With none, it tells org admins which env vars are missing.
- [x] **AC2** After connecting (API-FORGE-CONNECT, API-FORGE-CALLBACK), the member sees the account's name and avatar, and is back on the page they started from.
- [x] **AC3** Connecting works with a GitHub Enterprise and a self-managed GitLab address.
- [x] **AC4** An expired token is refreshed once. When the forge refuses that, or the token was revoked, the account shows as disconnected with the reason, and the member stays signed in to the hub.
- [x] **AC5** Disconnecting (API-FORGE-DISCONNECT) or offboarding the user (US-H3.3) deletes the tokens from the hub.
- [x] **AC6** A callback whose state was not issued to the same hub session is refused, and it never returns to an address outside the hub.
- [x] **AC7** Rotating `HUB_SECRET_KEY` re-seals the members' forge tokens with the others.

## Implementation notes

- `HUB_GITHUB_CLIENT_ID`, `HUB_GITHUB_CLIENT_SECRET`, `HUB_GITLAB_CLIENT_ID` and `HUB_GITLAB_CLIENT_SECRET`. The callback is `<HUB_PUBLIC_URL>/api/forge/<github|gitlab>/callback`.
- Scopes: `repo` on GitHub and `api` on GitLab, the smallest that can commit and approve on a private repository. The screen says so before connecting.
- New table `forge_accounts`, one row per user and forge. These endpoints take a session, never an API token.
- The behaviour to port is in `server/auth/` and `server/auth_test.go` of `melaio-spec-server`.

## Required tests

Seam: the hub's HTTP API against a fake forge, and SCR-ACCOUNT-FORGES — `pnpm --filter @beepost-hub/server test` and `pnpm --filter @beepost-hub/web test`

- `apps/server/test/forge-accounts.test.ts` (AC1–AC6), `apps/server/test/user-admin.test.ts` (AC5), `apps/server/test/key-rotation.test.ts` (AC7), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/screens/AccountForges.test.tsx` (AC1, AC2, AC4)
