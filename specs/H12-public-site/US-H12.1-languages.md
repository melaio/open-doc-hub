---
id: US-H12.1
title: Languages on the public site
fr: FR-H12.1
persona: USER
priority: M
status: done
after: []
touches: [apps/server/src/routes/public.ts, apps/server/src/routes/web.ts, apps/server/src/search/index.ts, apps/server/src/storage/languages.ts, apps/web/src/public, apps/server/test/public.test.ts, apps/web/src/public/PublicDocs.test.tsx, apps/server/package.json, pnpm-lock.yaml, apps/server/test/hub.ts]
---
# US-H12.1 — Languages on the public site

> [H12](spec.md) · **FR-H12.1 Languages**

## User story

As a reader, I want the docs in my language only, and a way to the same page in another one, so that the menu and the search aren't full of pages I can't read.

## Acceptance criteria

- [x] **AC1** With at least two public top folders named by a language tag, API-PUBLIC-TREE lists the languages (tag, name in that language, first page); with fewer it lists none and SCR-PUBLIC-DOCS looks as it does today.
- [x] **AC2** On a page of a language, SCR-PUBLIC-DOCS shows only that language's folder in the menu, without the folder itself; pages outside every language folder and the APIs show in all of them.
- [x] **AC3** API-PUBLIC-SEARCH with `lang` finds pages of that language and pages of none, filtered in SQL, and its counts and suggestion follow; SCR-PUBLIC-DOCS always sends the current one.
- [x] **AC4** A language switch opens the same page in the chosen language, or that language's first page when there is no public translation.
- [x] **AC5** A page's HTML has `<html lang>` of its language and an `hreflang` link for itself and each public translation; API-PUBLIC-SITEMAP lists the same alternates.
- [x] **AC6** `/<site>` opens the first language of the browser's `Accept-Language` that the site has, else the first in tree order.
- [x] **AC7** A private translation appears in no switch, `hreflang` link or sitemap.

## Implementation notes

- The index is keyed by guide path, so a language is a condition on `file` (`vi/%`); no new column.
- `<html lang>` and the alternates join title and canonical in `SiteHead` and `withHead`; the client updates `document.documentElement.lang` on navigation.
- AC6 answers differ by header: that response has `Vary: Accept-Language`.

## Required tests

Seam: the hub's HTTP API — `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts`

- `apps/server/test/public.test.ts` (AC1, AC3, AC5, AC6, AC7), on SQLite and Postgres
- `apps/web/src/public/PublicDocs.test.tsx` (AC2, AC4)

## Decisions

- 2026-12-30 · Melaio wants the Node 24.8.0 pin (apps/server/package.json, pnpm-lock.yaml) undone during US-H12.1's red step. Without the pin, public.test.ts can't load on your default Node 26, because isolated-vm 6.2.0 has no build for it. How should I get past this? → Commit the pin on its own
