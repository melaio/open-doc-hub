---
id: US-H12.3
title: One audience for all guides
fr: FR-H12.3
persona: ADMIN
priority: S
status: done
after: []
touches: [apps/server/src/storage/audience.ts, apps/server/src/routes/audience.ts, apps/server/src/routes/guides.ts, apps/server/src/storage/history.ts, apps/web/src/portal/AudienceDialog.tsx, apps/web/src/portal/api.ts, apps/web/src/manage/ContentScreen.tsx, apps/server/test/audience.test.ts, apps/server/test/public.test.ts, apps/web/src/portal/AudienceDialog.test.tsx, apps/web/src/screens/PublishHistory.tsx]
---
# US-H12.3 — One audience for all guides

> [H12](spec.md) · **FR-H12.3 Publishing**

## User story

As a workspace owner, I want to set who reads all the guides at once, so that a docs repository is public in one step and its new folders are too.

## Acceptance criteria

- [x] **AC1** API-AUDIENCE-SET and API-AUDIENCE-GET take the target `{ "guides": "all" }`; a page or folder without a setting of its own or of a parent folder inherits it, else members.
- [x] **AC2** A top folder or page added later, in the hub or by a git pull, has that audience at once.
- [x] **AC3** A folder or page that sets its own audience keeps it, `members` included.
- [x] **AC4** Every read path follows it: portal, group readers, public tree, pages, search, `llms.txt` and sitemap.
- [x] **AC5** SCR-MANAGE-CONTENT opens SCR-AUDIENCE-DIALOG for all guides; before saving Public it says how many pages become public.
- [x] **AC6** API-PUBLISH-HISTORY shows the change, and moving a page asks for the publish role when the move changes its audience.

## Implementation notes

- The setting is one more row of `doc_audiences` (kind `guide`), whose key ends each list of `guideKeys`; a page's path is never empty, so an empty key can't clash. Check every reader that prefixes or splits keys, `movedGuide` and the trash (`~<id>`) included.

## Required tests

Seam: the hub's HTTP API — `pnpm --filter @beepost-hub/server exec vitest run test/audience.test.ts test/public.test.ts`

- `apps/server/test/audience.test.ts` (AC1, AC2, AC3, AC6), `apps/server/test/public.test.ts` (AC4)
- `apps/web/src/portal/AudienceDialog.test.tsx` (AC5)
