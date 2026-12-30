# US-H8.3 — Conformance cases any language can run: report

Status: every criterion has its evidence and the required test passes (run 2026-12-17); story set to `review`.

## Evidence

The 20 cases that `v1.md` names are in `standard/odf/conformance/`; `standard/odf/README.md` explains their format. The test is `packages/odf/test/conformance.test.ts`.

- **AC1** "AC1 layout": each of the 20 cases holds only `input/` and `expected.json`, and every path of its tree is in its input. The files are Markdown, JSON, YAML, SVG and plain text, with no build step. Git sees all 173 files, the `node_modules` fixtures included.
- **AC2** "AC2 coverage": checks the files of each listed subject in cases `01` to `11`. `11-guides` has the files of the hub's own test in `apps/server/test/guides.test.ts`.
- **AC3** "AC3 links": cases `12` to `15` list 52 links, each with its target or `null`. The test checks that no relative or `api:` link of a listed page is left out and that every target exists.
- **AC4** "AC4 edits": cases `16` to `20` set `title` and `order` and add pages, folders and assets, each with the exact text of the files written and the path of what is added. The test checks that bodies are kept, new names are free and the tree in `after` fits the files.

The test doesn't read the folders by the rules: the reader and writer come with US-H8.4 and US-H8.5. So the expected results were also checked once with a throwaway reader written from `v1.md`, run outside the repository and not kept:

```
{ trees: 20, links: 52, after: 5, refused: 3 } differences: 0
```

The same author wrote that reader and the cases, so a misread rule could be in both. The exact bytes of cases `16` to `20` have not been produced by a writer yet; US-H8.5 does that.

## Tests

| Command | Result |
|---|---|
| `pnpm --filter @beepost-hub/odf test` | 126 passed, 0 failed, 0 skipped |
| `pnpm --filter @beepost-hub/odf typecheck` | passes |

```
 ✓ test/standard.test.ts (5 tests) 2ms
 ✓ test/schema.test.ts (52 tests) 15ms
 ✓ test/conformance.test.ts (69 tests) 13ms
```

The three checks of US-H8.1 and US-H8.2 that waited for these cases now run and pass. The other packages' tests were not run: this story changes none of their code.

## Outside touches

- `packages/odf/test/conformance.test.ts`: the story's required test; added to `touches`.

## Choices the standard left open

- Exact bytes need one form: values are plain YAML, a changed key keeps its line and comment, added lines use the file's line ends, and a new page is only its frontmatter block. Titles that need quoting are not tested.
- Manifests to refuse, such as `odf: 2`, are texts in `10-manifest/expected.json`, because US-H8.2/AC4 wants every fixture manifest to be valid.
- Symbolic links are listed in `expected.json` for a test to create, because they don't survive a checkout on every system.
- `.gitignore` and `.gitattributes` in the conformance folder keep the `node_modules` fixtures in git and the CRLF files unconverted.

## Follow-ups

- US-H8.4 and US-H8.5: run the reader and the writer on every case, in the same test file. Compare the tree without the extra keys `links`, `edits`, `after`, `refusedManifests` and `symlinks`.
- Decide whether `v1.md` should say how a writer quotes a title that plain YAML can't hold, such as `API: overview`.
- `.github/workflows/ci.yml` doesn't run `@beepost-hub/odf` yet.
