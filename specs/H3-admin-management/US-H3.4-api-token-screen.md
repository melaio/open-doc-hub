---
id: US-H3.4
title: API token screen
fr: FR-H3.2
persona: USER
priority: S
status: done
after: []
touches: [apps/web/src/api.ts, apps/web/src/screens/AccountTokens.tsx, apps/web/src/App.tsx]
---
# US-H3.4 — API token screen

> [H3](spec.md) · **FR-H3.2 Users and tokens** — the token endpoints of US-H1.3 get a UI.

## User story

As a hub user, I want to create, see and revoke my API tokens in the web UI, so that I can set up the CLI and CI without calling the API by hand.

## Acceptance criteria

- [x] **AC1** SCR-ACCOUNT-TOKENS lists the caller's tokens from API-TOKEN-LIST with name, creation date and last use, never the secret.
- [x] **AC2** Creating a token through API-TOKEN-CREATE shows its value once with a Copy button and a warning that it will not be shown again; reloading the page no longer shows it.
- [x] **AC3** Revoke calls API-TOKEN-DELETE after a confirm; the token is gone from the list and a request with it gets 401.
- [x] **AC4** The screen is reachable from the user menu by every signed-in user, and the web client functions carry the API-TOKEN-* comments.

## Implementation notes

- No server change expected; add `listTokens`, `createToken`, `deleteToken` to `apps/web/src/api.ts`.

## Required tests

- `apps/web` screen test for SCR-ACCOUNT-TOKENS (AC1–AC4)
