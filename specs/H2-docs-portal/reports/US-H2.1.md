# US-H2.1 — Guides and the docs portal shell: report

Status: every AC has code and a passing test (run 2026-12-02); story set to `review`.

## What changed

- `apps/server/src/storage/guides.ts`: GuideStore. Guides are `<w>/guides/<folder…>/<slug>.md` with a frontmatter `title` and optional `order`. A folder's optional `_group.md` sets its group's title and order. Saves use If-Match, or `If-None-Match: *` to create. The last editor is kept in `guides/.editors.json`. The endpoint index is read from request notebooks.
- `apps/server/src/routes/guides.ts`: API-GUIDE-TREE, API-GUIDE-GET, API-GUIDE-SAVE, API-GUIDE-ENDPOINTS.
- `apps/web/src/portal/`:
  - `PortalShell`: the one layout, with the Guides · API Reference · Collections tabs.
  - `SideTree`, `Outline`, `GuideDetail` (SCR-GUIDE-DETAIL).
  - `markdown.ts`: heading ids and `api:` links.
  - `ApiReference`: the endpoint route, for US-H2.3 to fill.
  - `api.ts`, `portal.css`.

## Decisions taken while building

- 2026-12-02 · How does AC7 know an endpoint before US-H2.3 exists? Asked the user. The endpoint index comes from the workspace's request notebooks (method, plus the path from the URL without `{{baseUrl}}` or origin), through API-GUIDE-ENDPOINTS. Links go to `/w/<ws>/api/<METHOD>/<path>`. For now that page lists the endpoint and links to its notebook; US-H2.3 replaces its content.
- The last editor and date live in a hidden `guides/.editors.json` rather than a new table, so the database schema is unchanged.
- `[label](api:POST /v1/carts)` is plain text to CommonMark because of the space, so the remark plugin also finds this form in the text. `<api:…>` and `%20` work too.
- 2026-12-02 · Reserve the collection name `guides`? Asked the user: kept. API-COLLECTION-CREATE answers 409 for `guides`, and the start-up scan skips `<w>/guides/`.

## Outside touches

- `packages/format/src/slug.ts`, `packages/format/src/index.ts`: the slug function shared with the search index (implementation note; AC4).
- `packages/format/test/slug.test.ts`: unit test of that slug (AC4).
- `apps/server/test/guides.test.ts`: the story's required server test (AC1, AC5, AC6, AC7).
- `apps/server/src/storage/paths.ts`: `GUIDES_DIR`, shared by both stores (AC1).
- `apps/server/src/storage/store.ts`: the start-up scan skips `<w>/guides/`, and the collection name `guides` answers 409. Without this, the guides folder would become a collection (AC1). A small change to API-COLLECTION-CREATE's behaviour, confirmed by the user on 2026-12-02.
- `apps/server/src/auth/roles.ts`: access rules of the four new endpoints. Viewers read, editors save (AC5, AC6).
- `apps/server/src/app.ts`: registers the guide routes.
- `apps/server/test/roles.test.ts`: the new routes in the permission matrix. Its test requires ACCESS to be fully covered (AC5, AC6).
- `apps/web/src/Markdown.tsx`: the US-H1.6 sanitising renderer takes optional remark plugins and components (implementation note; AC4, AC7).
- `apps/web/src/App.tsx`: routes `/w/:ws/guides/*` and `/w/:ws/api/*` (AC2, AC7).
- `apps/web/src/WorkspaceNav.tsx`: a 📄 Guides link, so users can reach the guides from the workspace screens (AC2).
- `apps/web/e2e/guides.spec.ts`: the story's required Playwright test (AC2, AC3, AC4).

## Evidence per AC

All of the tests below passed on 2026-12-02.

