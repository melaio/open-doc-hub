# US-H2.4 — Copy page, Markdown view and llms.txt: report

Status: every AC has code and a passing test (run 2026-12-03); story set to `review`.

## Evidence

- **AC1** `apps/web/src/portal/CopyPage.test.tsx`, block "US-H2.4/AC1" (6 tests):
  - The left part calls `clipboard.writeText` with the page's Markdown and shows "✓ Copied". With fake timers, it still shows at 1999 ms and is gone at 2000 ms.
  - `⌘⇧C` and Ctrl+Shift+C copy; `⌘C` alone does not.
  - The ▾ part opens the menu in the order drawn in SCR-GUIDE-DETAIL: Copy page ⌘⇧C, View as Markdown, Open in ChatGPT / Claude / Perplexity, Open in Melaio. It has the same subtitles, two separators, and an SVG vendor icon on each assistant. Escape closes it.
  - The menu's own Copy page entry also copies.
  - On SCR-GUIDE-DETAIL the button copies the guide's file; on SCR-APIREF-OVERVIEW it copies the API page's `markdown`.
- **AC2** Server, `apps/server/test/markdown.test.ts` › "US-H2.4/AC2" (4 tests):
  - Guide: for a member's session and a member's API token, `/w/w/guides/getting-started/install.md` returns 200, `text/markdown; charset=utf-8`, `X-Api-Id: API-PAGE-MARKDOWN`, and the guide's file byte for byte.
  - API Reference: `/w/w/c/store/api.md` and `/w/w/c/store/api/GET/v1/carts/%7BcartId%7D.md` return the same `markdown` as API-APIREF-GET.
  - A non-member's session or token gets 404 with none of the page; no session gets 401. An unknown page gets 404; `..%2F` gets 400. The page URL without `.md` stays API-WEB-STATIC.
  - `roles.test.ts`: API-PAGE-MARKDOWN needs viewer, the same as the page.
  - Web, `CopyPage.test.tsx` › AC2: View as Markdown is `<a href="<page url>.md" target="_blank">`.
- **AC3** `CopyPage.test.tsx` › "US-H2.4/AC3", one test per assistant:
  - `writeText(markdown)` is called before `window.open` (checked with `invocationCallOrder`).
  - The page opens in `_blank` at `https://chatgpt.com/`, `https://claude.ai/new` or `https://www.perplexity.ai/search`.
  - Its `q` gives the title, gives the page URL, says it is in the clipboard, and is more than the URL alone.
- **AC4** Open in Melaio:
  - Hub, `markdown.test.ts` › "US-H2.4/AC4" (4 tests): API-MELAIO-OPEN returns `melaio://beepost/hub?src=https://hub.test/api/melaio-open/<43-char ticket>`.
    - Its source returns the page's request notebooks (endpoint 1, guide `api:` link 1, overview 2), with `cache-control: no-store`.
    - A second read gets 404. A non-member gets 404, a page without requests 404, no page 400. The ticket expires after 5 minutes.
  - Web, `CopyPage.test.tsx` › AC4 (2 tests): it posts `{ page: "c/store/api/GET/v1/carts/{cartId}" }` and follows the link. The hub's 404 shows as an alert.
  - Melaio, `melaio-one/app_beepost_hub_test.go`:
    - `TestQueueURLBeepostHub`: only a hub's `/api/melaio-open/<ticket>` over http(s) is queued. A wrong path, `file:`, user info, a query, a short ticket or `../` are refused.
    - `TestFetchHubOpen`: the first read works, the second says expired, a redirect is not followed, an empty answer is refused, and a wrong path is refused before any request.
  - The import into Beepost (`hubopen.ts`) passes the melaio-one frontend's `tsc`. It was not clicked through in the running desktop app.
- **AC5** `markdown.test.ts` › "US-H2.4/AC5" (3 tests):
  - For a member's session and API token, `/llms.txt` is `text/plain` and starts `# Beepost Hub`. It has `- [Install the SDK](https://hub.test/w/w/guides/getting-started/install.md)`, the API overview, and `- [Create a cart](…/api/POST/v1/carts.md): POST /v1/carts` and `Get a cart`. That is 4 `.md` links, each of which returns 200 with the same credentials.
  - Nothing of w2 is listed. A non-member's session or token lists only w2's guide. No session gets 401.
  - `roles.test.ts`: API-LLMS-TXT returns 401 when anonymous and 200 for a member, an admin and a token.
- **AC6**
  - `CopyPage.test.tsx` › AC6: when API-HUB-CONFIG returns `aiLinks: false`, the menu is Copy page, View as Markdown, Open in Melaio, with no assistants, and the left part still copies.
  - `markdown.test.ts` › AC6: `GET /api/hub/config` returns `{ aiLinks: true }` by default. `configFromEnv({ HUB_AI_LINKS: "off" }).aiLinks` is false. A hub started with `aiLinks: false` returns `{ aiLinks: false }`.

## What changed

- `apps/server/src/routes/markdown.ts`:
  - API-PAGE-MARKDOWN: `<page url>.md`, rewritten by `markdownUrl` to `/api/workspaces/<ws>/markdown/<rest>` so it gets the page's access rule.
  - API-LLMS-TXT, API-HUB-CONFIG, API-MELAIO-OPEN and API-MELAIO-FETCH, plus the in-memory `Tickets`.
