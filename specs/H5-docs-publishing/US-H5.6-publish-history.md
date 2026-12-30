---
id: US-H5.6
title: Publish history
fr: FR-H5.2
persona: USER
priority: C
status: done
after: [US-H5.2]
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/history.ts, apps/server/src/storage/audience.ts, apps/server/src/storage/slugs.ts, apps/server/src/storage/store.ts, apps/server/src/routes/audience.ts, apps/server/src/app.ts, apps/server/src/auth/roles.ts, apps/server/test/hub.ts, apps/web/src/api.ts, apps/web/src/screens/PublishHistory.tsx, apps/web/src/screens/WorkspaceSettings.tsx, apps/server/test/publish-history.test.ts, apps/server/test/roles.test.ts, apps/web/src/screens/WorkspaceSettings.test.tsx]
---
# US-H5.6 — Publish history

> [H5](spec.md) · **FR-H5.2 Audiences** — owners see who opened what to whom.

## User story

As a workspace owner, I want to see who changed an audience or a slug and when, so that I can find out how a page became public.

## Acceptance criteria

- [x] **AC1** Every audience change and slug change records the user, the time, the target and the old and new values.
- [x] **AC2** API-PUBLISH-HISTORY returns a workspace's entries newest first, 50 per page, to owners only; an editor gets 403.
- [x] **AC3** SCR-PUBLISH-HISTORY lists the entries in workspace settings; a deleted group shows as "deleted group" and an offboarded user still shows their name.

## Implementation notes

- Modelled on API-SECRET-HISTORY (`secret_reveals`).
- Entries live in `publish_events` (storage/history.ts): kind `audience` (API-AUDIENCE-SET), `slug` (API-PAGE-SLUG-SET) or `site` (API-SITE-SLUG-SET), the target as the request named it, and the old and new values as JSON: an audience with its group ids (null: none of its own), a slug with whether it was the target's own. A change that leaves the value as it was, or that is refused, writes none.
- An audience or site entry is written in the change's transaction; a page, folder or API slug entry right after it.
- Group names are read at display time (a deleted group has none: "deleted group"); users are joined, and offboarding only disables them, so their name stays. Entries go with their workspace when it is purged from the trash, and are kept until then.
- Not recorded: an audience a deleted group drops out of (US-H5.1/AC3), slugs and redirects moved with a guide (API-GUIDE-MOVE) or a collection rename, and the site slug a workspace rename pins.
- SCR-PUBLISH-HISTORY is a section of SCR-WORKSPACE-SETTINGS, for owners; Newer and Older page by 50.

## Required tests

- `apps/server/test/publish-history.test.ts` (AC1–AC2)
- `apps/server/test/roles.test.ts` (rows for the new endpoint)
- `apps/web` test for SCR-PUBLISH-HISTORY (AC3)
