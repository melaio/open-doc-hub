# US-H12.5 — A site on its own domain: report

## What changed

- **Storage:** a new table, `site_domains`, on SQLite and Postgres (`apps/server/src/db/schema.ts`). `SlugStore` reads, sets and looks up a site's domain.
- **API-SITE-DOMAIN-SET:** `PUT /api/workspaces/:ws/site/domain` with `{ "domain": "docs.example.com" | null }`, for org admins. API-SITE-SLUG-GET answers the domain too.
- **Routing by host:** `siteDomains` in `apps/server/src/routes/public.ts` is the first hook of every request. On a site's domain it routes the request again under `/<site>`, so nothing of the hub itself can be named there. The exceptions are the site's own `/api/public/<site>`, `/robots.txt`, `/favicon.svg` and `/assets/`. Only GET and HEAD are answered.
- **URLs:** links, canonical, `hreflang`, sitemap and `llms.txt` URLs use the domain. The hub's own URLs of the site answer 301 to it.
- **Web UI:** SCR-WORKSPACE-SETTINGS has a Domain field for org admins. On a site's domain `index.html` names the site in `<meta name="hub-site">`, and the web UI then shows SCR-PUBLIC-DOCS only.
- **README:** the section "A public site on its own domain". The status line no longer says that languages and domains are planned.

## Choices to review

- **The host** is `req.host`, so `HUB_TRUST_PROXY` decides whether `X-Forwarded-Host` counts, as the story's notes ask. It is known only after Fastify has picked a route, which is why the request is routed a second time.
- **At once (AC5):** the domain and the site's audience are read from the database on each request. The 301 from the hub to the domain has `Cache-Control: no-store`, so no browser keeps sending readers to a removed domain.
- **Caching of public pages is unchanged:** 60 s, as before. A browser or a proxy may show its copy of a page for up to a minute after the domain is removed.
- **A private site's domain** answers 404 to everything but the web UI's own files, never the hub's app, and doesn't tell the site's name. The same goes for a workspace in the trash, which keeps its domain.
- **A domain has two labels or more**, so `localhost`, single names and IP addresses answer 400.
- **The scheme** of a domain's URLs is `https` when `HUB_PUBLIC_URL` or the request is `https`.

## Known limits

- A top-level guide folder named `assets` can't be opened on the domain: the web UI's files are there.
- SCR-AUDIENCE-DIALOG still shows a page's URL on the hub, which redirects to the domain. Its route, `apps/server/src/routes/audience.ts`, is outside this story.
- A change of domain is not in the publish history (US-H5.6).

## Red

Melaio's red check stopped on four files of US-H12.4 that were uncommitted then. By the story's Decision of 2026-12-30 they were committed with US-H12.1 to US-H12.3 (`cf3433f`), and this story's code was taken out. The implementing agent then ran this red itself in this worktree, with every non-test source file equal to that commit. No red run by Melaio is recorded here.

- Command: `pnpm --filter @beepost-hub/server exec vitest run test/domains.test.ts test/roles.test.ts`
- Exit code: 1

```text
AssertionError: {"message":"Route PUT:/api/workspaces/acme/site/domain not found","error":"Not Found","statusCode":404}: expected 404 to be 200 // Object.is equality
AssertionError: expected [ 'API-APIREF-GET', …(136) ] to deeply equal [ 'API-APIREF-GET', …(135) ]
AssertionError: anonymous: {"message":"Route PUT:/api/workspaces/w/site/domain not found","error":"Not Found","statusCode":404}: expected 404 to be 401 // Object.is equality
 Test Files  2 failed (2)
      Tests  9 failed | 827 passed (836)
```

The 9 are all 7 tests of `domains.test.ts`, the row of API-SITE-DOMAIN-SET in `roles.test.ts`, and its check that the tables cover `ACCESS`. All of them fail on the missing route or its `ACCESS` row, so the later assertions of those tests were not reached.

## Quick gate

Run in this worktree on 2026-12-30, with this story's code put back on top of commit `cf3433f`:

