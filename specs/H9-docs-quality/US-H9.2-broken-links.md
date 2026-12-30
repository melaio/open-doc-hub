---
id: US-H9.2
title: Broken-link report
fr: FR-H9.2
persona: USER
priority: M
status: done
after: []
touches: [apps/server/src/storage/linkcheck.ts, apps/server/src/storage/guides.ts, apps/server/src/routes/linkreport.ts, apps/server/src/app.ts, apps/server/src/auth/roles.ts, apps/server/test/linkreport.test.ts, apps/server/test/roles.test.ts, apps/web/src/api.ts, apps/web/src/manage/ManageOverview.tsx, apps/web/src/styles.css, apps/web/src/manage/ManageOverview.test.tsx, apps/web/src/manage/ManageShell.test.tsx, apps/cli/src/links.ts, apps/cli/src/main.ts, apps/cli/src/args.ts, apps/cli/test/links.test.ts]
---
# US-H9.2 — Broken-link report

> [H9](spec.md) · **FR-H9.2 Link checks**

## User story

As a docs writer, I want the hub to tell me which links in the guides lead nowhere, on the workspace's overview and in CI, so that readers never land on a missing page, image or endpoint.

## Acceptance criteria

- [x] **AC1** The links of a page are its inline links and images, reference definitions and `api:` links; links inside code, anchors on the page itself (`#…`) and external URLs are not checked.
- [x] **AC2** API-LINK-REPORT (`GET /api/workspaces/:ws/link-report`, viewers and API tokens) answers each guide page with the links that lead to no page, folder or file by ODF's `resolveLink`, nor to an endpoint of the workspace's APIs, and the number of pages checked; the guides folder is read once.
- [x] **AC3** SCR-MANAGE-OVERVIEW shows a Broken links card: none in N pages, or the count and up to 10 pages, each with its broken links and linking its guide.
- [x] **AC4** `beepost links --hub <url> --workspace <name>` (BEEPOST_TOKEN) prints each broken link as `<page>: <link>` and a summary, and exits 0 with none, 1 with some, 2 on a usage, auth or network error, never printing the token.

## Implementation notes

- An anchor to a heading that is not on the target page is not reported: only a missing target is.

## Required tests

- `apps/server/test/linkreport.test.ts` (AC1, AC2), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/manage/ManageOverview.test.tsx` (AC3)
- `apps/cli/test/links.test.ts` (AC4)
