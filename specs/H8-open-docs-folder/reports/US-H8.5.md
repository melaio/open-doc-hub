# US-H8.5 — Reference writer in packages/odf: report

Status: every criterion has its evidence and the required tests pass (run 2026-12-17); story set to `review`.

## What changed

`packages/odf/src/write.ts` is new. It gives texts and paths, and the caller writes the files. `src/index.ts` exports:

- `setFrontmatter(text, patch)`
- `newPagePath(tree, folder, title)` and `newFolderPath(tree, parent, title)`
- `assetPath(tree, pagePath, fileName)`
- `folderPage(patch, group?)`: the text of the `index.md` of a folder that has no page (rules 7.4 and 7.5)
- `relativeLink(fromPage, toPath)`: the encoded link to an asset (rule 7.6)

The last two are not named in the criteria, but the writer cases need them.

## Evidence

The test "US-H8.5 writer" in `conformance.test.ts` makes every edit of cases `16` to `20`, in order, on a copy of the case's input. After each edit it compares the result with `expect`, and every file in the folder with what it should be.

- **AC1** `conformance.test.ts`, cases `16-write-title` and `17-write-order`: exact bytes of every edit, an empty patch that writes nothing, and broken YAML refused. `write.test.ts`, "US-H8.5/AC1": block lists and scalars, anchors, flow mappings, CRLF, byte order marks, titles that need quotes, and what is refused.
- **AC2** `conformance.test.ts`, cases `18-write-page` and `19-write-folder`: the expected paths, and an `index.md` as the only file of a new folder. `write.test.ts`, "AC2": names of ignored files and of folders that are not in the tree count as taken.
- **AC3** `conformance.test.ts`, case `20-write-asset`: `assets/<name>` next to the page, with `-2` and `-3`, and the expected links. `write.test.ts`, "AC3": letter case, folder parts and leading dots, an ignored `assets` folder refused, and a link that resolves back to its asset.
- **AC4** `conformance.test.ts`, cases `16` to `20`: after the last edit, `readFolder` gives a tree strictly equal to the case's `after`.

## Tests

| Command | Result |
|---|---|
| `pnpm --filter @beepost-hub/odf test` | 239 passed, 0 failed |
| `pnpm --filter @beepost-hub/odf typecheck` | passes |

```
 ✓ test/write.test.ts (52 tests)
 ✓ test/conformance.test.ts (102 tests)
 Test Files  6 passed (6)
      Tests  239 passed (239)
```

The other packages' tests were not run: this story changes none of their code.

## Outside touches

Both are added to the story's `touches`.

- `packages/odf/src/read.ts`: AC2 and AC3 need every name in a folder, ignored entries included. The tree doesn't have those, and a new file could replace one.
- `packages/odf/src/links.ts`: the index kept beside the tree holds those names, and the writer looks them up there.

## Choices to review

- A value is written plain when YAML 1.1 and 1.2 both read it back as it is, else in double quotes: `"API: overview"`, `"yes"`, `"1.10"`. In a `{ }` mapping, strings are always quoted.
- A changed list is written on one line, `[a, b]`. The comment after its key stays; comments on its old items go with them.
- `setFrontmatter` reads its own result again. It refuses an edit that would change the body or another key, for example a title whose anchor is used elsewhere.
- A key that is `undefined` in the patch is left as it is. There is no way to remove a key: neither the story nor `v1.md` has one.
- Paths are free as of the last `readFolder`, so read the folder again after adding a file.

## Follow-ups

- Decide whether `v1.md` should say how a writer quotes a value. US-H8.3 raised this too.
- Decide, before H7 is revised, whether an editor must be able to remove a key such as `order`.
