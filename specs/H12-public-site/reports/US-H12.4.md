# US-H12.4 — Read-only git source: report

The code is written, and the story's tests and the quick gate pass on it. The ticks in the story are Melaio's Verify run's: the quick gate alone proves none of the criteria. None of the code is committed yet: see `## Diff for review`.

## Red

Run on 2026-12-30 with the tests in place and none of the code.

`pnpm --filter @beepost-hub/server exec vitest run test/sources.test.ts test/sources-push.test.ts test/mcp-guides.test.ts`: exit 1, 10 failed, 50 passed. From its output:

```text
FAIL  test/sources.test.ts > US-H12.4/AC1 read only in the hub: the setting > API-SOURCE-SET stores it when attaching and later, and API-SOURCE-GET answers it
AssertionError: expected { …(11) } to match object { …(2) }
FAIL  test/sources.test.ts > US-H12.4/AC2 a read-only source refuses every guide write > API-GUIDE-SAVE, -CREATE, -MOVE, -DELETE and -ASSET-UPLOAD answer 409 with the repository; no file and no commit changes
AssertionError: API-GUIDE-SAVE PUT /api/workspaces/locked/guides/guide {…,"git":{…,"pushed":true}}: expected 200 to be 409
FAIL  test/mcp-guides.test.ts > US-H12.4/AC2 the MCP tools on a read-only git source > create_guide, update_guide and delete_guide answer 409 with the repository; no file and no commit changes
AssertionError: {…"created":true…}: expected undefined to be true
FAIL  test/sources-push.test.ts > US-H12.4/AC4 what still works on a read-only source > pulls, the webhook, audiences, slugs and comments work as before, and make no commit
AssertionError: {"error":"url is required"}: expected 400 to be 200
FAIL  test/sources-push.test.ts > US-H12.4/AC5 turning read-only on with commits that aren't pushed > answers 409 with how many and changes nothing; once they are pushed it turns on and saves are refused
AssertionError: {"error":"url is required"}: expected 400 to be 409
FAIL  test/sources.test.ts > US-H12.4/AC6 sources attached before the setting > a source attached without it is editable, and stays so when its table gets the column by migration
AssertionError: expected { …(11) } to match object { …(2) }
```

The other four are a second test of AC1, one more of AC2 in `sources.test.ts`, one more in `mcp-guides.test.ts`, and US-H7.5/AC3, whose exact answer now includes `readOnly`.

`pnpm --filter @beepost-hub/web exec vitest run src/manage/ContentScreen.test.tsx`: exit 1, 2 failed, 17 passed:

```text
× US-H12.4/AC3 SCR-MANAGE-CONTENT on a git source > read only (https://git.example.com/acme/docs.git): an editor sees the pages without edit, new, move or delete, and why, with a link to the repository
  → Unable to find an element with the text: /read only in the hub/i.
```

The two US-H12.4 tests in `SourcesScreen.test.tsx` were written together with the code: they had no red run.

## What changed

- `apps/server/src/db/schema.ts`: `git_sources.read_only`, an integer that is null on the sources attached before this story.
- `apps/server/src/git/source.ts`: the setting in API-SOURCE-SET and API-SOURCE-GET, the count of unpushed commits, and the check in `GitSources.writing`.
- `apps/web/src/manage/SourcesScreen.tsx`: "Read only in the hub" when attaching and later, for owners.
- `apps/web/src/manage/ContentScreen.tsx`: no editing on a read-only source, and a note that links to the repository.
- `apps/server/src/routes/guides.ts` and `apps/server/src/mcp/tools/guides.ts` did not need a change: all their writes go through `GitSources.writing`.

## Choices to review

- **Changing it later:** API-SOURCE-SET with `readOnly` and no `url` changes the attached source. A second full attach still answers 409.
- **Answers:** a refused write has `repository`, the URL; a refused switch has `unpushed`, the number of commits.
- **Trash:** API-TRASH-RESTORE of a guide is refused too, as it writes to the repository.
- **"Who can read…"** stays on SCR-MANAGE-CONTENT: audiences are not in the repository.

## Evidence

The test of each criterion; all of them passed in the run under `## Quick gate`:

