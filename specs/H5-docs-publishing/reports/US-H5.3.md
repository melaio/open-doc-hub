# Report — US-H5.3 Group readers see only what is shared with them

## What changed

- `apps/server/src/auth/roles.ts`: a `reader` access level below `viewer`. API-GUIDE-TREE, API-GUIDE-GET, API-GUIDE-ENDPOINTS, API-APIREF-GET, API-APIREF-SPEC and API-PAGE-MARKDOWN use it.
- `apps/server/src/auth/hook.ts`: on a `reader` route a member gets `ALL`, and a signed-in non-member gets the sight the audiences share with their groups. Anyone else gets the 404 of a missing workspace. Other workspace routes give a reader 403 and an outsider 404. API tokens are never readers.
- `apps/server/src/storage/audience.ts`: `Sight`, `sees()`, `readerSight()`, `readerWorkspaces()`, `visibleGuides()`, `checkGuide()`, `visibleOps()`, `apiKeep()` and `sharedDocs()` (the search reach).
- `packages/openapi/src/restrict.ts`: `restrictDocument()`, the OpenAPI document reduced to the operations a reader may see, with tags and `x-tagGroups` that no longer have any operations dropped. `storage/apiref.ts` builds a reader's pages and the downloaded file from it.
- Routes:
  - `guides.ts`: the tree is filtered, and a hidden page answers `no guide <path>`. The endpoint list is empty for readers.
  - `apiref.ts`: the list adds shared APIs. A reader's pages and spec are reduced and carry no notebook.
  - `markdown.ts`: a reader's `.md` pages are filtered the same way. `llms.txt` adds the shared workspaces with only the visible pages and endpoints.
  - `search.ts` and `search/index.ts`: a reader's query reaches their shared pages and endpoints, filtered inside the SQL (SQLite `json_each`, Postgres `= ANY`). This covers the counts, the hits and the "did you mean" word, including its fallback word list. Readers never get notebooks.
  - `workspaces.ts`: API-WORKSPACE-LIST shows a shared workspace with role `reader`.
- Web:
  - `api.ts` adds the `Access` type (`Role | "reader"`). `atLeast()` never ranks a reader as a member.
  - `RunInBeepost` and `CopyPage` take `canRun`. A reader sees the endpoint line without Run or Open with Beepost, and no Open in Melaio.
  - Who can read… and Manage are hidden from readers.
  - The tokens screen no longer offers workspaces where the user is only a reader.

## Verification

| AC | Evidence |
|---|---|
| AC1 | `group-readers.test.ts` › "AC1 …": the list has only `billing`; the overview has 2 endpoints and no `/refunds`; the notebook is null for the reader and set for the admin; a hidden endpoint and the API `other` answer the same 404 as missing ones; the downloaded spec is reduced for the reader and whole for the admin; guides answer 404. |
| AC2 | › "AC2 …": the tree has only `partners`, `partners/intro`, `partners/more` and `partners/more/deep`, with the marks of those only; API-WORKSPACE-LIST shows `w` as `reader`, and nothing before anything is shared. |
| AC3 | › "AC3: a hidden page …": the same 404 as a missing page; an empty endpoint list. › "AC3: Markdown and llms.txt …": `.md` for guides and API pages, filtered with the same 404s; `llms.txt` with only the visible pages and endpoints, and the admin's copy whole. › "AC3: search …": guide and endpoint hits and counts only from shared items, no notebooks, `?ws=` respected, and no "did you mean" word from a hidden page. |
| AC4 | › "AC4 …": 403 for the reader and 404 for an outsider on collections, members, env, notebooks, secrets and run. `GroupReader.test.tsx`: Run and its menu for a member, the path line only for a reader, `atLeast("reader", "viewer")` false. |
| AC5 | › "AC5 …": leaving the group, joining it again and setting the audience back to members hide or show the page, the tree and the search hits on the next request. |
| AC6 | The H2 suites in `apps/server`, `apps/web`, `packages/format` and `packages/openapi` pass. One expected value changed: the "POST /v1/carts" snapshot gained the endpoint page's `servers` list, an addition for the portal's server picker that has nothing to do with audiences (see Quick gate). For this story `roles.test.ts` only moved the `reader` rows' `min`; later stories added rows of their own. |

