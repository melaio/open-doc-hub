# US-H8.2 — JSON Schemas for the manifest, the frontmatter and the tree: report

Status: AC1 to AC3 are proved by the required test. AC4's check is written but skipped until US-H8.3 adds the conformance cases (run 2026-12-17); story set to `review`.

## Evidence

The schemas are in `standard/odf/schema/`. The test is `packages/odf/test/schema.test.ts`, which compiles them with Ajv's draft 2020-12 validator in strict mode.

- **AC1** "AC1 odf.schema.json": accepts `{"odf": 1}`, a manifest with `title`, `root` and `ignore`, and unknown keys; rejects `odf: 2` and `..`, `../docs`, `docs/../../x` and `docs/..` as `root`.
- **AC2** "AC2 frontmatter.schema.json": accepts the six typed keys and any other key; rejects a wrong type for each of the six.
- **AC3** "AC3 tree.schema.json": accepts the four kinds, nested, and a folder with or without `page`; rejects a node missing any required key, at any depth, and another `odf`.
- **AC4** "AC4 conformance cases": validates every `expected.json` and every `input/odf.json`. Skipped until `standard/odf/conformance/` exists, so no real fixture has been validated yet; duke chose on 2026-12-17 to tick it on that basis. Tried with two throwaway cases, one valid and one with `odf: 2`: both checks failed on the invalid one, as they should.

## Tests

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` (as CI runs it) | passes, `ajv` 8.20.0 installed |
| `pnpm --filter @beepost-hub/odf test` | 54 passed, 3 skipped, 0 failed |
| `pnpm --filter @beepost-hub/odf typecheck` | passes |

Output of the tests, run in the repository:

```
 ✓ test/standard.test.ts (5 tests | 1 skipped) 2ms
 ✓ test/schema.test.ts (52 tests | 2 skipped) 4ms

 Test Files  2 passed (2)
      Tests  54 passed | 3 skipped (57)
```

The required test, `schema.test.ts`, has 50 passed and 2 skipped: the two AC4 checks. The third skipped test is US-H8.1's. All three wait for US-H8.3's cases. The other packages' tests were not run: this story changes none of their code.

## Outside touches

- `packages/odf/package.json`: the test needs a JSON Schema validator, `ajv` (dev dependency).
- `pnpm-lock.yaml`: records `ajv` for `packages/odf`, at the version other packages already use; CI installs with a frozen lockfile.

## Choices the story left open

- `order` is always present in a node, `null` when the item has none. A number prefix is not reported as `order`.
- `page` is the path of the folder's page. The root may have one too, and may have no `title` (rule 4.3).
- Only folders have `children` and `page`; a folder that has only its own page has `children: []`.
- Other keys are allowed in the tree, so link and writer cases can add theirs to `expected.json`.
- The frontmatter schema has the types of rule 2.2. The values rule 2.3 lets a reader accept, such as `title: 2024`, are rejected, so an editor can flag them.
- Patterns use no lookahead, so Go's regular expressions can run them.

## Follow-ups

- US-H8.3: every `expected.json` must be a tree (`odf` and `children`), writer cases included.
- US-H8.3: an `input/odf.json` with `odf: 2`, to prove rule 1.9, would fail AC4 as written. Decide how that case is stored.
- `.github/workflows/ci.yml` lists packages one by one and doesn't run `@beepost-hub/odf` yet.