| AC | Evidence |
| --- | --- |
| AC1 | `apps/server/test/guides.test.ts` › "US-H2.1/AC1 guides on disk become a tree of nested groups": groups nest 3 levels deep (`upgrade/legacy/v1`) and sort by order, then title. `_group.md` names a group. Hidden files, non-`.md` files and empty groups are skipped. `w/guides` is not a collection, and creating a collection named `guides` answers 409. API-GUIDE-GET answers the title, order, body, version and ETag. |
| AC2 | `src/portal/GuideDetail.test.tsx` › AC2 (tabs in order, Guides tab `aria-current=page`, current page highlighted, "Getting started" unfolded and "Upgrade" folded, click unfolds it). `e2e/guides.spec.ts` › "AC2: SCR-GUIDE-DETAIL shows…" passes in Chromium against the built hub. |
| AC3 | `GuideDetail.test.tsx` › AC3: the outline lists h2 and h3 in page order, h3 links carry `l3`. While scrolling, the heading being read gets `aria-current=location` and earlier ones `seen`. Progress reads 40, then 90. The footer comes last: Back to top (`scrollTo({top:0})`), Edit this page, and "Updated 2 d ago · Linh Tran" in a `<time datetime>`. `e2e/guides.spec.ts` › AC3: after scrolling to "Test your installation" it is highlighted and progress grows. The outline stays in view (y < 120 px), which shows it is sticky. Back to top returns to `scrollY` 0. |
| AC4 | `packages/format/test/slug.test.ts` (3 tests: `install`, `install-with-npm`, repeats get `-1`, stable). `GuideDetail.test.tsx` › AC4: the heading ids are `requirements … next-steps`, and `#install-with-npm` calls `scrollIntoView` on that heading. `e2e/guides.spec.ts` › AC4: opening `…/install#install-with-npm` puts `h3#install-with-npm` in the viewport. |
| AC5 | `guides.test.ts` › AC5: 428 without If-Match. Current version → 200, new ETag, file written. Stale version → 409 with the current version, file unchanged. Two concurrent saves → [200, 409]. Create with `If-None-Match: *` → 201, then 409. No title → 422. Viewer → 403, file unchanged. The last editor is recorded. `GuideDetail.test.tsx` › AC5: a viewer has no Edit and no Edit this page. An editor's save sends `If-Match: "v1"`. A 409 keeps the edit, then Overwrite sends `"v2"`. `roles.test.ts`: API-GUIDE-SAVE needs at least editor (session and token). |
| AC6 | `guides.test.ts` › AC6: a member of w gets 404 for w2's tree, guide and endpoints, and the other way round; nothing of the other workspace's content is in the body. `..%2F..%2Fw2%2Fguides%2Fb`, `.editors.json` and absolute paths → 400. `roles.test.ts` matrix: API-GUIDE-TREE, API-GUIDE-GET and API-GUIDE-ENDPOINTS answer 404 to a non-member's session and to a token of another workspace, and 401 with no session. |
| AC7 | `GuideDetail.test.tsx` › AC7: `[Create a cart](api:POST /v1/carts)` is a link to `/w/w/api/POST/v1/carts` and opens that route. The unknown `POST /v1/carts/lock` is a plain `<span>`. An editor sees a `role=note` warning "No endpoint POST /v1/carts/lock in this workspace"; a viewer sees none. `guides.test.ts` › AC7: API-GUIDE-ENDPOINTS reads method and path from the request notebooks (`{{baseUrl}}/v1/carts/` → `POST /v1/carts`, origin and query dropped, no path → left out). |

## Test commands

| Command | Result |
| --- | --- |
| `pnpm --dir packages/format exec vitest run test/slug.test.ts` | 3 passed, 0 failed |
| `pnpm --dir apps/server exec vitest run test/guides.test.ts test/roles.test.ts` | 198 passed, 0 failed (9 in guides.test.ts) |
| `pnpm --dir apps/web exec vitest run` | 20 passed, 0 failed (11 in GuideDetail.test.tsx; the older screens still pass with the changed `Markdown.tsx`) |
| `pnpm --dir apps/web exec playwright test e2e/guides.spec.ts` | 3 passed, 0 failed |
| `node apps/web/scripts/check-prod.mjs` (after the e2e build) | ok: no `data-screen-id` or screen badge in the production bundle |
| `typecheck` in packages/format and apps/server | passed |
| `typecheck` in apps/web | passed after typing the e2e headers as `Record<string, string>` (`e2e/guides.spec.ts:30`) |

## Left out, follow-ups

- The content of the API Reference pages belongs to US-H2.3. For now `/w/<ws>/api/<METHOD>/<path>` shows the endpoint and links to its request notebook.
- The guides are not indexed for search yet (US-H2.5). Anchors already use the shared `headingIds`.
- A guide can be created from the API (`If-None-Match: *`) or as a file dropped into the guides folder; the UI has no "New guide" button, since no AC asks for one.
