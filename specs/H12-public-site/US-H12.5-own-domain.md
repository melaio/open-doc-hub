---
id: US-H12.5
title: A site on its own domain
fr: FR-H12.4
persona: ADMIN
priority: C
status: done
after: [US-H12.1, US-H12.2]
touches: [apps/server/src/db/schema.ts, apps/server/src/storage/slugs.ts, apps/server/src/routes/slugs.ts, apps/server/src/routes/public.ts, apps/server/src/routes/web.ts, apps/server/src/app.ts, apps/server/src/auth/roles.ts, apps/web/src/App.tsx, apps/web/src/public, apps/web/src/screens/WorkspaceSettings.tsx, apps/server/test/domains.test.ts, apps/server/test/roles.test.ts, README.md, apps/web/src/api.ts, apps/web/src/screens/WorkspaceSettings.test.tsx]
---
# US-H12.5 — A site on its own domain

> [H12](spec.md) · **FR-H12.4 Address**

## User story

As an org admin, I want `docs.example.com` to open one site with short addresses, so that readers never see the hub's own name or its sign-in page.

## Acceptance criteria

- [x] **AC1** An org admin sets, changes and removes a workspace's domain on SCR-WORKSPACE-SETTINGS (API-SITE-DOMAIN-SET); a bad host name answers 400, and the hub's own host or a domain another workspace has answers 409.
- [x] **AC2** On that host `/` opens the site and `/<page path>` a page, without the site slug; `/llms.txt`, `/sitemap.xml`, `/robots.txt` and `.md` pages are that site's.
- [x] **AC3** On that host nothing else answers: the app, sign-in, `/mcp` and every API but the site's public ones are 404, with a session cookie too.
- [x] **AC4** `/<site>/<page>` on the hub's own host answers 301 to the domain, and canonical, `hreflang`, sitemap and `llms.txt` URLs use the domain.
- [x] **AC5** Removing the domain, or making the site private, stops it at once; the `/<site>/…` URLs work again after a removal.
- [x] **AC6** The README shows a reverse proxy in front of a hub with one such domain, with `HUB_TRUST_PROXY`.

## Implementation notes

- The host is `req.host`, which reads `X-Forwarded-Host` only from a trusted proxy.
- `rewriteUrl` runs before the host is known to Fastify: read the header there under the same trust rule, or route by host in a hook.
- H5 put custom domains out of scope as a later epic; this story is that epic.

## Required tests

Seam: the hub's HTTP API with a `host` header — `pnpm --filter @beepost-hub/server exec vitest run test/domains.test.ts test/roles.test.ts`

- `apps/server/test/domains.test.ts` (AC1–AC5), `apps/server/test/roles.test.ts` (the new endpoint)
- AC6 is read by a person

## Decisions

- 2026-12-30 · The red step keeps naming US-H12.4's four uncommitted files: how does this story go on? → One local commit of US-H12.1 to US-H12.4 without this story's work, and no push. This story's code is saved outside the repository and taken out for the red run, then put back in the code phase. AC6 stays unticked until a person has read the README section.
- 2026-12-31 · Must a person read the README section "A public site on its own domain" for AC6? → No, the user waived the person's reading; the agent compares the section with the code and records that as the evidence. This replaces that part of the answer of 2026-12-30 20:50.
