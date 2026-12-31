---
id: H12
title: Public site — languages, page text for search engines, own domain
status: approved
after: [H5, H7]
owner: duke
---
# H12 — Public site: languages, page text for search engines, own domain

Goal: make a hub's public site good enough to be a product's only documentation site. The trial with Melaio's own docs (English and Vietnamese, from a git repository) showed what is missing: readers get both languages mixed, search engines get an empty page, a site can't have its own address, publishing is done folder by folder, and a read-only repository still lets people edit.

**Done when:** `docs.example.com` shows a two-language site attached to a read-only git repository and made public in one step; a Vietnamese reader sees only Vietnamese pages in the menu and in search and switches to the English version of the same page; and `curl` of any page returns its text.

## Functional requirements

### FR-H12.1 Languages
- [US-H12.1](US-H12.1-languages.md) (M) — one language at a time, with a switch, `lang` and `hreflang`

### FR-H12.2 Search engines
- [US-H12.2](US-H12.2-page-html.md) (M) — a public page's HTML holds its text

### FR-H12.3 Publishing
- [US-H12.3](US-H12.3-publish-all.md) (S) — one audience for all of a workspace's guides
- [US-H12.4](US-H12.4-read-only-source.md) (S) — a git source that is read only in the hub

### FR-H12.4 Address
- [US-H12.5](US-H12.5-own-domain.md) (C) — a site on its own domain

## Non-functional requirements

- **No leaks:** H5's rule holds everywhere: a private page never shows in a language switch, an `hreflang` link, the HTML or another domain; it answers the 404 of a missing one.
- **Safe HTML:** the server's HTML follows the web UI's rules: raw HTML is dropped, and `javascript:` and other unsafe links are removed.
- **Same URLs:** a site without languages or its own domain keeps every URL it has today.
- **Performance:** the HTML of a public page of 100 KB of Markdown answers in under 100 ms p95.
- **Storage:** new columns and tables work on SQLite and Postgres (`DDL`/`ADDED_COLUMNS`).

## Out of scope

- Translating pages, and warning that a translation is out of date.
- Translating the site's own buttons and labels.
- TLS certificates: the reverse proxy in front of the hub holds them.
- Languages in the signed-in portal.
- Versions of the docs (`v1`, `v2`).

## Decisions

- 2026-12-30 · How does the hub know a page's language? → Assumed: from the top folder, when its name is a language tag (`en`, `vi`, `pt-br`) and the site has at least two such public folders; no setting.
- 2026-12-30 · Which pages are translations of each other? → Assumed: those with the same path below their language folder (`en/vault/setup` and `vi/vault/setup`).
- 2026-12-30 · Who sets a site's domain? → Assumed: org admins, since it also needs DNS and the proxy.
- 2026-12-30 · Does the audience of all guides cover API references too? → Assumed: no, each API keeps its own audience.
- 2026-12-30 · Approved by MACALLAN-BE-Duke