- **AC1** `sources.test.ts` › "US-H12.4/AC1 …" (the API) and `SourcesScreen.test.tsx` › "US-H12.4/AC1 …" (the screen)
- **AC2** `sources.test.ts` › "US-H12.4/AC2 …" and `mcp-guides.test.ts` › "US-H12.4/AC2 …"
- **AC3** `ContentScreen.test.tsx` › "US-H12.4/AC3 …"
- **AC4** `sources-push.test.ts` › "US-H12.4/AC4 …"
- **AC5** `sources-push.test.ts` › "US-H12.4/AC5 …"
- **AC6** `sources.test.ts` › "US-H12.4/AC6 …"

## Quick gate

Run again on 2026-12-30 after review round 1, in this worktree, on the uncommitted code that `## Diff for review` shows. That round changed no code, only this report:

- `pnpm --filter @beepost-hub/server typecheck`: passed
- `pnpm --filter @beepost-hub/web typecheck`: passed
- `pnpm --filter @beepost-hub/server build`: passed
- `pnpm --filter @beepost-hub/web exec vite build`, into a temporary folder: passed
- Lint: the project has no lint command

The tests, on the same files:

- `test/sources.test.ts`, `test/sources-push.test.ts` and `test/mcp-guides.test.ts`: 60 passed
- `src/manage/ContentScreen.test.tsx` and `src/manage/SourcesScreen.test.tsx`: 26 passed
- `src/specs/SpecPages.test.tsx`, as `src/specs/links.ts` changed: 28 passed

One test's setup was fixed after the red run: the hub of `sources-push.test.ts` now starts with `publicDocs: true`. AC4 makes a page public, which a hub with public docs off refuses with 409, read-only source or not. No assertion changed.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/sources.test.ts` — US-H12.4/AC1, US-H12.4/AC2, US-H12.4/AC6
- `pnpm --filter @beepost-hub/server exec vitest run test/sources-push.test.ts` — US-H12.4/AC4, US-H12.4/AC5
- `pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` — US-H12.4/AC2
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/ContentScreen.test.tsx` — US-H12.4/AC3
- `pnpm --filter @beepost-hub/web exec vitest run src/manage/SourcesScreen.test.tsx` — US-H12.4/AC1

## Outside touches

Added to the story's `touches`:

- `apps/server/src/routes/sources.ts`: the comment of API-SOURCE-SET describes `readOnly`.
- `apps/web/src/api.ts`: the type and the client function of the setting.
- `apps/web/src/specs/links.ts`: `repoWebUrl`, taken out of `blobUrl`, so that SCR-MANAGE-CONTENT links to an SSH remote's page without a second copy of that code.
- `apps/web/src/manage/SourcesScreen.test.tsx`: the test of AC1's checkbox.

## Diff for review

For review round 1.

### Why the branch's diff doesn't show the code

None of it is committed. The branch has one commit of its own, `53df469`, so `git diff master...feat/H12-public-site` holds that commit alone. The story's tracked files are modified in the worktree, nothing is staged, and this report is untracked. None of the story's code is on `master`.

### The Node pin is not this story's

`53df469` pins Node 24.8.0 in `apps/server/package.json` and `pnpm-lock.yaml`. It was made for US-H12.1: its trailer says `Story: US-H12.1`, and that story's report lists both files under "Outside touches". `isolated-vm` 6.2.0 has no native build for Node 26, so the server's tests could not load there. This story changes neither file and so does not add them to its `touches`; its server tests only run on the Node version the pin sets.

The uncommitted changes in those two files (`react`, `react-dom`, `react-markdown`, `remark-gfm` and their types) are US-H12.2's.

### Status and stat

A snapshot of this story's files only; the worktree also holds the uncommitted work of US-H12.1, US-H12.2, US-H12.3 and US-H12.5. To print the whole diff again, from the repository root:

```sh
git diff HEAD -- apps/server/src/db/schema.ts apps/server/src/git/source.ts apps/server/src/routes/sources.ts apps/web/src/api.ts apps/web/src/specs/links.ts apps/web/src/manage/SourcesScreen.tsx apps/web/src/manage/ContentScreen.tsx apps/server/test/sources.test.ts apps/server/test/sources-push.test.ts apps/server/test/mcp-guides.test.ts apps/web/src/manage/ContentScreen.test.tsx apps/web/src/manage/SourcesScreen.test.tsx
```

`git status --short`:

```text
 M apps/server/src/db/schema.ts
 M apps/server/src/git/source.ts
 M apps/server/src/routes/sources.ts
 M apps/server/test/mcp-guides.test.ts
 M apps/server/test/sources-push.test.ts
 M apps/server/test/sources.test.ts
 M apps/web/src/api.ts
 M apps/web/src/manage/ContentScreen.test.tsx
 M apps/web/src/manage/ContentScreen.tsx
 M apps/web/src/manage/SourcesScreen.test.tsx
 M apps/web/src/manage/SourcesScreen.tsx
 M apps/web/src/specs/links.ts
 M specs/H12-public-site/US-H12.4-read-only-source.md