- `pnpm --filter @beepost-hub/server typecheck`: passed
- `pnpm --filter @beepost-hub/server build`: passed
- `pnpm --filter @beepost-hub/web typecheck`: passed
- `pnpm --filter @beepost-hub/web build`: passed
- Lint: neither package has a lint script

Tests, in the same worktree:

- `test/domains.test.ts` and `test/roles.test.ts`: 836 passed
- `src/screens/WorkspaceSettings.test.tsx` and `src/public/PublicDocs.test.tsx`: 23 passed
- `test/public.test.ts`, `test/slugs.test.ts` and `test/web-ui-api.test.ts`, which use the code this story changes: 40 passed. In an earlier run at a load average of about 47, one test of `public.test.ts` (`HUB_TRUST_PROXY: each visitor behind the proxy…`) had failed with `Hook timed out in 20000ms` while closing its hub.

Every test ran on SQLite. The new table was not tried on Postgres.

## Evidence

- **AC1** `domains.test.ts` › both "AC1" tests: set, change and remove, 403 for a workspace owner, 400 for bad names, 409 for the hub's own host and another workspace's domain. `roles.test.ts` › API-SITE-DOMAIN-SET: anonymous 401, member 403, org admin 200, API token 403. `WorkspaceSettings.test.tsx` › "US-H12.5/AC1": the field, for org admins only.
- **AC2** `domains.test.ts` › both "AC2" tests: `/`, guide and API pages, `.md`, `llms.txt`, `sitemap.xml` and `robots.txt` without the slug, and `X-Forwarded-Host` from a trusted proxy only. `PublicDocs.test.tsx` › "AC2": the web UI's links there.
- **AC3** `domains.test.ts` › "AC3": the app's paths, sign-in, `/mcp`, `/healthz`, member APIs and another site's public API are 404, signed out and with the org admin's cookie. `PublicDocs.test.tsx` › "AC3, AC5": `/login` shows no sign-in form.
- **AC4** `domains.test.ts` › "AC4": the 301s, in one hop and with `no-store`; a private page stays a 404; canonical, `hreflang`, sitemap and `llms.txt` URLs.
- **AC5** `domains.test.ts` › "AC5": everything on the domain is 404 right after the site is made private; after a removal its pages are 404 there and the `/<site>/…` URLs answer 200 again.
- **AC6** README.md, "A public site on its own domain", shows Caddy in front of a hub with one such domain, with `HUB_TRUST_PROXY=uniquelocal`. The implementing agent compared it with the code on 2026-12-31: see "AC6: the README section against the code". The user waived the person's reading that day (the story's Decisions), and no person's reading is recorded.

### AC6: the README section against the code

Server paths are under `apps/server/src/`.

