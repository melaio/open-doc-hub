---
id: H9
title: Docs quality — page feedback, insights and link checks
status: approved
after: [H2, H7]
owner: duke
---
# H9 — Docs quality: page feedback, insights and link checks

Goal: tell the people who write a workspace's docs which pages work and which don't, as Mintlify's and GitBook's insights do, before the hub's first release. Readers rate a page at its end and say what is missing; editors see every rated page, the worst first, act on the comments and see the totals on the workspace's overview (US-H7.8). Later stories add page views and searches that found nothing, and a report of broken links.

**Done when:** a member reads `start/install`, clicks 👎 and writes "the token step is missing"; an editor opens Manage › Feedback, sees `start/install` first with one 👎 and that comment, follows the link to the page, fixes it and marks the comment done; the overview's Open feedback goes from 1 to 0.

## Functional requirements

### FR-H9.1 Page feedback
- [US-H9.1](US-H9.1-page-feedback.md) (M) — rate a guide or API Reference page and comment; SCR-MANAGE-FEEDBACK; counts on the overview

### FR-H9.2 Link checks
- [US-H9.2](US-H9.2-broken-links.md) (M) — broken-link report over the guides: API-LINK-REPORT, the overview's card and `beepost links` for CI

### FR-H9.3 Insights
- [US-H9.3](US-H9.3-insights.md) (M) — page views and searches with no result: API-INSIGHT-VIEW, API-INSIGHT-REPORT and the overview's card for editors

## Non-functional requirements

- **Correlation IDs:** every new screen and endpoint follows AGENTS.md and has its row in `ACCESS` and in `roles.test.ts`.
- **Both databases:** the feedback table is created by `DDL` and read with raw SQL that runs on SQLite and Postgres.
- **Bounded:** one vote per member and page (a new one replaces it); a comment is at most 2 000 characters.

## Out of scope

- Feedback from group readers and from signed-out visitors of the public site (needs a rate limit and spam guard).
- Moving a page's feedback when the page is renamed or moved.
- Exporting feedback to CSV, or sending it to Slack or an issue tracker.
- Page views of signed-out visitors on the public site (needs bot filtering); their searches with no result are counted.

## Decisions

- 2026-12-20 · Build the competitors' missing features before release without asking? → Yes, as the owner asked: page feedback first, then insights, broken-link checks and branding.
- 2026-12-20 · Who rates a page? → Assumed: members (viewer and up); editors and owners read the feedback and mark comments done.
- 2026-12-20 · What do insights count? → Assumed: page views of members and group readers in the portal, and searches with no result in the portal and on the public site; counts per page or query and day only, no reader stored.