?? specs/H12-public-site/reports/US-H12.4.md
```

`git diff --stat HEAD`, which leaves out the untracked report:

```text
 apps/server/src/db/schema.ts                       |  33 ++++-
 apps/server/src/git/source.ts                      |  59 ++++++++-
 apps/server/src/routes/sources.ts                  |   4 +-
 apps/server/test/mcp-guides.test.ts                |  67 ++++++++++-
 apps/server/test/sources-push.test.ts              |  87 +++++++++++++-
 apps/server/test/sources.test.ts                   | 132 ++++++++++++++++++++-
 apps/web/src/api.ts                                |  14 ++-
 apps/web/src/manage/ContentScreen.test.tsx         |  41 ++++++-
 apps/web/src/manage/ContentScreen.tsx              |  37 +++++-
 apps/web/src/manage/SourcesScreen.test.tsx         |  53 ++++++++-
 apps/web/src/manage/SourcesScreen.tsx              |  36 +++++-
 apps/web/src/specs/links.ts                        |  12 +-
 specs/H12-public-site/US-H12.4-read-only-source.md |  16 +--
 13 files changed, 552 insertions(+), 39 deletions(-)
```

Three of these files hold another story's changes too, and the stat counts them:

- `apps/server/src/db/schema.ts`: everything about `site_domains` is US-H12.5's.
- `apps/web/src/api.ts`: this story's part is `GitSource.readOnly`, `GitSourceInput.readOnly` and `setSourceReadOnly`; the rest is US-H12.5's.
- `apps/web/src/manage/ContentScreen.tsx`: "Who can read…" and `AudienceDialog` are US-H12.3's.

The hunks below leave out imports and header comments.

### AC2: the check in `GitSources.writing` and its 409

`apps/server/src/git/source.ts`. Every guide write of the routes and of the MCP tools goes through `GuideStore.writeIn`, which calls `writing`.

```diff
+/** US-H12.4/AC2: a guide write on a read-only source. */
+const readOnlySource = (url: string) =>
+  new HubError(409, `this workspace's guides are read only in the hub: change them in the repository ${url} instead`, { repository: url });
@@ private async writing
     const key = `git:${row.id}`;
     const job = async (): Promise<T> => {
+      const source = await this.row(row.id);
+      if (source?.state === "attached" && source.readOnly === 1) throw readOnlySource(source.url);
       const out = await task();
       const what = change?.(out);
```

### AC1, AC6: the `read_only` column

`apps/server/src/db/schema.ts`: the SQLite table, the Postgres table, the DDL, and the column added to a table made earlier. It is null there, and only 1 is read only, so those sources stay editable.

```diff
@@ export const gitSources = sqliteTable("git_sources", {
   webhookSecret: text("webhook_secret"),
+  /** US-H12.4: 1 while the guides are read only in the hub; 0, or null on a source attached before it: editable. */
+  readOnly: integer("read_only"),
 });
@@ const pgGitSources = pgTable("git_sources", {
   webhookSecret: pgText("webhook_secret"),
+  readOnly: pgInteger("read_only"),
 });
@@ export const DDL = [
-    webhook_secret text
+    webhook_secret text,
+    read_only integer
   )`,
@@ export const ADDED_COLUMNS
   { table: "git_sources", column: "webhook_secret", type: "text" },
+  // US-H12.4/AC6: null on the sources attached before it, which stay editable.
+  { table: "git_sources", column: "read_only", type: "integer" },
 ];
```

### AC1: API-SOURCE-SET and API-SOURCE-GET

`apps/server/src/git/source.ts`. Both answer through `viewOf`.

```diff
@@ export interface SourceView {
+  /** US-H12.4: the guides are changed in the repository only. */
+  readOnly: boolean;
 }
+/** US-H12.4/AC1: absent is false, editable in the hub. */
+function readOnlyOf(value: unknown): boolean {
+  if (value === undefined || value === null) return false;
+  if (typeof value !== "boolean") throw new HubError(400, "readOnly is true or false");
+  return value;
+}
@@ function inputOf(body: unknown): Input {
-  return { ...remote, branch: branchOf(b.branch), folder: folderOf(b.folder), confirm: b.confirm === true };
+  return { ...remote, branch: branchOf(b.branch), folder: folderOf(b.folder), confirm: b.confirm === true, readOnly: readOnlyOf(b.readOnly) };
@@ const viewOf = (r: Row): SourceView => ({
+  readOnly: r.readOnly === 1,
 });
@@ async set(ws: unknown, body: unknown, user: string)
     const { id, name } = await this.workspace(ws);
+    const { url, readOnly } = (body ?? {}) as Record<string, unknown>;
+    if (url === undefined && readOnly !== undefined) return this.setReadOnly(id, name, readOnlyOf(readOnly));
     const input = inputOf(body);
@@ the row an attach stores
+        readOnly: input.readOnly ? 1 : 0,
         head,
```

### AC5: the count of unpushed commits

`apps/server/src/git/source.ts`. `ahead` answers as before; it now takes its answer from the count.

```diff
+  private setReadOnly(id: string, name: string, readOnly: boolean): Promise<SourceView> {
+    return this.queue.run(`git:${id}`, async () => {
+      const row = await this.row(id);
+      if (row?.state !== "attached") throw new HubError(400, "url is required: no git repository is attached to this workspace");
+      if (readOnly && row.readOnly !== 1) {
+        const unpushed = await this.unpushed(join(this.dataDir, name, GUIDES_DIR), row.branch);
+        if (unpushed) {
+          const commits = unpushed === 1 ? "1 commit that isn't" : `${unpushed} commits that aren't`;
+          throw new HubError(409, `the hub has ${commits} pushed to the repository yet: pull now to push, then make it read only`, { unpushed });
+        }
+      }
+      const g = this.t.gitSources;
+      const set = { readOnly: readOnly ? 1 : 0, updatedAt: now() };
+      await this.db.update(g).set(set).where(eq(g.workspaceId, id));
+      return viewOf({ ...row, ...set });
+    });
+  }
@@ whether HEAD has commits the remote's branch doesn't have
-  private async ahead(dir: string, branch: string): Promise<boolean> {
-    const n = await runGit(["rev-list", "--count", `refs/remotes/origin/${branch}..HEAD`], { cwd: dir }).catch(() => "1");
-    return n.trim() !== "0";
+  private ahead(dir: string, branch: string): Promise<boolean> {
+    return this.unpushed(dir, branch).then((n) => n > 0, () => true);
+  }
+
+  /** How many commits HEAD has that the remote's branch, as last fetched or pushed, doesn't have. */
+  private async unpushed(dir: string, branch: string): Promise<number> {
+    return Number((await runGit(["rev-list", "--count", `refs/remotes/origin/${branch}..HEAD`], { cwd: dir })).trim());
   }
```

### AC1: `apps/web/src/manage/SourcesScreen.tsx`

```diff
@@ function SourceDetails
+      <dt>Editing</dt>
+      <dd>{source.readOnly ? "in the repository only" : "in the hub and in the repository"}</dd>
@@
+/** US-H12.4/AC1: the setting, in the attach form and on the attached repository. */
+function ReadOnlyBox({ checked, disabled, onChange }: { checked: boolean; disabled?: boolean; onChange(on: boolean): void }) {
+  return (
+    <div>
+      <label>
+        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
+        Read only in the hub
+      </label>
+      <p className="muted small">Nobody edits the pages here: they change in the repository, for example through pull requests.</p>
+    </div>
+  );
+}
@@ function AttachedSource
+  /** US-H12.4/AC5: refused, with how many, while the hub has commits that aren't pushed. */
+  async function setReadOnly(on: boolean) {
+    setBusy(true);
+    setError(undefined);
+    setNote(undefined);
+    try {
+      await api.setSourceReadOnly(ws, on);
+      onChanged();
+    } catch (e) {
+      setError(messageOf(e));
+    } finally {
+      setBusy(false);
+    }
+  }
@@
       <SourceDetails source={source} />
+      {owner && <ReadOnlyBox checked={source.readOnly} disabled={busy} onChange={(on) => void setReadOnly(on)} />}
@@ function AttachForm
+  const [readOnly, setReadOnly] = useState(false);
@@
     ...(confirm ? { confirm: true } : {}),
+    ...(readOnly ? { readOnly: true } : {}),
@@
+      <ReadOnlyBox checked={readOnly} onChange={setReadOnly} />
```

### AC3: `apps/web/src/manage/ContentScreen.tsx`

New, rename, move, delete and Save already depended on `canEdit`, so they go with it.

```diff
+/** US-H12.4/AC3: why the pages can't be edited here, and where they are. */
+function ReadOnlyNote({ url }: { url: string }) {
+  const href = repoWebUrl(url);
+  return (
+    <p className="muted" role="note">
+      Read only in the hub: these pages are changed in their git repository, {href ? <a href={href} target="_blank" rel="noreferrer">{href}</a> : <code>{url}</code>}.
+    </p>
+  );
+}
@@ export function ContentScreen() {
-  const canEdit = atLeast(workspace.data?.role, "editor");
+  const isEditor = atLeast(workspace.data?.role, "editor");
+  const git = useLoad(() => getSource(ws), [ws]);
+  // Nothing to edit with shows until the source is known. When it can't be read, the hub still refuses a write itself.
+  const gitKnown = git.data !== undefined || git.error !== undefined;
+  const readOnly = git.data?.source?.readOnly ? git.data.source : undefined;
+  const canEdit = isEditor && gitKnown && !readOnly;
@@
+      {readOnly && <ReadOnlyNote url={readOnly.url} />}
@@
-        {path && workspace.data && (
+        {path && workspace.data && gitKnown && (
           <PageEditor
@@ function PageEditor, a save that was refused
-      } else if (e instanceof ApiError && e.status === 409) {
+      } else if (e instanceof ApiError && e.status === 409 && e.body.repository === undefined) {
```

## Follow-ups

- `apps/web/src/portal/GuideDetail.tsx` still offers Edit and Move on a read-only source. The hub refuses them, but a refused save there says that someone else saved the guide.

## Verify results

verify: pass · commit 53df469f · diff eabfe88c · round 0 · by spec-manager · 2026-12-30 19:46

Run by Melaio, not by a model, on 2026-12-30 19:46: a batch of 2 built stories (US-H12.1, US-H12.4), in the worktree /Users/duke/Documents/me/beepost-hub-wt/H12-public-site. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/sources.test.ts` pass · exit 0 · 11.6s; [V8](#v8) `pnpm --filter @beepost-hub/web exec vitest run src/manage/SourcesScreen.test.tsx` pass · exit 0 · 2.7s
- **AC2** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/sources.test.ts` pass · exit 0 · 11.6s; [V6](#v6) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` pass · exit 0 · 5.5s
- **AC6** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/sources.test.ts` pass · exit 0 · 11.6s
- **AC4** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/sources-push.test.ts` pass · exit 0 · 20.5s
- **AC5** ticked by Verify — [V5](#v5) `pnpm --filter @beepost-hub/server exec vitest run test/sources-push.test.ts` pass · exit 0 · 20.5s
- **AC3** ticked by Verify — [V7](#v7) `pnpm --filter @beepost-hub/web exec vitest run src/manage/ContentScreen.test.tsx` pass · exit 0 · 3.5s

### V4

`pnpm --filter @beepost-hub/server exec vitest run test/sources.test.ts` — pass · exit 0 · 11.6s · proves US-H12.4/AC1, US-H12.4/AC2, US-H12.4/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/sources.test.ts (29 tests) 9034ms
   ✓ US-H7.5/AC1 SCR-MANAGE-SOURCES: deploy key and API-SOURCE-TEST > checks access and answers the branch's head commit (default: the remote's default branch) without writing anything  353ms
   ✓ US-H7.5/AC2 API-SOURCE-SET > clones the branch into the guides folder and the Content tree shows the repo's pages from its folder  987ms
   ✓ US-H7.5/AC2 API-SOURCE-SET > on a guides folder with pages answers 409, and with confirm moves them to the trash (H3.2)  572ms
   ✓ US-H7.5/AC2 API-SOURCE-SET > an empty guides folder is attached without asking; a second attach answers 409  390ms
   ✓ US-H7.5/AC3 API-SOURCE-GET and the stored credential > answers the source and its sync state, never the token; the token is sealed by SecretService and in no file  454ms
   ✓ US-H7.5/AC4 URL, host and size guards > a repo over HUB_GIT_MAX_MB stops the clone with 413 and leaves the guides folder as it was  647ms
   ✓ US-H7.5/AC5 API-SOURCE-DELETE > detaches the repo: the files stay as plain guides, .git is removed, and the workspace works as one with no repo  429ms
   ✓ US-H12.4/AC1 read only in the hub: the setting > API-SOURCE-SET stores it when attaching and later, and API-SOURCE-GET answers it  441ms
   ✓ US-H12.4/AC1 read only in the hub: the setting > only true or false is taken, only owners change it, and a workspace with no repository has nothing to set  421ms
   ✓ US-H12.4/AC2 a read-only source refuses every guide write > API-GUIDE-SAVE, -CREATE, -MOVE, -DELETE and -ASSET-UPLOAD answer 409 with the repository; no file and no commit changes  518ms
   ✓ US-H12.4/AC2 a read-only source refuses every guide write > attaching read-only still moves the workspace's own pages to the trash; restoring one into the repository answers 409  461ms
   ✓ US-H12.4/AC6 sources attached before the setting > a source attached without it is editable, and stays so when its table gets the column by migration  1092ms

 Test Files  1 passed (1)
      Tests  29 passed (29)
   Start at  19:46:57
   Duration  11.05s (transform 493ms, setup 0ms, collect 1.81s, tests 9.03s, environment 0ms, prepare 48ms)
```

### V5

`pnpm --filter @beepost-hub/server exec vitest run test/sources-push.test.ts` — pass · exit 0 · 20.5s · proves US-H12.4/AC4, US-H12.4/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/sources-push.test.ts (11 tests) 18014ms
   ✓ US-H7.7/AC1 one commit per write, by the hub user, pushed > API-GUIDE-SAVE, -ASSET-UPLOAD, -MOVE and -DELETE each make one commit authored by the editor, committed by the hub, pushed to main  2183ms
   ✓ US-H7.7/AC5 no hub state in a commit > a save commits the page alone: .beepost-hub/ is in no commit and git status is clean  586ms
   ✓ US-H7.7/AC2 a push rejected as non-fast-forward > fetches, rebases the hub's commit and pushes again when the laptop changed other lines of the same page  1519ms
   ✓ US-H7.7/AC2 a push rejected as non-fast-forward > a hub save and a laptop push at the same time both land  2099ms
   ✓ US-H7.7/AC3 a rebase that conflicts > answers 409 with the remote's text and mine, keeps the remote's version on disk, and the resolved text saves on it  1860ms
   ✓ US-H7.7/AC4 a push that fails for another reason > keeps the commit, answers Not pushed on the save and on API-SOURCE-GET, and the next save pushes it  1263ms
   ✓ US-H7.7/AC4 a push that fails for another reason > is pushed by the next pull  1924ms
   ✓ US-H7.7/AC6 a workspace with no repo > saves, uploads, moves and deletes write files as before and run no git command  332ms
   ✓ US-H12.4/AC5 turning read-only on with commits that aren't pushed > answers 409 with how many and changes nothing; once they are pushed it turns on and saves are refused  2503ms
   ✓ US-H12.4/AC4 what still works on a read-only source > pulls, the webhook, audiences, slugs and comments work as before, and make no commit  2801ms

 Test Files  1 passed (1)
      Tests  11 passed (11)
   Start at  19:47:09
   Duration  19.85s (transform 486ms, setup 0ms, collect 1.64s, tests 18.01s, environment 0ms, prepare 47ms)
```

### V6

`pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` — pass · exit 0 · 5.5s · proves US-H12.4/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/server

 ✓ test/mcp-guides.test.ts (20 tests) 1573ms

 Test Files  1 passed (1)
      Tests  20 passed (20)
   Start at  19:47:30
   Duration  4.35s (transform 699ms, setup 0ms, collect 2.45s, tests 1.57s, environment 0ms, prepare 86ms)
```

### V7

`pnpm --filter @beepost-hub/web exec vitest run src/manage/ContentScreen.test.tsx` — pass · exit 0 · 3.5s · proves US-H12.4/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/web

(node:95069) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
 ✓ src/manage/ContentScreen.test.tsx (19 tests) 1241ms

 Test Files  1 passed (1)
      Tests  19 passed (19)
   Start at  19:47:35
   Duration  3.04s (transform 519ms, setup 165ms, collect 1.03s, tests 1.24s, environment 331ms, prepare 61ms)
```

### V8

`pnpm --filter @beepost-hub/web exec vitest run src/manage/SourcesScreen.test.tsx` — pass · exit 0 · 2.7s · proves US-H12.4/AC1

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub-wt/H12-public-site/apps/web

(node:95266) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
 ✓ src/manage/SourcesScreen.test.tsx (7 tests) 563ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  19:47:39
   Duration  2.18s (transform 391ms, setup 175ms, collect 818ms, tests 563ms, environment 281ms, prepare 77ms)
```
