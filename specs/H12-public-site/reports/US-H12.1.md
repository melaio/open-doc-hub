# US-H12.1 — Languages on the public site: report

## What changed

- `apps/server/src/storage/languages.ts` (new): the languages of a public guide tree, a page's translations, and the choice from `Accept-Language`.
- `apps/server/src/routes/public.ts`: API-PUBLIC-TREE gives `languages` (`tag`, `name`, `url` of the first page), API-PUBLIC-SEARCH takes `lang`, API-PUBLIC-SITEMAP lists the alternates, and the HTML head gets the language and the alternates.
- `apps/server/src/routes/web.ts`: `<html lang>`, the `hreflang` links, and the 302 of `/<site>` with `Vary: Accept-Language`.
- `apps/server/src/search/index.ts`: the query's filter can leave out top guide folders, in SQL, for the hits, the counts and the suggestion.
- `apps/web/src/public/PublicDocs.tsx` and `api.ts`: SCR-PUBLIC-DOCS shows one language in the menu, sends it with each search and has the Language switch.
- `apps/server/test/public.test.ts`: 5 new tests. `apps/web/src/public/PublicDocs.test.tsx`: 4 new tests.

The code was first written before Melaio's red run could load the tests, so `languages.ts` was stubbed for that run and then restored. The first run of the new tests, before any code, had also failed: 5 on the server, 4 on the web.

## Choices to review

- **What is a language tag:** a folder's name in the form of a tag, for a language Node has data for. `sdk`, `faq` and `new` are not languages; `it` and `id` are.
- **Pages in no language and API pages:** they are the same page in every language, so the switch stays on them and changes the menu and the search. The language is the last one read or chosen, else the browser's.
- **`/<site>`:** 302, not 301, because the answer depends on the visitor's browser.
- **A language folder's own page (`index.md`):** listed in the menu as a page, since the folder itself is not shown.
- **A `lang` the site doesn't have:** ignored, so the search answers as it does without it.

## Red

<!-- melaio:red-run -->
Melaio ran the story's Seam command after its tests phase, before any code.

- Result: `red`
- Stubs, for the code phase to fill: `apps/server/package.json`, `apps/server/src/routes/public.ts`, `apps/server/src/routes/web.ts`, `apps/server/src/search/index.ts`, `apps/web/src/public/PublicDocs.tsx`, `apps/web/src/public/api.ts`, `pnpm-lock.yaml`, `apps/server/src/storage/languages.ts`

- Command: `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts`
- Exit code: 1
- Last 30 lines of its output:

```text
[32m- [[39m
[32m-   ObjectContaining {[39m
[32m-     "tag": "vi",[39m
[32m-   },[39m
[32m-   ObjectContaining {[39m
[32m-     "tag": "en",[39m
[32m-   },[39m
[32m- ][39m
[31m+ [][39m

 ❯ test/public.test.ts:472:30
    470|     const self = { en: `${BASE}/acme/en/notes` };
    471|     const before = await tree();
    472|     expect(before.languages).toEqual([expect.objectContaining({ tag: "…
       |                              ^
    473|     expect(JSON.stringify(before)).not.toMatch(/vi\/(notes|draft)|fr\/…
    474|     expect(alternates(await html("en/notes"))).toEqual(self);

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[5/5]⎯


 Test Files  1 failed (1)
      Tests  5 failed | 13 passed (18)
   Start at  16:36:39
   Duration  7.06s (transform 461ms, setup 0ms, collect 1.50s, tests 5.30s, environment 0ms, prepare 50ms)

Error: ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL

  × "pnpm recursive exec" failed in /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server
```

## Quick gate

Run again on 2026-12-30 at 19:40, after Verify round 1, on the files saved in this worktree, which also hold US-H12.2 to US-H12.5. The shell's Node was 26.15.1; the server package's commands use its pinned 24.8.0.

- `pnpm --filter @beepost-hub/server typecheck`: passed
- `pnpm --filter @beepost-hub/web typecheck`: passed
- `pnpm --filter @beepost-hub/server build`: passed
- `pnpm --filter @beepost-hub/web build`: passed
- Lint: the project has no lint script.

The story's tests, on the same files:

- `test/public.test.ts` on SQLite: 28 passed (18 of H5.4 and this story, 10 of US-H12.2 and US-H12.3)
- `test/public.test.ts` on Postgres 16 at 127.0.0.1:55432: 28 passed, twice in a row on the same database. Before `test/hub.ts` cleared the user groups, a second run failed (US-H12.3's group test, `a group named Partners already exists`)
- `src/public/PublicDocs.test.tsx`: 12 passed (10 of H5.4 and this story, 2 of US-H12.5)

Verify round 1 failed on the web command because of US-H12.5's two tests, not this story's: they were saved at 18:02, and the `App.tsx` that makes them pass at 19:34, after that run (19:32). This story's four tests passed in it. No code of this story was changed for it.

Not run: the other suites (but `search.test.ts`, below), e2e, and a real browser.

### Search suite (review round 1)

`test/search.test.ts`, because the Postgres search query's parameters moved by one.

`HUB_DATABASE_URL=postgres://hub:hub@127.0.0.1:55432/hub_search pnpm --filter @beepost-hub/server exec vitest run test/search.test.ts`

```text
 ✓ test/search.test.ts (13 tests) 5642ms
   ✓ US-H2.5 benchmark > 20 000 sections answer with p95 under 150 ms  3625ms

 Test Files  1 passed (1)
      Tests  13 passed (13)
exit 0
```

`pnpm --filter @beepost-hub/server exec vitest run test/search.test.ts` (SQLite), run while three other suites were running:

```text
   ✓ US-H2.5/AC8 freshness and rebuild > a saved guide is searchable at once 27ms
   ✓ US-H2.5/AC8 freshness and rebuild > an org admin rebuilds the index; a member cannot 38ms
   ✓ US-H2.5 accents > finds Vietnamese text typed with or without accents, and highlights it as written 33ms
   ✓ US-H2.5 start-up indexing > indexes guide files that were on disk before the hub started 153ms
   × US-H2.5 benchmark > 20 000 sections answer with p95 under 150 ms 8443ms
     → expected 181.84100000000035 to be less than 150

 Test Files  1 failed (1)
      Tests  1 failed | 12 passed (13)
exit 1
```

The benchmark on SQLite is not stable on this machine (load average 7 to 10). Run without the other suites:

- This code: failed once (205 ms, 12 of 13 passed), then passed (13 of 13).
- The server code and tests of `2904532`: passed twice (13 of 13).

The test takes the second slowest of 30 samples. To see whether the story slows the search, the same query was timed 150 times a run, the two versions in turn, on temporary copies:

| Run | This code: median / p95 | `2904532`: median / p95 |
|---|---|---|
| 1 | 75.1 / 92.3 ms | 75.0 / 86.3 ms |
| 2 | 78.4 / 115.6 ms | 77.7 / 124.2 ms |
| 3 | 78.8 / 105.7 ms | 74.8 / 99.1 ms |

No slowdown shows, and none is expected: without `except`, the SQLite query is the same as before. The test was not changed.

## Evidence

- **AC1** `public.test.ts` › "AC1: API-PUBLIC-TREE lists the languages …"; `PublicDocs.test.tsx` › "AC1: the switch lists the site's languages …", where a site without languages keeps its menu and has no switch
- **AC2** `PublicDocs.test.tsx` › "AC2: the menu has the page's language without its folder …"
- **AC3** `public.test.ts` › "AC3: a search with lang …", with more pages in the other language than one answer holds; `PublicDocs.test.tsx` › "AC3: a search sends the current language"
- **AC4** `PublicDocs.test.tsx` › "AC4: the switch opens the same page …"
- **AC5** `public.test.ts` › "AC5: a page's HTML has its language …"
- **AC6** `public.test.ts` › "AC6: /<site> opens the browser's first language …"
- **AC7** `public.test.ts` › "AC7: a private translation is in no switch …". The switch takes its URLs from the tree's `pages`, which has public pages only.

## Verify

The Postgres command needs a Postgres for tests only at that address; it deletes the hub's rows there, so it can run again on the same database. For review round 1 a temporary one is left running: container `h12-1-verify-pg` (`docker run -d --rm --name h12-1-verify-pg -e POSTGRES_USER=hub -e POSTGRES_PASSWORD=hub -e POSTGRES_DB=hub -p 127.0.0.1:55432:5432 postgres:16-alpine`); `docker stop h12-1-verify-pg` removes it. `search.test.ts` is not listed: it proves no criterion of this story, and its SQLite benchmark is not stable here.

The web command runs the whole file, which also holds US-H12.5's tests: it needs that story's `App.tsx` and `PublicDocs.tsx` in place.

- `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — US-H12.1/AC1, US-H12.1/AC3, US-H12.1/AC5, US-H12.1/AC6, US-H12.1/AC7
- `HUB_DATABASE_URL=postgres://hub:hub@127.0.0.1:55432/hub pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — US-H12.1/AC1, US-H12.1/AC3, US-H12.1/AC5, US-H12.1/AC6, US-H12.1/AC7
- `pnpm --filter @beepost-hub/web exec vitest run src/public/PublicDocs.test.tsx` — US-H12.1/AC1, US-H12.1/AC2, US-H12.1/AC3, US-H12.1/AC4

## Outside touches

- `apps/server/package.json`: `devEngines.runtime` pins Node 24.8.0 for the server package, because `isolated-vm` 6.2.0 has no build for Node 26 and the tests could not load.
- `pnpm-lock.yaml`: that pin only, written by `pnpm install`. Both files are in their own commit, `53df469`.
- `apps/server/test/hub.ts`: emptying a shared Postgres clears the user groups and their members too. Without it the Postgres command of `## Verify` passes only once per database. It came after the diff below, which does not show it.

The uncommitted changes in these two files (`react`, `react-dom`, `react-markdown`, `remark-gfm` and their types) are not this story's; US-H12.2 renders Markdown on the server.

## Diff for review

For review round 1. Only the Node pin is committed, so a diff of the branch against `master` shows none of the story's code: it is all in the worktree, uncommitted. This is a snapshot; print it again with:

`git status --short; git diff -U0 2904532 -- apps/server/src/search/index.ts apps/server/src/routes apps/server/test/public.test.ts apps/web/src/public; cat apps/server/src/storage/languages.ts`

### Status

| File | `git status` | Stories |
|---|---|---|
| `apps/server/src/storage/languages.ts` | untracked | US-H12.1 |
| `apps/server/src/search/index.ts` | modified | US-H12.1 |
| `apps/server/src/routes/public.ts` | modified | US-H12.1, US-H12.2 |
| `apps/server/src/routes/web.ts` | modified | US-H12.1, US-H12.2 |
| `apps/web/src/public/PublicDocs.tsx` | modified | US-H12.1 |
| `apps/web/src/public/api.ts` | modified | US-H12.1 |
| `apps/server/test/public.test.ts` | modified | US-H12.1, US-H12.2, US-H12.3 |
| `apps/web/src/public/PublicDocs.test.tsx` | modified | US-H12.1 |

Also changed in the worktree, not by this story:

- US-H12.2 and US-H12.3: `apps/server/src/routes/pagehtml.ts` (untracked), `apps/server/src/routes/audience.ts`, `apps/server/src/storage/audience.ts`, `apps/server/test/audience.test.ts`, `apps/web/e2e/public.spec.ts`, `apps/web/src/manage/ContentScreen.tsx`, `apps/web/src/portal/AudienceDialog.tsx` and its test, `apps/web/src/portal/api.ts`, `apps/web/src/screens/PublishHistory.tsx`, and the dependencies in `apps/server/package.json` and `pnpm-lock.yaml`.
- The files of the spec, in `specs/H12-public-site/`.

### Hunks

From `git diff -U0 2904532`, with the file headers shortened and the function names after `@@` left out. Lines starting with `#` are notes, not part of the diff. A hunk of another story is named and its lines are left out.

`apps/server/src/search/index.ts`, all US-H12.1. AC3's filter is in the SQL of the counts, the rows and the suggestion, through `sqliteScope` and `pgScope`:

~~~~diff
@@ -90,2 +90,5 @@
-/** Whole workspaces (a member's) and the shared pages and endpoints: the query's filter, in SQL (AC7, US-H5.3/AC3). */
-interface Reach { workspaces: string[]; shared?: SharedDocs }
+/**
+ * Whole workspaces (a member's) and the shared pages and endpoints: the query's filter, in SQL (AC7, US-H5.3/AC3).
+ * US-H12.1/AC3: without the guides in the top folders `except`, a public site's other languages.
+ */
+interface Reach { workspaces: string[]; shared?: SharedDocs; except?: string[] }
@@ -94,3 +97 @@
-export interface SearchQuery {
-  workspaces: string[];
-  shared?: SharedDocs;
+export interface SearchQuery extends Reach {
@@ -347 +348,6 @@
-  return { sql: parts.length ? `(${parts.join(' OR ')})` : '0', params };
+  let sql = parts.length ? `(${parts.join(' OR ')})` : '0';
+  if (q.except?.length) {
+    sql += ` AND NOT (kind = 'guide' AND (${q.except.map(() => 'file LIKE ?').join(' OR ')}))`;
+    params.push(...q.except.map((folder) => `${folder}/%`));
+  }
+  return { sql, params };
@@ -350 +356 @@
-/** Postgres: the reach as one condition on parameters $at, $at+1 and $at+2. */
+/** Postgres: the reach as one condition on parameters $at to $at+3. */
@@ -355,2 +361,3 @@
-      OR (kind = 'endpoint' AND (workspace || chr(31) || collection || chr(31) || route) = ANY($${at + 2}::text[])))`,
-    params: [q.workspaces, q.shared?.guides ?? [], q.shared?.endpoints ?? []],
+      OR (kind = 'endpoint' AND (workspace || chr(31) || collection || chr(31) || route) = ANY($${at + 2}::text[])))
+      AND NOT (kind = 'guide' AND file LIKE ANY($${at + 3}::text[]))`,
+    params: [q.workspaces, q.shared?.guides ?? [], q.shared?.endpoints ?? [], (q.except ?? []).map((folder) => `${folder}/%`)],
@@ -548,2 +555,2 @@
-         ORDER BY (CASE WHEN lower(path) = lower($6) OR lower(route) = lower($6) OR lower(method) = lower($6) THEN 0 ELSE 1 END),
-           (CASE WHEN title_text LIKE '%' || $7 || '%' THEN 0 ELSE 1 END),
+         ORDER BY (CASE WHEN lower(path) = lower($7) OR lower(route) = lower($7) OR lower(method) = lower($7) THEN 0 ELSE 1 END),
+           (CASE WHEN title_text LIKE '%' || $8 || '%' THEN 0 ELSE 1 END),
@@ -552 +559 @@
-         LIMIT $8`,
+         LIMIT $9`,
@@ -567,2 +574,2 @@
-         WHERE kind = ANY($1::text[]) AND ${scope.sql} AND length(word) > 2 AND word % $5
-         GROUP BY word ORDER BY max(similarity(word, $5)) DESC LIMIT 1`,
+         WHERE kind = ANY($1::text[]) AND ${scope.sql} AND length(word) > 2 AND word % $6
+         GROUP BY word ORDER BY max(similarity(word, $6)) DESC LIMIT 1`,
@@ -610,0 +618 @@
+   * US-H12.1/AC3: `except` names the top guide folders left out.
@@ -612 +620 @@
-  async answer(visible: Set<string> | undefined, params: { q?: unknown; scope?: unknown; ws?: unknown }, shared?: SharedDocs): Promise<SearchAnswer> {
+  async answer(visible: Set<string> | undefined, params: { q?: unknown; scope?: unknown; ws?: unknown }, shared?: SharedDocs, except?: string[]): Promise<SearchAnswer> {
@@ -620 +628 @@
-    const reach: Reach = { workspaces, shared: { guides: (shared?.guides ?? []).filter(inWs), endpoints: (shared?.endpoints ?? []).filter(inWs) } };
+    const reach: Reach = { workspaces, shared: { guides: (shared?.guides ?? []).filter(inWs), endpoints: (shared?.endpoints ?? []).filter(inWs) }, except };
~~~~

`apps/server/src/storage/languages.ts`, all US-H12.1. The file is new and untracked, so `git diff` does not show it; this is all of it:

~~~~ts
// US-H12.1: a public site's languages, read from its guide tree as a visitor sees it, so nothing private shows. A
// language is a top folder named by a language tag (`en`, `vi`, `pt-br`), when there are at least two; pages with the
// same path below their language folder are translations of each other.
import { pagesOf, type GuideNode } from "./guides";

/** tag: the folder's name; name: the language's name in that language; first: the guide path of its first page. */
export interface Language { tag: string; name: string; first: string }

const TAG = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i;

/** The name of language `tag` in that language; undefined for a word that is no language (`sdk`, `faq`). */
function nameOf(tag: string): string | undefined {
  // Without the language's own data its name would come in the server's language: `new` as "Newari".
  if (!TAG.test(tag) || !Intl.DisplayNames.supportedLocalesOf([tag]).length) return undefined;
  return new Intl.DisplayNames([tag], { type: "language", fallback: "none" }).of(tag);
}

/** AC1: the languages of a public guide tree, in its order; none with fewer than two. */
export function languagesOf(tree: GuideNode[]): Language[] {
  const found = tree.flatMap((n): Language[] => {
    const name = n.kind === "group" ? nameOf(n.path) : undefined;
    const first = name && pagesOf([n])[0]?.path;
    return name && first ? [{ tag: n.path, name, first }] : [];
  });
  return found.length > 1 ? found : [];
}

/** AC5: guide page `path` itself and its translations among the public `pages`; none for a page in no language. */
export function translationsOf(languages: Language[], pages: ReadonlySet<string>, path: string): { tag: string; path: string }[] {
  const own = languages.find((l) => path.startsWith(`${l.tag}/`));
  if (!own) return [];
  const rest = path.slice(own.tag.length);
  return languages.map(({ tag }) => ({ tag, path: `${tag}${rest}` })).filter((t) => pages.has(t.path));
}

/** AC6: the first language of an Accept-Language header that the site has (`en-US` finds `en`), else the site's first. */
export function preferredLanguage(languages: Language[], accept = ""): Language | undefined {
  const wanted = accept.toLowerCase().split(",").map((part) => {
    const [range = "", ...params] = part.split(";").map((s) => s.trim());
    const q = params.find((p) => p.startsWith("q="));
    return { range, q: q ? Number(q.slice(2)) : 1 };
  }).filter((w) => w.range && w.q > 0).sort((a, b) => b.q - a.q);
  const primary = (tag: string) => tag.toLowerCase().split("-")[0];
  for (const { range } of wanted) {
    const found = languages.find((l) => l.tag.toLowerCase() === range) ?? languages.find((l) => primary(l.tag) === primary(range));
    if (found) return found;
  }
  return languages[0];
}
~~~~

`apps/server/src/routes/public.ts`, US-H12.1 and US-H12.2:

~~~~diff
@@ -10,0 +11,3 @@
+// US-H12.1: a site's languages (storage/languages.ts) come from the tree its visitors see, so a private translation is
+// in no list, alternate or sitemap; `/<site>` leads to the browser's language.
# US-H12.2: the third added line
@@ -19 +22 @@
# US-H12.2: imports GuideNode
@@ -20,0 +24 @@
+import { languagesOf, preferredLanguage, translationsOf } from "../storage/languages";
@@ -25,0 +30 @@
# US-H12.2: imports pagehtml
@@ -98,2 +103,9 @@
# US-H12.2 added `body` to SiteHead and its comment; the rest is US-H12.1
-/** AC1: a page's HTML head; US-H5.5/AC4: with its canonical URL. */
-export interface SiteHead { title: string; description: string; canonical: string }
+/** US-H12.1/AC5: a page in one language: the language's tag and the page's URL. */
+export interface Alternate { lang: string; url: string }
+/**
+ * AC1: a page's HTML head; US-H5.5/AC4: with its canonical URL; US-H12.1/AC5: with its language and its alternates
+ * (itself and its public translations), for a page in a language. body: the HTML of its text (US-H12.2).
+ */
+export interface SiteHead { title: string; description: string; canonical: string; body: string; lang?: string; alternates?: Alternate[] }
+/** Where a site path leads instead; byLanguage: chosen by the visitor's Accept-Language (US-H12.1/AC6), so not for good. */
+export interface SiteRedirect { redirect: string; byLanguage?: boolean }
@@ -247,0 +260,37 @@
# US-H12.2: the methods apis() and nav(). US-H12.1: alternates(), which US-H12.2 changed to take the tree and the links
+  /** US-H12.1/AC5: the alternates of a guide page of the site, by guide path; none for a page in no language. */
+  alternates(at: SiteAt, base: string, tree: GuideNode[], links: SiteLinks): (path: string) => Alternate[] {
+    const languages = languagesOf(tree);
+    const pages = new Set(guidePages(tree).map((g) => g.path));
+    return (path) => translationsOf(languages, pages, path).flatMap((t) => {
+      const rest = links.guides.get(t.path);
+      return rest ? [{ lang: t.tag, url: `${base}${siteUrl(at.site, rest)}` }] : [];
+    });
+  }
+
@@ -250 +299,3 @@
# both stories: the comment of head()
@@ -253 +304 @@
-  async head(path: string, origin: string): Promise<SiteHead | { redirect: string } | null> {
+  async head(path: string, origin: string, accept?: string): Promise<SiteHead | SiteRedirect | null> {
@@ -260 +311,7 @@
# US-H12.2: description and body. US-H12.1:
+        const [tree, links] = await Promise.all([this.guideTree(at.ws, at.sight), this.links(at.ws)]);
+        const language = preferredLanguage(languagesOf(tree), accept);
+        const first = language && links.guides.get(language.first);
+        if (first) return { redirect: siteUrl(at.site, first), byLanguage: true };
@@ -264 +321,10 @@
# US-H12.2: text and body. US-H12.1:
+      const base = this.base(origin);
+      const canonical = `${base}${p.page.url}`;
+      const [tree, links] = await Promise.all([this.guideTree(at.ws, at.sight), this.links(at.ws)]);
+      const alternates = p.page.kind === "guide" ? this.alternates(at, base, tree, links)(p.page.path) : [];
+      const lang = alternates.find((a) => a.url === canonical)?.lang;
+      return { title: `${p.page.title} · ${at.site}`, description: p.page.description, canonical, body, ...(lang ? { lang, alternates } : {}) };
@@ -309 +375,2 @@
-  // API-PUBLIC-TREE — the site's public guides with their URLs, and the APIs with a public endpoint (AC1)
+  // API-PUBLIC-TREE — the site's public guides with their URLs, and the APIs with a public endpoint (AC1). US-H12.1/AC1:
+  // and its languages, each with its first page's URL.
@@ -319,6 +386,2 @@
# US-H12.2: the loop over the APIs moved to pub.apis(). US-H12.1:
+    const languages = languagesOf(guides).flatMap(({ tag, name, first }) => (pages[first] ? [{ tag, name, url: pages[first] }] : []));
@@ -326 +389 @@
-    return { site: at.site, guides, pages, apis, brand: brand ? await brand.get(at.ws) : null };
+    return { site: at.site, guides, pages, languages, apis, brand: brand ? await brand.get(at.ws) : null };
@@ -358 +421,2 @@
-  app.get<{ Params: { site: string }; Querystring: { q?: unknown; scope?: unknown } }>("/api/public/:site/search", { config: { apiId: "API-PUBLIC-SEARCH" } }, async (req, reply) => {
+  // US-H12.1/AC3: &lang=<tag> leaves out the pages of the site's other languages; one the site doesn't have changes nothing
+  app.get<{ Params: { site: string }; Querystring: { q?: unknown; scope?: unknown; lang?: unknown } }>("/api/public/:site/search", { config: { apiId: "API-PUBLIC-SEARCH" } }, async (req, reply) => {
@@ -361 +425,3 @@
-    const answer = await search.answer(new Set(), { q: req.query.q, scope: req.query.scope, ws: at.ws }, await audiences.docsIn(at.ws, at.sight));
+    const languages = req.query.lang ? languagesOf(await pub.guideTree(at.ws, at.sight)).map((l) => l.tag) : [];
+    const others = languages.some((tag) => tag === req.query.lang) ? languages.filter((tag) => tag !== req.query.lang) : [];
+    const answer = await search.answer(new Set(), { q: req.query.q, scope: req.query.scope, ws: at.ws }, await audiences.docsIn(at.ws, at.sight), others);
@@ -421 +487,2 @@
-  // API-PUBLIC-SITEMAP — `/<site>/sitemap.xml`: the canonical URL and last change of each public page (US-H5.5/AC4)
+  // API-PUBLIC-SITEMAP — `/<site>/sitemap.xml`: the canonical URL and last change of each public page (US-H5.5/AC4), with its
+  // translations (US-H12.1/AC5)
@@ -427,2 +494,4 @@
-    const entries: { loc: string; lastmod: string }[] = [];
-    for (const g of guidePages(await pub.guideTree(at.ws, at.sight))) {
+    const tree = await pub.guideTree(at.ws, at.sight);
+    const alternates = pub.alternates(at, base, tree, links);
+    const entries: { loc: string; lastmod: string; alternates?: Alternate[] }[] = [];
+    for (const g of guidePages(tree)) {
@@ -430 +499 @@
-      if (rest) entries.push({ loc: `${base}${siteUrl(at.site, rest)}`, lastmod: (await guides.get(at.ws, g.path)).updatedAt });
+      if (rest) entries.push({ loc: `${base}${siteUrl(at.site, rest)}`, lastmod: (await guides.get(at.ws, g.path)).updatedAt, alternates: alternates(g.path) });
@@ -440,2 +509,5 @@
-      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
-      ...entries.map((e) => `  <url><loc>${xml(e.loc)}</loc><lastmod>${xml(e.lastmod)}</lastmod></url>`),
+      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${entries.some((e) => e.alternates?.length) ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : ""}>`,
+      ...entries.map((e) => {
+        const links = (e.alternates ?? []).map((a) => `<xhtml:link rel="alternate" hreflang="${xml(a.lang)}" href="${xml(a.url)}" />`).join("");
+        return `  <url><loc>${xml(e.loc)}</loc><lastmod>${xml(e.lastmod)}</lastmod>${links}</url>`;
+      }),
~~~~

`apps/server/src/routes/web.ts`, US-H12.1 and US-H12.2:

~~~~diff
@@ -5,0 +6,2 @@
+// US-H12.1: and its language with its alternates (AC5); `/<site>` of a site with languages answers 302 to the browser's (AC6).
# US-H12.2: the second added line
@@ -16 +18,4 @@
# both stories: the comment of withHead()
@@ -18,2 +23,13 @@
# US-H12.2: the three og: tags, and the last line that puts head.body in #root. US-H12.1:
+  const { lang } = head;
+  if (lang) html = html.replace(/<html\b[^>]*>/i, (tag) => tag.replace(/\slang="[^"]*"/i, "").replace(/^<html/i, () => `<html lang="${esc(lang)}"`));
+  const tags = [
+    `<title>${esc(head.title)}</title>`,
+    `<meta name="description" content="${esc(head.description)}" />`,
+    `<link rel="canonical" href="${esc(head.canonical)}" />`,
+    ...(head.alternates ?? []).map((a) => `<link rel="alternate" hreflang="${esc(a.lang)}" href="${esc(a.url)}" />`),
+  ].join("\n    ");
@@ -41 +57 @@
-      const head = await site.head(path, `${req.protocol}://${req.host}`);
+      const head = await site.head(path, `${req.protocol}://${req.host}`, req.headers["accept-language"]);
@@ -44 +60,2 @@
-        return reply.code(301).header("location", `${head.redirect}${q < 0 ? "" : req.url.slice(q)}`).header("cache-control", PUBLIC_CACHE).send();
+        if (head.byLanguage) reply.header("vary", "Accept-Language");
+        return reply.code(head.byLanguage ? 302 : 301).header("location", `${head.redirect}${q < 0 ? "" : req.url.slice(q)}`).header("cache-control", PUBLIC_CACHE).send();
~~~~

`apps/web/src/public/PublicDocs.tsx`, all US-H12.1:

~~~~diff
@@ -7,0 +8,2 @@
+// US-H12.1: a site with languages shows one at a time, the page's: its folder's pages in the menu beside those in no
+// language, its results in the search, and a switch to the same page in another one.
@@ -12 +14 @@
-import { Link, Navigate, NavLink, useLocation, useParams } from "react-router-dom";
+import { Link, Navigate, NavLink, useLocation, useNavigate, useParams } from "react-router-dom";
@@ -28 +30 @@
-import { getPublicPage, getPublicTree, publicApiUrl, publicEndpointUrl, publicGuideUrl, RESERVED_SITES, searchPublic, type PublicHit, type PublicPage } from "./api";
+import { getPublicPage, getPublicTree, publicApiUrl, publicEndpointUrl, publicGuideUrl, RESERVED_SITES, searchPublic, type PublicHit, type PublicLanguage, type PublicPage } from "./api";
@@ -33,0 +36,17 @@
+/** The browser's first language that the site has (`en-US` finds `en`), else the site's first: as the hub picks for `/<site>`. */
+function browserLanguage(languages: PublicLanguage[]): PublicLanguage | undefined {
+  const primary = (tag: string) => tag.toLowerCase().split("-")[0];
+  for (const want of navigator.languages ?? []) {
+    const found = languages.find((l) => l.tag.toLowerCase() === want.toLowerCase()) ?? languages.find((l) => primary(l.tag) === primary(want));
+    if (found) return found;
+  }
+  return languages[0];
+}
+
+/** US-H12.1/AC2: the menu in language `tag`: its folder's items in the folder's place, and what is in no language. */
+const menuOf = (nodes: GuideNode[], languages: PublicLanguage[], tag: string): GuideNode[] => nodes.flatMap((n) => {
+  if (n.kind === "page" || !languages.some((l) => l.tag === n.path)) return [n];
+  if (n.path !== tag) return [];
+  return n.page === undefined ? n.children : [{ kind: "page", path: n.page, title: n.title }, ...n.children];
+});
+
@@ -99,0 +119 @@
+  const navigate = useNavigate();
@@ -112,0 +133,5 @@
+  const languages = tree.data?.languages ?? [];
+  // The page's language; on a page in none, the last one read or chosen, else the browser's.
+  const [kept, setKept] = useState<string>();
+  const own = shown?.kind === "guide" ? languages.find((l) => shown.path.startsWith(`${l.tag}/`))?.tag : undefined;
+  const language = languages.find((l) => l.tag === (own ?? kept)) ?? browserLanguage(languages);
@@ -117,0 +143,6 @@
+  useEffect(() => {
+    if (!own) return;
+    setKept(own);
+    document.documentElement.lang = own;
+    return () => { document.documentElement.lang = "en"; }; // index.html's: the app's own screens
+  }, [own]);
@@ -138 +169 @@
-    const to = first ? tree.data.pages[first] ?? publicGuideUrl(tree.data.site, first) : api?.url;
+    const to = language ? language.url : first ? tree.data.pages[first] ?? publicGuideUrl(tree.data.site, first) : api?.url;
@@ -145,0 +177,10 @@
+  /** US-H12.1/AC4: the same page in language `tag`, else its first page; a page in no language stays, with that menu. */
+  function choose(tag: string) {
+    const to = languages.find((l) => l.tag === tag);
+    if (!to) return;
+    setKept(tag);
+    setHits(undefined);
+    if (shown?.kind === "guide" && own) navigate(tree.data?.pages[`${tag}${shown.path.slice(own.length)}`] ?? to.url);
+    else if (!shown) navigate(to.url);
+  }
+
@@ -151 +192 @@
-      setHits((await searchPublic(site, q)).groups.flatMap((g) => g.hits));
+      setHits((await searchPublic(site, q, language?.tag)).groups.flatMap((g) => g.hits));
@@ -160,0 +202 @@
+  const guides = tree.data && language ? menuOf(tree.data.guides, languages, language.tag) : tree.data?.guides;
@@ -173,0 +216,5 @@
+              {language && (
+                <select aria-label="Language" value={language.tag} onChange={(e) => choose(e.target.value)}>
+                  {languages.map((l) => <option key={l.tag} value={l.tag} lang={l.tag}>{l.name}</option>)}
+                </select>
+              )}
@@ -184 +231 @@
-              {!!tree.data?.guides.length && <Guides site={site} nodes={tree.data.guides} pages={tree.data.pages ?? {}} />}
+              {!!guides?.length && <Guides site={site} nodes={guides} pages={tree.data?.pages ?? {}} />}
~~~~

`apps/web/src/public/api.ts`, all US-H12.1:

~~~~diff
@@ -14,0 +15,2 @@
+/** US-H12.1: tag, the language's top folder; name, in that language; url, its first public page. */
+export interface PublicLanguage { tag: string; name: string; url: string }
@@ -17 +19,2 @@
-export interface PublicTree { site: string; guides: GuideNode[]; pages: Record<string, string>; apis: PublicApi[]; brand?: import("../api").Brand | null }
+/** US-H12.1: languages, none for a site in one language. */
+export interface PublicTree { site: string; guides: GuideNode[]; pages: Record<string, string>; apis: PublicApi[]; languages?: PublicLanguage[]; brand?: import("../api").Brand | null }
@@ -43,3 +46,3 @@
-// API-PUBLIC-SEARCH
-export async function searchPublic(site: string, q: string): Promise<PublicAnswer> {
-  return (await send("GET", `/api/public/${enc(site)}/search?q=${enc(q)}`)).json() as Promise<PublicAnswer>;
+// API-PUBLIC-SEARCH — lang: the pages of that language and of none (US-H12.1/AC3)
+export async function searchPublic(site: string, q: string, lang?: string): Promise<PublicAnswer> {
+  return (await send("GET", `/api/public/${enc(site)}/search?q=${enc(q)}${lang ? `&lang=${enc(lang)}` : ""}`)).json() as Promise<PublicAnswer>;
~~~~

`apps/server/test/public.test.ts`, US-H12.1, US-H12.2 and US-H12.3:

~~~~diff
@@ -3,0 +4,3 @@
+// US-H12.1 — its languages: the public top folders named by a language tag, when there are two or more.
# US-H12.2 and US-H12.3: the other two added lines
@@ -10 +13 @@
# US-H12.3: imports addUser
@@ -32,2 +35,2 @@
-async function guide(path: string): Promise<void> {
-  const res = await admin({ method: "PUT", url: `/api/workspaces/acme/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\ntitle: ${path}\n---\nHello\n` });
+async function guide(path: string, keys = `title: ${path}`): Promise<void> {
+  const res = await admin({ method: "PUT", url: `/api/workspaces/acme/guides/${path}`, headers: { "content-type": "text/markdown", "if-none-match": "*" }, payload: `---\n${keys}\n---\nHello\n` });
@@ -56 +59,2 @@
-const find = (q: string, scope = "all") => anon({ method: "GET", url: `/api/public/acme/search?q=${encodeURIComponent(q)}&scope=${scope}` });
+const find = (q: string, scope = "all", lang?: string) =>
+  anon({ method: "GET", url: `/api/public/acme/search?q=${encodeURIComponent(q)}&scope=${scope}${lang ? `&lang=${lang}` : ""}` });
@@ -329,0 +334,417 @@
# US-H12.2: from line 489, describe "US-H12.2 a public page's HTML holds its text"
# US-H12.3: from line 667, describe "US-H12.3 one audience for all guides"
# US-H12.1: lines 335 to 487
+describe("US-H12.1 languages on the public site", () => {
+  const BASE = "https://docs.example.com";
+  let web: string | undefined;
+  afterEach(async () => {
+    if (web) await rm(web, { recursive: true, force: true });
+    web = undefined;
+  });
+
+  /**
+   * setup()'s site with two public languages, Vietnamese first in the tree: `start` and `vault/setup` in both, `only`
+   * in English only, `notes` public in English and private in Vietnamese. `vi/draft`, the first Vietnamese page, and all
+   * of `fr` are private; `start` and `video` are in no language.
+   */
+  async function languages(): Promise<void> {
+    web = await mkdtemp(join(tmpdir(), "hub-web-"));
+    await writeFile(join(web, "index.html"), '<!doctype html><html lang="en"><head><title>Open Doc Hub</title></head><body><div id=root></div></body></html>');
+    await setup({ publicUrl: BASE, webDir: web });
+    await guide("vi/draft", "title: Draft\norder: 1");
+    for (const lang of ["vi", "en"]) {
+      await guide(`${lang}/start`, `title: ${lang}/start\norder: 2`);
+      await guide(`${lang}/notes`);
+      await guide(`${lang}/vault/setup`);
+    }
+    await guide("en/only", "title: Glossary");
+    await guide("fr/start");
+    await guide("video/tour");
+    await writeFile(join(hub.dataDir, "acme", "guides", "vi", "_group.md"), "---\ntitle: Tài liệu\norder: 1\n---\n");
+    for (const folder of ["vi", "en", "video"]) await share({ folder }, "public");
+    for (const p of ["vi/draft", "vi/notes"]) await share({ page: p }, "members");
+  }
+
+  const tree = async () => {
+    const res = await anon({ method: "GET", url: "/api/public/acme" });
+    expect(res.statusCode, res.body).toBe(200);
+    return res.json();
+  };
+  const html = async (path: string): Promise<string> => {
+    const res = await anon({ method: "GET", url: `/acme/${path}` });
+    expect(res.statusCode, res.body).toBe(200);
+    return res.body;
+  };
+  /** The URL of each alternate link in HTML or in a sitemap's entry, by its hreflang. */
+  const alternates = (text: string): Record<string, string> =>
+    Object.fromEntries([...text.matchAll(/<(?:xhtml:)?link\b[^>]*\brel="alternate"[^>]*>/g)].map(([tag]) => [
+      /\bhreflang="([^"]*)"/.exec(tag)?.[1] ?? "", /\bhref="([^"]*)"/.exec(tag)?.[1] ?? "",
+    ]));
+  const sitemap = async (): Promise<{ body: string; entry: (path: string) => string }> => {
+    const res = await anon({ method: "GET", url: "/acme/sitemap.xml" });
+    expect(res.statusCode, res.body).toBe(200);
+    const entries = res.body.match(/<url>[\s\S]*?<\/url>/g) ?? [];
+    return {
+      body: res.body,
+      entry: (path) => {
+        const found = entries.find((e) => e.includes(`<loc>${BASE}/acme/${path}</loc>`));
+        expect(found, path).toBeDefined();
+        return found!;
+      },
+    };
+  };
+
+  it("AC1: API-PUBLIC-TREE lists the languages in tree order with their own name and first public page; none with fewer than two", async () => {
+    await languages();
+    expect((await tree()).languages).toEqual([
+      { tag: "vi", name: "Tiếng Việt", url: "/acme/vi/start" },
+      { tag: "en", name: "English", url: "/acme/en/start" },
+    ]);
+    await share({ folder: "en" }, "members");
+    expect((await tree()).languages).toEqual([]);
+  });
+
+  it("AC3: a search with lang finds the pages of that language and of none; its counts and suggestion follow", async () => {
+    await languages();
+    // More English pages than one answer holds: a filter after the query would lose the Vietnamese ones.
+    for (let i = 1; i <= 12; i++) await guide(`en/more/p${i}`);
+    const vi = await find("hello", "guides", "vi");
+    expect(vi.statusCode, vi.body).toBe(200);
+    expect(urls(vi.json())).toEqual(["/acme/start/quick", "/acme/vi/start", "/acme/vi/vault/setup", "/acme/video/tour"]);
+    expect(vi.json().total).toBe(4);
+    expect(vi.json().groups[0].count).toBe(4);
+    // start, notes, vault/setup, only and the 12 more; start/quick and video/tour.
+    expect((await find("hello", "guides", "en")).json().total).toBe(18);
+    expect(urls((await find("tour", "guides", "en")).json())).toEqual(["/acme/video/tour"]);
+    expect(urls((await find("billing", "api", "vi")).json())).toEqual(["/acme/api/billing/GET/invoices", "/acme/api/billing/GET/status"]);
+
+    expect((await find("glosary", "guides", "en")).json().suggestion).toBe("glossary");
+    const none = (await find("glosary", "guides", "vi")).json();
+    expect(none.total).toBe(0);
+    expect(none.suggestion).not.toBe("glossary");
+  });
+
+  it("AC5: a page's HTML has its language and an hreflang link for itself and each translation; the sitemap lists the same", async () => {
+    await languages();
+    const both = (path: string) => ({ vi: `${BASE}/acme/vi/${path}`, en: `${BASE}/acme/en/${path}` });
+    const map = await sitemap();
+    for (const [path, lang, links] of [
+      ["vi/start", "vi", both("start")],
+      ["en/start", "en", both("start")],
+      ["vi/vault/setup", "vi", both("vault/setup")],
+      ["en/only", "en", { en: `${BASE}/acme/en/only` }],
+    ] as const) {
+      const body = await html(path);
+      expect(/<html[^>]*\blang="([^"]*)"/.exec(body)?.[1], path).toBe(lang);
+      expect(alternates(body), path).toEqual(links);
+      expect(alternates(map.entry(path)), path).toEqual(links);
+    }
+    expect(map.body).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
+    // A page in no language is a translation of nothing.
+    expect(alternates(await html("start/quick"))).toEqual({});
+    expect(alternates(map.entry("start/quick"))).toEqual({});
+  });
+
+  it("AC6: /<site> opens the browser's first language that the site has, else the first in tree order", async () => {
+    await languages();
+    const root = (accept?: string) => anon({ method: "GET", url: "/acme", headers: accept ? { "accept-language": accept } : {} });
+    for (const [accept, lang] of [
+      ["en", "en"],
+      ["en-US,en;q=0.9,vi;q=0.8", "en"],
+      ["vi;q=0.4, en;q=0.9", "en"],
+      ["fr, en;q=0.5", "en"], // fr is private
+      ["vi-VN", "vi"],
+      ["de", "vi"],
+      [undefined, "vi"],
+    ] as const) {
+      const res = await root(accept);
+      expect(res.statusCode, accept).toBe(302);
+      expect(res.headers.location, accept).toBe(`/acme/${lang}/start`);
+      expect(String(res.headers.vary), accept).toMatch(/accept-language/i);
+    }
+    // Without languages it answers as before.
+    await share({ folder: "en" }, "members");
+    const plain = await root("en");
+    expect(plain.statusCode, plain.body).toBe(200);
+    expect(plain.headers.vary).toBeUndefined();
+  });
+
+  it("AC7: a private translation is in no switch, hreflang link or sitemap until it is public", async () => {
+    await languages();
+    const self = { en: `${BASE}/acme/en/notes` };
+    const before = await tree();
+    expect(before.languages).toEqual([expect.objectContaining({ tag: "vi" }), expect.objectContaining({ tag: "en" })]);
+    expect(JSON.stringify(before)).not.toMatch(/vi\/(notes|draft)|fr\/start/);
+    expect(alternates(await html("en/notes"))).toEqual(self);
+    const map = await sitemap();
+    expect(alternates(map.entry("en/notes"))).toEqual(self);
+    expect(map.body).not.toMatch(/\/vi\/(notes|draft)|\/fr\//);
+
+    await share({ page: "vi/notes" }, "public");
+    const both = { ...self, vi: `${BASE}/acme/vi/notes` };
+    expect(alternates(await html("en/notes"))).toEqual(both);
+    expect(alternates((await sitemap()).entry("en/notes"))).toEqual(both);
+    expect((await tree()).pages["vi/notes"]).toBe("/acme/vi/notes");
+  });
+});
~~~~

`apps/web/src/public/PublicDocs.test.tsx`, all US-H12.1:

~~~~diff
@@ -2,0 +3 @@
+// US-H12.1: the site `duo` has two languages, so its menu, its search and its switch follow the page's one.
@@ -28,0 +30,17 @@
+/** The site duo's pages: `start` in both languages, one page in each only, and `about` in none. */
+const DUO_TITLES: Record<string, string> = {
+  "vi/start": "Bắt đầu", "vi/extra": "Chỉ tiếng Việt", "en/start": "Get started", "en/only": "English only", about: "About",
+};
+const duoPage = (path: string) => ({ kind: "page", path, title: DUO_TITLES[path] });
+const DUO = {
+  site: "duo", brand: null,
+  apis: [{ collection: "billing", title: "Billing", version: "1", category: null, slug: "billing", url: "/duo/api/billing" }],
+  pages: Object.fromEntries(Object.keys(DUO_TITLES).map((p) => [p, `/duo/${p}`])),
+  guides: [
+    { kind: "group", path: "vi", title: "Vietnamese folder", children: [duoPage("vi/start"), duoPage("vi/extra")] },
+    { kind: "group", path: "en", title: "English folder", children: [duoPage("en/start"), duoPage("en/only")] },
+    duoPage("about"),
+  ],
+  languages: [{ tag: "vi", name: "Tiếng Việt", url: "/duo/vi/start" }, { tag: "en", name: "English", url: "/duo/en/start" }],
+};
+
@@ -34 +52,9 @@
-  if (pathname === "/api/public/acme/search") return reply(200, { total: 1, groups: [{ kind: "guide", label: "Guides", count: 1, hits: [HIT] }] });
+  if (pathname === "/api/public/duo") return reply(200, DUO);
+  if (pathname === "/api/public/duo/page") {
+    const path = searchParams.get("path") ?? "";
+    const title = DUO_TITLES[path];
+    return title
+      ? reply(200, { kind: "guide", path, title, description: "", markdown: "", body: "Hello.\n", links: {}, url: `/duo/${path}` })
+      : reply(404, { error: "no guide" });
+  }
+  if (pathname === "/api/public/acme/search" || pathname === "/api/public/duo/search") return reply(200, { total: 1, groups: [{ kind: "guide", label: "Guides", count: 1, hits: [HIT] }] });
@@ -100,0 +127,71 @@
+describe("US-H12.1 SCR-PUBLIC-DOCS languages", () => {
+  const menu = () => within(screen.getByRole("navigation", { name: "Public docs" }));
+  const menuLinks = async () => {
+    await menu().findByRole("link", { name: /About|Page two/ });
+    return menu().getAllByRole("link").map((a) => a.textContent).sort();
+  };
+  const languageSwitch = () => screen.findByRole("combobox", { name: "Language" });
+
+  it("AC1: the switch lists the site's languages; a site without languages has none", async () => {
+    const view = open("/duo/vi/start");
+    await heading("Bắt đầu");
+    expect(within(await languageSwitch()).getAllByRole("option").map((o) => o.textContent)).toEqual(["Tiếng Việt", "English"]);
+    view.unmount();
+    open("/acme/one");
+    await heading("Page one");
+    expect(await menuLinks()).toEqual(["Page one", "Page two"]);
+    expect(screen.queryByRole("combobox", { name: "Language" })).toBeNull();
+  });
+
+  it("AC2: the menu has the page's language without its folder, the pages in no language and the APIs", async () => {
+    const view = open("/duo/vi/start");
+    await heading("Bắt đầu");
+    expect(await menuLinks()).toEqual(["About", "Billing", "Bắt đầu", "Chỉ tiếng Việt"].sort());
+    expect(menu().queryByText("Vietnamese folder")).toBeNull();
+    expect(menu().queryByText("English folder")).toBeNull();
+    view.unmount();
+    open("/duo/en/only");
+    await heading("English only");
+    expect(await menuLinks()).toEqual(["About", "Billing", "English only", "Get started"]);
+  });
+
+  it("AC3: a search sends the current language", async () => {
+    const user = userEvent.setup();
+    const search = async () => {
+      await user.type(screen.getByRole("searchbox", { name: "Search these docs" }), "npm{Enter}");
+      await screen.findByRole("region", { name: "Search results" });
+      const calls = vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url), "http://hub.test"));
+      return calls.filter((u) => u.pathname === "/api/public/duo/search").at(-1)?.searchParams.get("lang");
+    };
+    const view = open("/duo/vi/start");
+    await heading("Bắt đầu");
+    await menuLinks();
+    expect(await search()).toBe("vi");
+    view.unmount();
+    open("/duo/en/start");
+    await heading("Get started");
+    await menuLinks();
+    expect(await search()).toBe("en");
+  });
+
+  it("AC4: the switch opens the same page in the chosen language, else that language's first page", async () => {
+    const user = userEvent.setup();
+    const view = open("/duo/vi/start");
+    await heading("Bắt đầu");
+    expect(await languageSwitch()).toHaveValue("vi");
+    await user.selectOptions(await languageSwitch(), "English");
+    await heading("Get started");
+    expect(at).toBe("/duo/en/start");
+    expect(await languageSwitch()).toHaveValue("en");
+    await waitFor(() => expect(document.documentElement.lang).toBe("en"));
+    view.unmount();
+
+    open("/duo/en/only");
+    await heading("English only");
+    await user.selectOptions(await languageSwitch(), "Tiếng Việt");
+    await heading("Bắt đầu");
+    expect(at).toBe("/duo/vi/start");
+    await waitFor(() => expect(document.documentElement.lang).toBe("vi"));
+  });
+});
+
~~~~

## Follow-ups

- Decide the pinned Node version: CI and the Docker image use Node 22, so the server's CI tests now run on another version than the image ships. A Node 22 pin should do as well; it was not tried. The Docker build was not run with the pin.
- By hand, in a browser: the switch in the header, on a narrow screen too.
- The SQLite benchmark of `apps/server/test/search.test.ts` (US-H2.5) passes or fails with the machine's load: its p95 is the second slowest of 30 samples. More samples would make it steadier.

## Green

<!-- melaio:green-run -->
Melaio ran the story's Seam command again after its code phase.

- Command: `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts`
- Exit code: 0
- Last 30 lines of its output:

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/public.test.ts (18 tests) 5469ms
   ✓ US-H5.4 what search engines and proxies see > a page's own description goes before the start of its text  356ms
   ✓ US-H5.4 public site > AC4: public responses are cached for a minute, set no cookie and name no env, secret or member  315ms
   ✓ US-H12.1 languages on the public site > AC1: API-PUBLIC-TREE lists the languages in tree order with their own name and first public page; none with fewer than two  405ms
   ✓ US-H12.1 languages on the public site > AC3: a search with lang finds the pages of that language and of none; its counts and suggestion follow  838ms
   ✓ US-H12.1 languages on the public site > AC5: a page's HTML has its language and an hreflang link for itself and each translation; the sitemap lists the same  492ms
   ✓ US-H12.1 languages on the public site > AC6: /<site> opens the browser's first language that the site has, else the first in tree order  453ms
   ✓ US-H12.1 languages on the public site > AC7: a private translation is in no switch, hreflang link or sitemap until it is public  472ms

 Test Files  1 passed (1)
      Tests  18 passed (18)
   Start at  16:37:53
   Duration  7.23s (transform 456ms, setup 0ms, collect 1.51s, tests 5.47s, environment 0ms, prepare 63ms)
```

## Verify results

verify: pass · commit 53df469f · diff 47a9690d · round 0 · by spec-manager · 2026-12-30 19:46

Run by Melaio, not by a model, on 2026-12-30 19:46: a batch of 2 built stories (US-H12.1, US-H12.4), in the worktree /Users/duke/Documents/me/beepost-hub-wt/H12-public-site. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 11.1s; [V2](#v2) `HUB_DATABASE_URL=postgres://hub:hub@127.0.0.1:55432/hub pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 18.4s; [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/public/PublicDocs.test.tsx` pass · exit 0 · 2.8s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 11.1s; [V2](#v2) `HUB_DATABASE_URL=postgres://hub:hub@127.0.0.1:55432/hub pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 18.4s; [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/public/PublicDocs.test.tsx` pass · exit 0 · 2.8s
- **AC5** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 11.1s; [V2](#v2) `HUB_DATABASE_URL=postgres://hub:hub@127.0.0.1:55432/hub pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 18.4s
- **AC6** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 11.1s; [V2](#v2) `HUB_DATABASE_URL=postgres://hub:hub@127.0.0.1:55432/hub pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 18.4s
- **AC7** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 11.1s; [V2](#v2) `HUB_DATABASE_URL=postgres://hub:hub@127.0.0.1:55432/hub pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` pass · exit 0 · 18.4s
- **AC2** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/public/PublicDocs.test.tsx` pass · exit 0 · 2.8s
- **AC4** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/web exec vitest run src/public/PublicDocs.test.tsx` pass · exit 0 · 2.8s

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — pass · exit 0 · 11.1s · proves US-H12.1/AC1, US-H12.1/AC3, US-H12.1/AC5, US-H12.1/AC6, US-H12.1/AC7

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/public.test.ts (28 tests) 8352ms
   ✓ US-H5.4 what search engines and proxies see > a page's own description goes before the start of its text  342ms
   ✓ US-H5.4 public site > AC1: a public page's URL serves the web UI with its title and description in the head; a private one 404  386ms
   ✓ US-H5.4 public site > AC2: a private page answers the 404 of a missing one; with HUB_PUBLIC_DOCS off every public route answers 404  309ms
   ✓ US-H5.4 public site > AC4: public responses are cached for a minute, set no cookie and name no env, secret or member  306ms
   ✓ US-H12.1 languages on the public site > AC1: API-PUBLIC-TREE lists the languages in tree order with their own name and first public page; none with fewer than two  495ms
   ✓ US-H12.1 languages on the public site > AC3: a search with lang finds the pages of that language and of none; its counts and suggestion follow  776ms
   ✓ US-H12.1 languages on the public site > AC5: a page's HTML has its language and an hreflang link for itself and each translation; the sitemap lists the same  518ms
   ✓ US-H12.1 languages on the public site > AC6: /<site> opens the browser's first language that the site has, else the first in tree order  553ms
   ✓ US-H12.1 languages on the public site > AC7: a private translation is in no switch, hreflang link or sitemap until it is public  567ms
   ✓ US-H12.2 a public page's HTML holds its text > AC4: a crawler that follows the HTML's links from one page reaches every public page, and no other  327ms

 Test Files  1 passed (1)
      Tests  28 passed (28)
   Start at  19:46:25
   Duration  10.38s (transform 550ms, setup 0ms, collect 1.75s, tests 8.35s, environment 0ms, prepare 51ms)
```

### V2

`HUB_DATABASE_URL=postgres://hub:hub@127.0.0.1:55432/hub pnpm --filter @beepost-hub/server exec vitest run test/public.test.ts` — pass · exit 0 · 18.4s · proves US-H12.1/AC1, US-H12.1/AC3, US-H12.1/AC5, US-H12.1/AC6, US-H12.1/AC7

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/public.test.ts (28 tests) 16066ms
   ✓ US-H5.4 what search engines and proxies see > a page's own description goes before the start of its text  822ms
   ✓ US-H5.4 what search engines and proxies see > /robots.txt and /sitemap.xml name the public sites only  478ms
   ✓ US-H5.4 what search engines and proxies see > with nothing public, /robots.txt keeps crawlers out and /sitemap.xml is a 404  368ms
   ✓ US-H5.4 public site > AC1: a signed-out visitor gets the public tree and pages, without notebook or import source  397ms
   ✓ US-H5.4 public site > AC1: a public page's URL serves the web UI with its title and description in the head; a private one 404  710ms
   ✓ US-H5.4 public site > AC2: a private page answers the 404 of a missing one; with HUB_PUBLIC_DOCS off every public route answers 404  519ms
   ✓ US-H5.4 public site > a public page's links lead to public URLs, and API-PUBLIC-ASSET serves only the files a public page shows  387ms
   ✓ US-H5.4 public site > AC3: search, the .md views and llms.txt hold the public pages only  457ms
   ✓ US-H5.4 public site > AC4: public responses are cached for a minute, set no cookie and name no env, secret or member  810ms
   ✓ US-H5.4 public site > AC5: no limit by default; beyond HUB_PUBLIC_RATE_LIMIT requests a minute one IP gets 429 with Retry-After  371ms
   ✓ US-H5.4 public site > AC6: a workspace in the trash takes its public pages down at once; restoring it brings them back  385ms
   ✓ US-H12.1 languages on the public site > AC1: API-PUBLIC-TREE lists the languages in tree order with their own name and first public page; none with fewer than two  860ms
   ✓ US-H12.1 languages on the public site > AC3: a search with lang finds the pages of that language and of none; its counts and suggestion follow  1466ms
   ✓ US-H12.1 languages on the public site > AC5: a page's HTML has its language and an hreflang link for itself and each translation; the sitemap lists the same  1225ms
   ✓ US-H12.1 languages on the public site > AC6: /<site> opens the browser's first language that the site has, else the first in tree order  918ms
   ✓ US-H12.1 languages on the public site > AC7: a private translation is in no switch, hreflang link or sitemap until it is public  1087ms
   ✓ US-H12.2 a public page's HTML holds its text > AC1: a guide's HTML holds its title as h1 and its Markdown rendered, with tables and the web UI's heading ids  315ms
   ✓ US-H12.2 a public page's HTML holds its text > AC2: links and images have the public URLs of API-PUBLIC-PAGE's links; a link to a private page is plain text  365ms
   ✓ US-H12.2 a public page's HTML holds its text > AC3: an endpoint's HTML holds its title, method, path and description; an API overview's its title and description  571ms
   ✓ US-H12.2 a public page's HTML holds its text > AC4: a crawler that follows the HTML's links from one page reaches every public page, and no other  655ms
   ✓ US-H12.2 a public page's HTML holds its text > AC5: raw HTML in the Markdown is dropped and an unsafe link target is removed  331ms
   ✓ US-H12.2 a public page's HTML holds its text > AC6: a private or missing page answers 404 with the plain index.html, while a public one has its text  352ms
   ✓ US-H12.2 a public page's HTML holds its text > AC8: a page's HTML has its Open Graph title, description and URL  421ms
   ✓ US-H12.3 one audience for all guides > AC4: the public tree, pages, .md views, search, llms.txt and sitemap follow it; a page that sets members stays a 404  788ms
   ✓ US-H12.3 one audience for all guides > AC4: it alone makes a workspace a public site, and opens no API  361ms
   ✓ US-H12.3 one audience for all guides > AC4: the portal's tree marks it, and a reader of its group reads the pages, search and llms.txt; a visitor doesn't  434ms

 Test Files  1 passed (1)
      Tests  28 passed (28)
   Start at  19:46:36
   Duration  17.79s (transform 472ms, setup 0ms, collect 1.53s, tests 16.07s, environment 0ms, prepare 38ms)
```

### V3

`pnpm --filter @beepost-hub/web exec vitest run src/public/PublicDocs.test.tsx` — pass · exit 0 · 2.8s · proves US-H12.1/AC1, US-H12.1/AC2, US-H12.1/AC3, US-H12.1/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/web

(node:89871) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
 ✓ src/public/PublicDocs.test.tsx (12 tests) 584ms

 Test Files  1 passed (1)
      Tests  12 passed (12)
   Start at  19:46:54
   Duration  2.26s (transform 391ms, setup 206ms, collect 789ms, tests 584ms, environment 370ms, prepare 80ms)
```
