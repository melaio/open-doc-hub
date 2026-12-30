---
id: H6
title: Doc comments — threads on pages and selected text
status: approved
after: [H2, H3, H5]
owner: duke
---
# H6 — Doc comments: threads on pages and selected text

Goal: let the people who read a workspace's docs discuss them where they read. A reader opens a comment thread on a whole page — a guide page, an API Reference page (API, tag folder, endpoint) or a notebook — or on a passage of text they select on it; others reply, edit or delete their own comments, @mention someone, and resolve the thread when it is done. Workspace members comment on everything they read; H5 group readers comment on the pages shared with them. Threads follow their page through renames, moves and OpenAPI re-syncs, and a thread whose text changed or whose page went is kept and marked, never lost. Comments obey H5 audiences exactly: no one learns from a comment, a count, a mention or a notification that a page they cannot read exists.

**Done when:** an editor selects a sentence on the "Quickstart" guide and comments "@ana is this still true?"; Ana gets a notification, opens the page at the highlighted sentence, replies and resolves the thread; a partner in group "Partners" comments on a Billing API endpoint and does not see the members-only thread on the same page; after the guide's sentence is rewritten the thread shows as outdated with its original quote; after an OpenAPI re-sync removes an endpoint its threads show as orphaned in the workspace's comment list; and a signed-out visitor of a public page sees no comment, count or comment endpoint.

## Functional requirements

### FR-H6.1 Threads
- [US-H6.1](US-H6.1-page-threads.md) (M) — threads, replies, edit and delete on a guide page, an API Reference page or a notebook
- [US-H6.2](US-H6.2-inline-anchors.md) (M) — threads anchored to selected text, re-anchored after edits, outdated when the text is gone
- [US-H6.3](US-H6.3-resolve-and-lifecycle.md) (M) — resolve and reopen; threads follow renames, moves and re-syncs, orphaned when the page goes

### FR-H6.2 Access
- [US-H6.4](US-H6.4-audiences-and-visibility.md) (M) — who reads and writes comments under H5 audiences; members-only threads

### FR-H6.3 People and UI
- [US-H6.5](US-H6.5-mentions-and-notifications.md) (S) — @mention and in-hub notifications
- [US-H6.6](US-H6.6-comment-panel.md) (M) — comment panel, highlights and counts on portal and notebook pages
- [US-H6.7](US-H6.7-workspace-comments.md) (C) — workspace list of open, outdated and orphaned threads

## Non-functional requirements

- **No leaks:** H5's rule extends to comments: a comment, a thread count, a mention suggestion, a notification and the comment list show only for pages the caller may read now; a comment request on a hidden page answers the same 404 as on a missing one; a notification whose page became hidden is not shown.
- **Not content:** comments are not part of the page: they are not in Copy page as Markdown (H2.4), search (H2.5), `llms.txt`, sitemap, exports or the guide and OpenAPI files on disk.
- **Safe text:** a comment is Markdown up to 10 000 characters, rendered without raw HTML; links get `rel="nofollow noopener"`.
- **Abuse:** writing comments is rate-limited per user (default 30/min, `HUB_COMMENT_RATE_LIMIT`), 429 beyond it.
- **Performance:** listing the threads of a page with 200 comments answers in under 100 ms p95; counts for a tree of 500 pages in one query.
- **Storage:** threads, comments, anchors and notifications live in the database, SQLite and Postgres alike (`DDL`/`ADDED_COLUMNS`).
- **Correlation IDs:** every new screen and endpoint follows AGENTS.md and has its row in `ACCESS`.

## Out of scope

- Comments for signed-out visitors of public pages (H5.4): they see none and cannot write.
- Email, Slack or webhook notifications; notification settings beyond mark as read.
- Suggested edits (track changes), reactions, attachments and images in comments.
- Comments on Collections, env, secrets, runs or responses; comments through the CLI or the MCP server (H4).
- Comments in doc search.

## Decisions

- 2026-12-14 · What can a comment attach to? → A whole page (guide page, API Reference page — API, tag folder, endpoint — or notebook) and a passage of selected text on it.
- 2026-12-14 · Who writes comments? → Workspace members of every role, viewers included, and H5 group readers on pages shared with them; signed-out public visitors see no comments.
- 2026-12-14 · Which thread features first? → Replies, edit and delete own comments, resolve and reopen, @mention with in-hub notifications; no email.
- 2026-12-14 · Does commenting break H5's "groups only read"? → Assumed: no; a comment is not an edit of the page, so H5's out-of-scope line on edit rights still holds.
- 2026-12-14 · Do group readers see members' threads? → Assumed: a thread a member opens is members-only unless they mark it shared; a thread a group reader opens is shared; shared threads are seen by everyone who reads the page.
- 2026-12-14 · How is selected text anchored? → Assumed: by quote with prefix and suffix plus an offset hint over the page's plain text (`plainOf`), like the W3C TextQuoteSelector; on a notebook, over one doc cell.
- 2026-12-14 · What happens when the text or page changes? → Assumed: the anchor is found again by quote; if not found the thread is outdated and shows its quote; if the page is deleted the thread is orphaned and kept; threads follow renames and moves, and endpoints by operationId else method and path (as US-H5.2/AC4).
- 2026-12-14 · Who can delete others' comments? → Assumed: workspace owners and org admins; authors edit and delete their own, and a deleted comment with replies shows as "deleted".
- 2026-12-14 · Who can be mentioned? → Assumed: only users who can read the page and the thread now; suggestions list only them.
- 2026-12-14 · Are comments searchable? → Assumed: no, not in doc search; US-H6.7 filters the workspace's threads.
- 2026-12-15 · Approved by MACALLAN-BE-Duke · spec_hash d39779fe3f86