| The section says | Confirmed by |
| --- | --- |
| The site has its own domain, short addresses, no app and no sign-in page | `routes/public.ts:72-77` puts every path under the site, but for its public API, `/robots.txt` and the web UI's files; `routes/public.ts:92` answers 404 to anything but GET and HEAD |
| DNS points at the proxy | README.md, "Behind a reverse proxy (TLS)": TLS is the proxy's job, and port 8080 is not published to the internet |
| Caddy serves both names and forwards to `hub:8080` | `config.ts:110,116`, `Dockerfile:52,69`: the hub listens on 8080 on every address; `hub` is the service's name in the README's Compose example |
| Caddy passes the name on | Caddy's documentation of `reverse_proxy`: `Host` goes through unchanged, `X-Forwarded-Proto` and `X-Forwarded-Host` are set, and a visitor's own values of them are ignored by default |
| The hub finds the site by the request's host | `routes/public.ts:88-90` looks up `req.host`, without its port and in lower case (`storage/slugs.ts:72`) |
| `X-Forwarded-Host` counts only from a proxy `HUB_TRUST_PROXY` names; otherwise `Host` must be passed on unchanged | `app.ts:158` gives the setting to Fastify, whose `lib/request.js` reads the header only when the sender's address is trusted, and `Host` otherwise; `domains.test.ts:170` tests both |
| `HUB_TRUST_PROXY=uniquelocal` | `config.ts:97-103,131`: off by default; `on`, or addresses, are accepted, and a number stops the start-up. `uniquelocal` is 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 and fc00::/7 in `@fastify/proxy-addr`, which fits the section's proxy in the same Docker network. It decides the visitor's address, the protocol and the host. The section doesn't advise `on` |
| `HUB_PUBLIC_URL=https://hub.example.com` | `routes/public.ts:85,89`: that host is always the hub; `storage/slugs.ts:276`: it can't be a site's domain; `storage/slugs.ts:76-77`: its `https` makes the domain's URLs `https` |
| `X-Forwarded-Proto` tells the hub about `https` | Fastify's `req.protocol`, under the same trust rule, used in `routes/public.ts:40` and `routes/slugs.ts:26` |
| `HUB_PUBLIC_DOCS=on` | `storage/audience.ts:368-371`: without it no site is public |
| An org admin saves the Domain in Manage · Settings | `auth/roles.ts:132` and `auth/hook.ts:60`; the field of SCR-WORKSPACE-SETTINGS is for org admins (`apps/web/src/screens/WorkspaceSettings.tsx:171-176`), who are owners of every workspace (`auth/service.ts:279-282`) |
| The old address redirects to the domain | `routes/public.ts:365,377` and `routes/web.ts:66` for pages; `routes/public.ts:495,505,554` for `.md`, `llms.txt` and `sitemap.xml` |
| The domain answers 404 until the workspace has a public page | `routes/public.ts:190-193` with `storage/audience.ts:374-384` |
| Removing the domain brings the old address back | `routes/public.ts:90` and `:194` read the domain on each request; the 301 to it is `no-store` (`routes/public.ts:45`, `routes/web.ts:66`); `domains.test.ts:287` |
| A copy of a page may be shown for up to a minute | `routes/public.ts:36`: `max-age=60` |
| After a removal the name opens the hub itself while the proxy still sends it | `routes/public.ts:91`: a host that is no site's domain is the hub's |

Corrected in the section: it said without condition that the domain opens the site, so it now says that it answers 404 until there is a public page. It also now says that a copy may last a minute after a removal, and that the name must be taken out of the proxy too.

The section doesn't list the names that are refused: a bad host name or an IP address (400, `storage/slugs.ts:275`), the hub's own host and another workspace's domain (409, `storage/slugs.ts:276,279`). SCR-WORKSPACE-SETTINGS shows the error.