### Commands and results (first run, when the story was built)

- `cd apps/server && npx vitest run`: 27 files, **597 passed, 0 failed**.
- `cd apps/web && npx vitest run`: 13 files, **73 passed, 0 failed**.
- `pnpm -r exec tsc --noEmit`: no errors.

This run did not include the suites of `packages/*`.

## Quick gate

Run on 2026-12-29 in the working tree, which also holds later stories' uncommitted changes.

- `pnpm --filter @beepost-hub/server typecheck`: exit 0
- `pnpm --filter @beepost-hub/web typecheck`: exit 0
- `pnpm --filter @beepost-hub/openapi typecheck`: exit 0
- `pnpm --filter @beepost-hub/server build`: exit 0
- `pnpm --filter @beepost-hub/web check:prod` (build, and no screen ID in the bundle): exit 0
- Build of `packages/openapi`: it has no build script; the server build bundles it.
- Lint: the project has no lint script.

The story's tests and the H2 suites were run once beside the gate, with the commands under Verify:

- `group-readers.test.ts`: 8 passed.
- `GroupReader.test.tsx` and `App.test.tsx`: 14 passed.
- H2 suites in `apps/server`: 913 passed. In `apps/web`, `CopyPage.test.tsx` and `ImportOpenApi.test.tsx`: 22 passed. In `packages/format`: 3 passed.
- H2 suites in `packages/openapi`: at first 17 passed and **1 failed**; 18 passed once the snapshot was updated, run on a temporary copy of the package before the file was saved here. The failure was `reference.test.ts` › "POST /v1/carts": the endpoint page now has a `servers` list (`packages/openapi/src/reference.ts`, used by the portal's server picker) that the stored snapshot didn't have. The code and the snapshot are both in commit 2782c74, and `packages/openapi` had no uncommitted change. `restrictDocument()` is not involved. Regenerating the snapshot added only the 9 lines of that list.

Not run: e2e, Postgres, and the rest of the server and web suites.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/group-readers.test.ts` — US-H5.3/AC1, US-H5.3/AC2, US-H5.3/AC3, US-H5.3/AC4, US-H5.3/AC5
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/GroupReader.test.tsx src/App.test.tsx` — US-H5.3/AC4
- `pnpm --filter @beepost-hub/server exec vitest run test/apiref.test.ts test/guides.test.ts test/markdown.test.ts test/openapi-sync.test.ts test/roles.test.ts test/search.test.ts` — US-H5.3/AC6
- `pnpm --filter @beepost-hub/web exec vitest run src/portal/CopyPage.test.tsx src/collections/ImportOpenApi.test.tsx` — US-H5.3/AC6
- `pnpm --filter @beepost-hub/openapi exec vitest run test/convert.test.ts test/reference.test.ts` — US-H5.3/AC6
- `pnpm --filter @beepost-hub/format exec vitest run test/slug.test.ts` — US-H5.3/AC6

## Left out and follow-ups

- Search documents don't carry their audience, unlike the story's first implementation note. Each query gets the reader's visible pages and endpoints as a list instead, which is fresh on every query with no reindex. A reader with thousands of shared endpoints sends a long list each time; if that becomes slow, cache `sharedDocs` per user for a short time.
- The downloaded OpenAPI file for a reader keeps every `components` entry, even schemas used only by hidden operations.
- Anonymous reading of `public` audiences is US-H5.4. Until then a public page is readable only by signed-in non-members, and only while `HUB_PUBLIC_DOCS` is on.
- The suite was run on SQLite only; the Postgres run (`HUB_DATABASE_URL`) is still to do.

## Verify results

verify: pass · commit 2782c748 · diff 35d0d2f2 · round 0 · by spec-manager · 2026-12-29 22:44

Run by Melaio, not by a model, on 2026-12-29 22:44: a batch of 6 built stories (US-H5.1, US-H5.2, US-H5.3, US-H5.4, US-H5.5, US-H5.6), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V8](#v8) `pnpm --filter @beepost-hub/server exec vitest run test/group-readers.test.ts` pass · exit 0 · 4.9s
- **AC2** ticked by Verify — [V8](#v8) `pnpm --filter @beepost-hub/server exec vitest run test/group-readers.test.ts` pass · exit 0 · 4.9s
- **AC3** ticked by Verify — [V8](#v8) `pnpm --filter @beepost-hub/server exec vitest run test/group-readers.test.ts` pass · exit 0 · 4.9s
- **AC4** ticked by Verify — [V8](#v8) `pnpm --filter @beepost-hub/server exec vitest run test/group-readers.test.ts` pass · exit 0 · 4.9s; [V9](#v9) `pnpm --filter @beepost-hub/web exec vitest run src/portal/GroupReader.test.tsx src/App.test.tsx` pass · exit 0 · 3.2s
- **AC5** ticked by Verify — [V8](#v8) `pnpm --filter @beepost-hub/server exec vitest run test/group-readers.test.ts` pass · exit 0 · 4.9s
- **AC6** ticked by Verify — [V10](#v10) `pnpm --filter @beepost-hub/server exec vitest run test/apiref.test.ts test/guides.test.ts test/markdown.test.ts test/openapi-sync.test.ts test/roles.test.ts test/search.test.ts` pass · exit 0 · 1m1.9s; [V11](#v11) `pnpm --filter @beepost-hub/web exec vitest run src/portal/CopyPage.test.tsx src/collections/ImportOpenApi.test.tsx` pass · exit 0 · 12.5s; [V12](#v12) `pnpm --filter @beepost-hub/openapi exec vitest run test/convert.test.ts test/reference.test.ts` pass · exit 0 · 3s; [V13](#v13) `pnpm --filter @beepost-hub/format exec vitest run test/slug.test.ts` pass · exit 0 · 1.6s

### V8

`pnpm --filter @beepost-hub/server exec vitest run test/group-readers.test.ts` — pass · exit 0 · 4.9s · proves US-H5.3/AC1, US-H5.3/AC2, US-H5.3/AC3, US-H5.3/AC4, US-H5.3/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/group-readers.test.ts (8 tests) 2447ms
   ✓ US-H5.3 group readers > AC1: a reader lists and reads only the shared API, reduced to its visible endpoints; other APIs and guides answer 404  544ms
   ✓ US-H5.3 group readers > AC3: Markdown and llms.txt hold only the shared pages and endpoints; a hidden page answers the 404 of a missing one  426ms
   ✓ US-H5.3 group readers > AC3: search shows a reader only the shared pages and endpoints, and suggests words from them only  307ms

 Test Files  1 passed (1)
      Tests  8 passed (8)
   Start at  22:45:29
   Duration  4.29s (transform 478ms, setup 0ms, collect 1.63s, tests 2.45s, environment 0ms, prepare 47ms)
```

### V9

`pnpm --filter @beepost-hub/web exec vitest run src/portal/GroupReader.test.tsx src/App.test.tsx` — pass · exit 0 · 3.2s · proves US-H5.3/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/GroupReader.test.tsx (3 tests) 46ms
 ✓ src/App.test.tsx (11 tests) 282ms

 Test Files  2 passed (2)
      Tests  14 passed (14)
   Start at  22:45:34
   Duration  2.65s (transform 618ms, setup 482ms, collect 1.32s, tests 327ms, environment 876ms, prepare 213ms)
```

### V10

`pnpm --filter @beepost-hub/server exec vitest run test/apiref.test.ts test/guides.test.ts test/markdown.test.ts test/openapi-sync.test.ts test/roles.test.ts test/search.test.ts` — pass · exit 0 · 1m1.9s · proves US-H5.3/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/search.test.ts (12 tests) 6515ms
   ✓ US-H2.5 benchmark > 20 000 sections answer with p95 under 150 ms  5790ms
 ✓ test/roles.test.ts (825 tests) 12430ms
 ✓ test/guides.test.ts (49 tests) 22560ms
   ✓ US-H7.2/AC4 new pages and folders, named by ODF > a new page is <folder>/<slug>.md with its title; a taken name gets a number  394ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 01-titles: the tree is the case's, and every page opens with its title  331ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 02-number-prefixes: the tree is the case's, and every page opens with its title  357ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 03-index-page: the tree is the case's, and every page opens with its title  897ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 04-readme-page: the tree is the case's, and every page opens with its title  539ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 05-documents: the tree is the case's, and every page opens with its title  603ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 06-group-legacy: the tree is the case's, and every page opens with its title  519ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 07-names: the tree is the case's, and every page opens with its title  895ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 08-slug-collisions: the tree is the case's, and every page opens with its title  674ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 09-ignored: the tree is the case's, and every page opens with its title  680ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 10-manifest: the tree is the case's, and every page opens with its title  816ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 11-guides: the tree is the case's, and every page opens with its title  923ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 12-frontmatter: the tree is the case's, and every page opens with its title  946ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 13-links-pages: the tree is the case's, and every page opens with its title  684ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 14-links-api: the tree is the case's, and every page opens with its title  607ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 15-links-assets: the tree is the case's, and every page opens with its title  842ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 16-write-title: the tree is the case's, and every page opens with its title  888ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 17-write-order: the tree is the case's, and every page opens with its title  656ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 18-write-page: the tree is the case's, and every page opens with its title  912ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 19-write-folder: the tree is the case's, and every page opens with its title  482ms
   ✓ US-H7.3/AC1 the ODF conformance cases > 20-write-asset: the tree is the case's, and every page opens with its title  539ms
   ✓ US-H7.3/AC1 the ODF conformance cases > an odf.json the standard refuses answers 422 with the reason  321ms
   ✓ US-H7.3/AC2 titles, number prefixes and URL slugs > a title is the frontmatter's, the first # heading's or the file name's; a prefix orders, and order wins  708ms
   ✓ US-H7.3/AC2 titles, number prefixes and URL slugs > public URLs are the slugs; a slug set on the hub overrides them and URLs from before ODF redirect  603ms
   ✓ US-H7.3/AC3 folder pages > index.md, else README.md, is the group's page, title and order; the root's is the first page  736ms
   ✓ US-H7.3/AC3 folder pages > a folder's page is found by search, named once in its breadcrumb  422ms
   ✓ US-H7.3/AC4 names > spaces, capitals and other letters are listed and opened; hidden names, node_modules and other files are not  501ms
   ✓ US-H7.3/AC5 links > 12-frontmatter: each link leads where the case says  430ms
   ✓ US-H7.3/AC5 links > 13-links-pages: each link leads where the case says  375ms
   ✓ US-H7.3/AC5 links > 14-links-api: each link leads where the case says  379ms
   ✓ US-H7.3/AC6 a guides folder of H2 > _group.md still names and orders its group, and a page's body and title are as before  351ms
   ✓ US-H2.1/AC7 the endpoints an api: link may name > API-GUIDE-ENDPOINTS lists the method and path of the workspace's request notebooks  347ms
 ✓ test/openapi-sync.test.ts (8 tests) 3013ms
   ✓ US-H2.2 OpenAPI import and re-sync > US-H2.2/AC3 applying creates one request notebook per operation in x-tagGroups → tags → sub-tags folders, untagged in Other  472ms
   ✓ US-H2.2 OpenAPI import and re-sync > US-H2.2/AC6 the document is stored unchanged and the collection records its source URL and sync time  574ms
   ✓ US-H2.2 OpenAPI import and re-sync > US-H2.2/AC1, AC6 a URL the SSRF guard blocks or an invalid document answers an error, and nothing is written  368ms
   ✓ US-H2.2 OpenAPI import and re-sync > US-H2.2/AC4 a re-import updates only the beepost cell of a changed operation; the Markdown and test cells stay byte-identical  706ms
 ✓ test/apiref.test.ts (7 tests) 1494ms
 ✓ test/markdown.test.ts (12 tests) 2647ms

 Test Files  6 passed (6)
      Tests  913 passed (913)
   Start at  22:45:37
   Duration  60.95s (transform 616ms, setup 0ms, collect 10.43s, tests 48.66s, environment 1ms, prepare 451ms)
```

### V11

`pnpm --filter @beepost-hub/web exec vitest run src/portal/CopyPage.test.tsx src/collections/ImportOpenApi.test.tsx` — pass · exit 0 · 12.5s · proves US-H5.3/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/web

 ✓ src/portal/CopyPage.test.tsx (14 tests) 4932ms
   ✓ US-H2.4/AC1 the split Copy page button > the left part copies the page as Markdown and shows ✓ Copied for 2 s  850ms
   ✓ US-H2.4/AC1 the split Copy page button > ⌘⇧C (and Ctrl+Shift+C) copies the page; ⌘C alone doesn't  302ms
   ✓ US-H2.4/AC1 the split Copy page button > the right part opens the menu drawn in SCR-GUIDE-DETAIL, with the vendors' icons; Escape closes it  799ms
   ✓ US-H2.4/AC1 the split Copy page button > the menu's Copy page copies the page and closes the menu  472ms
   ✓ US-H2.4/AC1 the split Copy page button > a guide page shows it and copies the guide's file  503ms
   ✓ US-H2.4/AC1 the split Copy page button > an API Reference page shows it and copies the page's Markdown  386ms
   ✓ US-H2.4/AC2 View as Markdown > opens <page url>.md in a new tab  398ms
 ✓ src/collections/ImportOpenApi.test.tsx (8 tests) 8080ms
   ✓ US-H2.2 SCR-COLLECTION-IMPORT-OPENAPI > AC1: a URL is sent for the hub to fetch  1386ms
   ✓ US-H2.2 SCR-COLLECTION-IMPORT-OPENAPI > AC1: an uploaded file is sent as its text  765ms
   ✓ US-H2.2 SCR-COLLECTION-IMPORT-OPENAPI > AC1: pasted text is sent as it is  432ms
   ✓ US-H2.2 SCR-COLLECTION-IMPORT-OPENAPI > AC2: the preview shows the API's name, version and counts, and each operation's state; nothing is applied  3077ms
   ✓ US-H2.2 SCR-COLLECTION-IMPORT-OPENAPI > AC5: a removed operation is deleted only when ticked  1516ms
   ✓ US-H2.2 SCR-COLLECTION-IMPORT-OPENAPI > US-H2.3/AC1: a category typed before Apply is sent with it; left as it was, none is sent  493ms
   ✓ US-H2.2 SCR-COLLECTION-IMPORT-OPENAPI > AC6: an invalid document shows the parser's path and message  389ms

 Test Files  2 passed (2)
      Tests  22 passed (22)
   Start at  22:46:39
   Duration  11.32s (transform 1.00s, setup 1.40s, collect 2.88s, tests 13.01s, environment 2.44s, prepare 234ms)
```

### V12

`pnpm --filter @beepost-hub/openapi exec vitest run test/convert.test.ts test/reference.test.ts` — pass · exit 0 · 3s · proves US-H5.3/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/packages/openapi

 ✓ test/reference.test.ts (8 tests) 489ms
 ✓ test/convert.test.ts (10 tests) 833ms

 Test Files  2 passed (2)
      Tests  18 passed (18)
   Start at  22:46:52
   Duration  1.93s (transform 250ms, setup 0ms, collect 857ms, tests 1.32s, environment 1ms, prepare 330ms)
```

### V13

`pnpm --filter @beepost-hub/format exec vitest run test/slug.test.ts` — pass · exit 0 · 1.6s · proves US-H5.3/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/packages/format

 ✓ test/slug.test.ts (3 tests) 4ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  22:46:55
   Duration  723ms (transform 72ms, setup 0ms, collect 208ms, tests 4ms, environment 0ms, prepare 116ms)
```
