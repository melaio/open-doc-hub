---
id: US-H5.3
title: Group readers see only what is shared with them
fr: FR-H5.2
persona: USER
priority: M
status: done
after: [US-H5.2]
touches: [apps/server/src/auth/roles.ts, apps/server/src/auth/hook.ts, apps/server/src/app.ts, apps/server/src/storage/audience.ts, apps/server/src/storage/apiref.ts, apps/server/src/routes/guides.ts, apps/server/src/routes/apiref.ts, apps/server/src/routes/markdown.ts, apps/server/src/routes/search.ts, apps/server/src/routes/workspaces.ts, apps/server/src/search, packages/openapi/src/restrict.ts, apps/web/src/api.ts, apps/web/src/util.ts, apps/web/src/Layout.tsx, apps/web/src/portal, apps/web/src/screens/AccountTokens.tsx, apps/server/test/group-readers.test.ts, apps/server/test/roles.test.ts]
---
# US-H5.3 — Group readers see only what is shared with them

> [H5](spec.md) · **FR-H5.2 Audiences** — every read path honours the effective audience.

## User story

As a partner in the Partners group, I want to read the docs a workspace shares with my group, with search and Markdown, so that I can integrate without being a member and without seeing anything else.

## Acceptance criteria

- [x] **AC1** For a user in no workspace but in Partners, with Billing API set to Partners: API-APIREF-LIST lists only that API, API-APIREF-GET answers its pages, and API-APIREF-SPEC returns the document reduced to its visible operations; other APIs and guides answer 404.
- [x] **AC2** API-GUIDE-TREE returns only visible pages and the folders on their path, with counts of visible pages only; API-WORKSPACE-LIST shows the workspace to the reader as `reader`.
- [x] **AC3** API-SEARCH-QUERY, API-PAGE-MARKDOWN and API-LLMS-TXT return only visible pages, the "did you mean" word comes only from visible pages, and a hidden page answers the same 404 as a missing one.
- [x] **AC4** A group reader gets 403 from API-RUN-START, API-SECRET-*, API-ENV-LIST, API-NOTEBOOK-*, API-COLLECTION-LIST and API-MEMBER-LIST, and the portal hides Try it, Run in Beepost and Manage.
- [x] **AC5** Removing the reader from the group or setting the audience back to members hides the pages on the next request and from search within 2 s.
- [x] **AC6** Workspace members see exactly what they saw before H5: the H2 test suites pass unchanged.

## Implementation notes

- Add a `reader` access level below `viewer` in `ACCESS` for the read routes of AC1–AC3; the route then filters by the effective audience.
- Search documents carry their effective audience so the filter runs inside the FTS / tsvector query, not after it.
  → Built differently: the documents carry nothing. A reader's query gets the pages and endpoints they read, computed per request (`AudienceStore.sharedDocs`), as a condition inside the FTS / tsvector query, so the filter still runs in SQL and an audience or group change shows on the next query with no reindex. The cost is a longer parameter list for a reader with much shared.
- Readers sign in with a session; an API token stays members-only (`auth/hook.ts`).

## Required tests

- `apps/server/test/group-readers.test.ts` (AC1–AC5, search included: it reuses this file's setup)
- `apps/web/src/portal/GroupReader.test.tsx` (AC4)
- the existing H2 suites (AC6)
