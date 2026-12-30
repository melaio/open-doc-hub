# US-H8.4 — Reference reader in packages/odf: report

Status: every criterion has its evidence and the required tests pass (run 2026-12-17); story set to `review`. AC4 was reworded with the owner's agreement, see below.

## What changed

`packages/odf` now has `readFolder`, `resolveLink` and `parseFrontmatter`, exported from `src/index.ts`. It depends on `yaml` only, and not on `apps/server`.

## Evidence

- **AC1** `conformance.test.ts`, "AC1 …": each of the 20 cases reads to a tree strictly equal to its `expected.json` without the extra keys, with the case's symbolic links added to a copy. The manifests to refuse, and a root outside the folder, are refused.
- **AC2** `conformance.test.ts`, "AC2 …": every link of cases `12` to `15` gives its expected target. A separate test gets `null` for paths that leave the folder, have a NUL, or go through a symbolic link to a file or folder outside it.
- **AC3** `frontmatter.test.ts`: nested and folded YAML, the body's start offset (LF, CRLF, byte order mark, no or unclosed block), and pages with broken frontmatter listed with their H1 or file name as title.
- **AC4** `perf.test.ts`: 2,000 pages in 20 folders read in 290 ms on the owner's Mac; the test fails at 1 s. `ci.yml` runs it on every push. The time on the CI runner is not measured yet.

## Tests

| Command | Result |
|---|---|
| `pnpm --filter @beepost-hub/odf test` | 182 passed, 0 failed |
| `pnpm --filter @beepost-hub/odf typecheck` | passes |

```
 ✓ test/standard.test.ts (5 tests)
 ✓ test/schema.test.ts (52 tests)
 ✓ test/frontmatter.test.ts (27 tests)
 ✓ test/conformance.test.ts (97 tests)
readFolder: 2000 pages in 290 ms
 ✓ test/perf.test.ts (1 test)
```

The first run had one failure, in `01-titles`: the last frontmatter value of a CRLF file kept a `\r`. It is fixed and has its own test. The other packages' tests were not run: this story changes none of their code.

## AC4 reworded

AC4 said "in under 1 s on the CI runner". The repository has no git remote, so no CI run can exist yet. The owner chose on 2026-12-17 to accept the local time and to word it "in under 1 s, checked by a test that CI runs".

## Outside touches

All are added to the story's `touches`.

- `packages/odf/src/headings.ts`: titles (AC1) and link fragments (AC2) share the reading of headings.
- `packages/odf/test/frontmatter.test.ts`: required test of AC3.
- `packages/odf/test/perf.test.ts`: required test of AC4.
- `pnpm-lock.yaml`: the `yaml` dependency, at the version the lockfile already had.
- `.github/workflows/ci.yml`: CI didn't run this package, and AC4 needs it to.

`pnpm-workspace.yaml` was in `touches` but needed no change: `packages/*` already covers the package.

## Choices to review

- `readFolder` is async. `resolveLink` is not, and opens no file: it looks up what `readFolder` found. It needs the tree object `readFolder` returned; a copy throws.
- An external link gives `undefined`, so that it differs from a broken one (`null`).
- `hidden: true` on the root's own page gives an empty tree, the literal reading of rules 2.6 and 4.2. No case covers it.
- Only `#` headings count, not underlined ones. Rule 6.4 doesn't say which it means.

## Follow-ups

- Look at the time `perf.test.ts` prints in the first CI run.
- Decide whether `v1.md` should state the last two choices above and get a case for each.