- `apps/web/src/portal/CopyPage.tsx`: the split button and its menu, in the head of SCR-GUIDE-DETAIL, SCR-APIREF-OVERVIEW and SCR-APIREF-ENDPOINT.
- `melaio-one`: `app_beepost_hub.go` (the link check and `HubOpenFetch`) and `frontend/src/lib/beequest/hubopen.ts` (confirm, fetch, import into a Beepost folder, open the first request).

## Decisions taken while building

- 2026-12-03 · AC4: Melaio had no link that opens requests from a hub. I asked the user, and the answer was to build the Melaio side too.
  - Design: the hub answers a one-time source (32 random bytes, 5 minutes, read once) behind `melaio://beepost/hub?src=…`, so Melaio needs no hub token.
  - Melaio asks before it contacts the hub. It only reads `http(s)://<host>/api/melaio-open/<ticket>` and follows no redirect.
  - Which requests a page opens: an endpoint opens its request notebook, the API overview opens its collection's request notebooks, and a guide opens the requests its `api:` links name.
- The Markdown views are the page URLs plus `.md`, served by a Fastify `rewriteUrl`. A guide's view is its file as written, frontmatter included (implementation note: "their file's Markdown").
- `llms.txt` links are absolute. They use `HUB_PUBLIC_URL`, else the request's origin.
- `HUB_AI_LINKS` reaches the web UI through the new API-HUB-CONFIG rather than through a field added to API-AUTH-ME. The assistant entries stay hidden until it answers.
- The assistant opens in the same click as the copy, so pop-up blockers allow it; the copy starts first.
- Vendor icons: path data from the Lexical website's `CopyPageButton` (MIT).

## Outside touches

- `apps/server/test/markdown.test.ts`: the story's required server test (AC2, AC5), plus the hub side of AC4 and AC6.
- `apps/server/src/auth/roles.ts`: access rules for the 5 new endpoints (AC2, AC4, AC5, AC6).
- `apps/server/src/app.ts`: registers the routes and the `rewriteUrl` for `.md` (AC2). It also shares the guide and API Reference stores with the new routes.
- `apps/server/src/config.ts`, `apps/server/src/main.ts`: `HUB_AI_LINKS` (AC6).
- `apps/server/test/roles.test.ts`: the 5 new IDs in the permission matrix, which must cover ACCESS.
- `README.md`, `.env.example`: document `HUB_AI_LINKS` (AC6) and the new uses of `HUB_PUBLIC_URL` (AC4, AC5).
- `apps/web/src/portal/CopyPage.test.tsx`: the story's required Vitest test (AC1, AC3, AC6), plus AC2 and AC4.
- `apps/web/src/portal/api.ts`: clients for API-HUB-CONFIG and API-MELAIO-OPEN (AC4, AC6).
- `apps/web/src/portal/GuideDetail.tsx`, `apps/web/src/portal/apiref/ApiRefPage.tsx`: the button in the page head (AC1).
- `apps/web/src/portal/portal.css`: the button and menu styles from the design (AC1).
- `apps/web/vite.config.ts`: under `vite dev`, `/llms.txt` and `/w/….md` go to the hub (AC2, AC5).
- `melaio-one/app_beepost_hub.go`, `melaio-one/app_beepost_hub_test.go`: the link and the one-time fetch (AC4).
- `melaio-one/app_service.go`: `OpenRequest.HubOpen` and the `beepost` case of `queueURL` (AC4).
- `melaio-one/frontend/src/lib/beequest/hubopen.ts`, `frontend/src/App.tsx`, `frontend/src/lib/types.ts`, `frontend/src/lib/ipc.ts`, `frontend/src/mock/api.ts`: confirm and import into Beepost, plus the binding and the preview stub (AC4).

## Test commands

| Command | Result |
|---|---|
| `pnpm --dir apps/server exec vitest run test/markdown.test.ts test/roles.test.ts test/guides.test.ts test/apiref.test.ts` | 275 passed, 0 failed (12 in markdown.test.ts) |
| `pnpm --dir apps/web exec vitest run src/portal/CopyPage.test.tsx src/portal/GuideDetail.test.tsx` | 25 passed, 0 failed (14 in CopyPage.test.tsx). The first run had 1 failure in the test itself (`/^Copy page/` vs the item's ⧉ icon), now fixed. |
| `go test -run 'TestQueueURLBeepostHub\|TestFetchHubOpen\|TestQueueURLSpecs' .` in melaio-one | 3 passed |
| `pnpm --filter @beepost-hub/server typecheck`, `pnpm --filter @beepost-hub/web typecheck` | clean |
| `go vet .` and `npx tsc --noEmit -p .` (melaio-one/frontend) | clean |

## Left out, follow-ups

- Open in Melaio has not been clicked through in the running desktop app; the Melaio frontend has no unit-test runner. Worth one manual check: hub page → Open in Melaio → confirm → requests in Beepost.
- Tickets live in the hub's memory: a hub run as several instances behind a load balancer would need them in the database.
- Opening the same page twice in Melaio makes a second folder; there is no update in place.
- `llms.txt` lists Guides and API Reference pages. Collections (notebooks) have no Markdown view in this story.
