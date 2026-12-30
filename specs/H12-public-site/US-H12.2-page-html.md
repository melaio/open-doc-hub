---
id: US-H12.2
title: A public page's HTML holds its text
fr: FR-H12.2
persona: USER
priority: M
status: todo
after: []
touches: [apps/server/src/routes/public.ts, apps/server/src/routes/web.ts, apps/server/src/routes/pagehtml.ts, apps/server/package.json, apps/web/src/main.tsx, apps/server/test/public.test.ts, apps/web/e2e/public.spec.ts]
---
# US-H12.2 — A public page's HTML holds its text

> [H12](spec.md) · **FR-H12.2 Search engines**

## User story

As a writer, I want a page's address to answer with its text, so that search engines, link previews and AI assistants that run no JavaScript can read it.

## Acceptance criteria

- [ ] **AC1** The HTML of a public guide holds, inside `#root`, its title as `<h1>` and its Markdown rendered, tables included, with the heading ids the web UI gives.
- [ ] **AC2** Its links and images have the public URLs of API-PUBLIC-PAGE's `links`; a link to a private page is plain text.
- [ ] **AC3** The HTML of a public endpoint or API overview holds its title, method and path, and description.
- [ ] **AC4** The HTML holds links to the site's public pages, so that a crawler reaches each of them.
- [ ] **AC5** Raw HTML in the Markdown is dropped and an unsafe link target (`javascript:`) is removed.
- [ ] **AC6** A private or missing page answers 404 with the plain `index.html`, as today.
- [ ] **AC7** In a browser the page works as before: the web UI replaces the text, with no error in the console.
- [ ] **AC8** The page's HTML also has Open Graph title, description and URL.

## Implementation notes

- `withHead` in `routes/web.ts` already puts the title in `index.html`; the body goes into `<div id="root">` the same way.
- Heading ids come from `headingIds` (`packages/format`), as in the web UI's `guideMarkdown`.

## Required tests

Seam: `GET /<site>/<page>` — `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts`

- `apps/server/test/public.test.ts` (AC1–AC6, AC8)
- `apps/web/e2e/public.spec.ts` (AC7)
