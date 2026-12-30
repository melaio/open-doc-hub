# US-H8.1 — Write the ODF v1 standard text: report

Status: every criterion has its evidence and the required test passes, with one check skipped until US-H8.3 (run 2026-12-17); story set to `review`.

## Evidence

Rule numbers are those of `standard/odf/v1.md`. The test is `packages/odf/test/standard.test.ts`.

- **AC1** Rules 1.2–1.5 define pages, OpenAPI and notebook documents, assets and folders; 1.6 the ignored entries; 1.7–1.9 `odf.json` and its globs.
- **AC2** Rules 3.1–3.4 define the title; 4.4–4.6 the number prefix, the sort and natural order.
- **AC3** Rules 4.1–4.3 define the folder page and the folder's title and order; 4.7 the deprecated `_group.md`.
- **AC4** Rules 5.1–5.3 define the slug, with nine worked examples, `Hướng dẫn/` and `Getting Started.md` included. A one-off Node script of 5.2's steps gave the slugs in that table.
- **AC5** Rules 6.1–6.4 define page links, 6.5 `api:` links, 6.6 asset paths, and 7.6 where a new asset goes.
- **AC6** Rule 2.2 lists the keys with types; 2.5 and 7.1 keep unknown keys; 8.1 puts tool state in `.<tool>/`. The test's "AC6" case checks that tools are named only in examples.

## Tests

| Command | Result |
|---|---|
| `pnpm --filter @beepost-hub/odf test` | 4 passed, 1 skipped, 0 failed |
| `pnpm --filter @beepost-hub/odf typecheck` | passes |
| `pnpm install --frozen-lockfile` (as CI runs it) | lockfile is up to date |

Output of the required test:

```
 ✓ test/standard.test.ts (5 tests | 1 skipped) 2ms

 Test Files  1 passed (1)
      Tests  4 passed | 1 skipped (5)
```

The other packages' tests were not run: this story changes none of their code.

`wc -w standard/odf/v1.md` gives 2284 words; the limit is 2 500. The test checks that rules and cases stay in step, the length and the tool names. That the rules say what AC1–AC5 ask is shown by the rule numbers above, for the reviewer to read.

The check "every case it names exists, and every case is named" is skipped until `standard/odf/conformance/` exists. Those folders are US-H8.3's, which comes after this story; duke chose this on 2026-12-17. The check turns on by itself when US-H8.3 adds the folder.

## Outside touches

- `packages/odf/package.json`: the required test needs a package to run in.
- `packages/odf/tsconfig.json`: type-checks that test, with the other packages' options.
- `packages/odf/test/standard.test.ts`: the story's required test.
- `pnpm-lock.yaml`: `pnpm install` adds the new package; CI installs with a frozen lockfile.

## Rules the spec left open

- A number prefix has one to three digits, so a year stays in the name (4.4).
- `order` sorts before number prefixes, and prefixes before titles (4.5).
- With both `index.md` and `README.md`, the second is an ordinary page (4.1).
- A hidden page is out of the tree but can still be linked to (2.6).
- Explicit slugs are given out first, then by file name (5.3).
- A link's fragment matches the slug of a heading (6.4).

## Follow-ups

- US-H8.3: create the 20 cases under the names in `v1.md`.
- US-H8.4: today's guides accept a title such as `title: API: overview`, which is not valid YAML. By 2.4 such a page is titled by its heading or file name. Decide whether H2 folders need more.
- `.github/workflows/ci.yml` lists packages one by one and doesn't run `@beepost-hub/odf` yet.