Caddy isn't installed on this machine, so the example's syntax was checked by reading only. Only documentation changed, so no test, typecheck or build was run for it.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/domains.test.ts test/roles.test.ts` — US-H12.5/AC1, US-H12.5/AC2, US-H12.5/AC3, US-H12.5/AC4, US-H12.5/AC5
- `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx src/public/PublicDocs.test.tsx` — US-H12.5/AC1
- `grep -n HUB_TRUST_PROXY README.md` — US-H12.5/AC6

The last one shows only that the setting is named. The proof of AC6 is the comparison above, "AC6: the README section against the code".

## Outside touches

Added to the story's `touches`:

- `apps/web/src/api.ts`: the client function of API-SITE-DOMAIN-SET and the `domain` of a site, for SCR-WORKSPACE-SETTINGS.
- `apps/web/src/screens/WorkspaceSettings.test.tsx`: the test of the Domain field (AC1).

Not this story's: `apps/server/src/git/source.ts`, `apps/server/src/routes/sources.ts`, `apps/web/src/manage/SourcesScreen.tsx` and `apps/web/src/specs/links.ts` are US-H12.4's changes, committed in `cf3433f`.

## Verify results

verify: pass · commit cf3433f0 · diff 57d78291 · round 0 · by spec-manager · 2026-12-31 08:54

Run by Melaio, not by a model, on 2026-12-31 08:54: a batch of 1 built story (US-H12.5), in the worktree /Users/duke/Documents/me/beepost-hub-wt/H12-public-site. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/domains.test.ts test/roles.test.ts` pass · exit 0 · 25.1s; [V2](#v2) `pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx src/public/PublicDocs.test.tsx` pass · exit 0 · 3.5s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/domains.test.ts test/roles.test.ts` pass · exit 0 · 25.1s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/domains.test.ts test/roles.test.ts` pass · exit 0 · 25.1s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/domains.test.ts test/roles.test.ts` pass · exit 0 · 25.1s
- **AC5** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/domains.test.ts test/roles.test.ts` pass · exit 0 · 25.1s
- **AC6** ticked by Verify — [V3](#v3) `grep -n HUB_TRUST_PROXY README.md` pass · exit 0 · 23ms

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/domains.test.ts test/roles.test.ts` — pass · exit 0 · 25.1s · proves US-H12.5/AC1, US-H12.5/AC2, US-H12.5/AC3, US-H12.5/AC4, US-H12.5/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/roles.test.ts (829 tests) 14173ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-GUIDE-MOVE as viewer (session) → 403  471ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-COMMENT-UPDATE as editor (session) → 200  584ms
   ✓ US-H1.3/AC5 permission matrix: workspace routes > API-NOTEBOOK-IMPORT as editor (session) → 201  374ms
 ✓ test/domains.test.ts (7 tests) 2626ms
   ✓ US-H12.5 a site on its own domain > AC1: an org admin sets, changes and removes a workspace's domain; a workspace owner can't  406ms
   ✓ US-H12.5 a site on its own domain > AC2: on that host the site, its pages, .md views, llms.txt, sitemap.xml and robots.txt answer without the site slug  440ms
   ✓ US-H12.5 a site on its own domain > AC2: the host is X-Forwarded-Host from a trusted proxy only  477ms
   ✓ US-H12.5 a site on its own domain > AC3: on that host the app, sign-in, /mcp and every API but the site's public ones are 404, with a session cookie too  424ms
   ✓ US-H12.5 a site on its own domain > AC4: the hub's URLs of the site answer 301 to the domain; canonical, hreflang, sitemap and llms.txt URLs use it  340ms

 Test Files  2 passed (2)
      Tests  836 passed (836)
   Start at  08:54:40
   Duration  22.84s (transform 1.15s, setup 0ms, collect 5.36s, tests 16.80s, environment 0ms, prepare 205ms)
```

### V2

`pnpm --filter @beepost-hub/web exec vitest run src/screens/WorkspaceSettings.test.tsx src/public/PublicDocs.test.tsx` — pass · exit 0 · 3.5s · proves US-H12.5/AC1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/web

(node:11467) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
 ✓ src/screens/WorkspaceSettings.test.tsx (11 tests) 620ms
(node:11468) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
 ✓ src/public/PublicDocs.test.tsx (12 tests) 500ms

 Test Files  2 passed (2)
      Tests  23 passed (23)
   Start at  08:55:04
   Duration  2.82s (transform 564ms, setup 612ms, collect 1.35s, tests 1.12s, environment 1.09s, prepare 215ms)
```

### V3

`grep -n HUB_TRUST_PROXY README.md` — pass · exit 0 · 23ms · proves US-H12.5/AC6

```text
318:- `HUB_TRUST_PROXY=uniquelocal`, so the hub reads each visitor's address and `https` from the proxy's headers. Use the proxy's own address or CIDR when it is on another network.
339:   HUB_TRUST_PROXY=uniquelocal
349:The hub finds the site by the request's host. It reads `X-Forwarded-Host` only from a proxy that `HUB_TRUST_PROXY` names. A proxy that doesn't send that header must pass the `Host` header on unchanged (nginx: `proxy_set_header Host $host;`), and `X-Forwarded-Proto` so that the hub knows about `https`.
385:| `HUB_TRUST_PROXY` | off | set it behind a reverse proxy, so the hub reads each visitor's address, `https` and host from the `X-Forwarded-…` headers: the proxies' addresses, comma-separated (`10.0.0.0/8,127.0.0.1`), or `uniquelocal` for a proxy in the same private or Docker network. `on` trusts any sender: only when nobody can reach the hub except through the proxy |
```
