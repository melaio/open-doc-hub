# Report — US-H1.1 Notebook format package

## What changed

- `packages/format/src/notebook.ts`: port of `melaio-one/frontend/src/lib/beequest/notebook.ts` (bodies unchanged) plus `notebookSchema` (zod) and an exported `envForFile`.
- `packages/format/src/docdoc.ts`, `model.ts`, `types.ts`: the parts of Melaio's `docdoc.ts`, `model.ts` (`envOf`, `KV`) and `types.ts` it needs.
- `packages/format/src/ids.ts`: `repo:<file>` ids and flow reference resolution.
- `packages/format/src/index.ts`: the public API (`editBeepostData`, `editDoc`, `editName`, `writeCase`, …).
- `packages/format/scripts/golden.ts`: writes `test/golden/` from Melaio's own `notebook.ts` (`pnpm golden`) or checks it (`pnpm golden:check`).
- `packages/format/test/`: fixtures, shared inputs (`cases.ts`), the three required test files.

Fixtures: `example-get.json`, `example-post.json`, `example.json` (flow) and `env/example.json` are copied from `melaio-one/.melaio/beepost/`. That folder has no env with secrets and no notebook that exercises the fallbacks, so `env/staging.json`, `cases.json`, `escaped.json`, `meta-data.json`, `bare.json` and `late-name.json` are written by hand in the same format.

## Outside touches

- `package.json` (root): the pnpm monorepo root the spec's stack names; `packages/format` needs it to install and test.
- `pnpm-workspace.yaml`: declares `packages/*` and `apps/*` as workspace packages.
- `.gitignore`: keeps `node_modules/` (created by the install the tests need) out of git.

## Verification

The golden files in `packages/format/test/golden/` are written by Melaio's own code: `scripts/golden.ts` imports `melaio-one/frontend/src/lib/beequest/notebook.ts` and runs it on the inputs in `test/cases.ts`. The tests run the hub's code on the same inputs and compare the results byte for byte.

| AC | Evidence |
|---|---|
| AC1 | `schema.test.ts` › "AC1 …": for each of the 10 fixtures, `notebookSchema.safeParse` succeeds and `JSON.stringify` of its result equals Melaio's `readNotebook` object in `golden/read.json` (same keys, same order). |
| AC2 | `schema.test.ts` › "AC2 …": 13 inputs; the schema's first issue and `readNotebook`'s error equal Melaio's message in `golden/errors.json`, e.g. `cell 1: a request notebook holds a flow cell` and `a notebook holds exactly one beepost cell, found 2`. Every case the criterion names is rejected; exactly 200 cells is accepted. |
| AC3 | `edit.test.ts` › "AC3 …": `editBeepostData` output equals Melaio's `editBeepostDataInNotebookText` (`golden/editData.json`) on every fixture. For each fixture edited in place (all except `meta-data.json`, a fallback covered in AC5), the bytes before and after the data object are the input's, and only the data changed. |
| AC4 | `edit.test.ts` › "AC4 …": `editDoc`, `editName` and `writeCase` (both replacing the 200 case and adding a 201 case) equal `golden/editDoc.json`, `editName.json`, `writeCase200.json` and `writeCase201.json` byte for byte on all fixtures. |
| AC5 | `edit.test.ts` › "AC5 …": the output equals `JSON.stringify(nb, null, 2) + "\n"` for 4 fallbacks: data (`meta-data.json`), doc (`escaped.json`), name (`late-name.json`) and an added doc cell (`bare.json`). The same outputs are also in Melaio's goldens. |
| AC6 | `env.test.ts`: on `env/staging.json`, the secret values in `vars` and in the profiles' `vars` are emptied, `secret: true` is kept, `vault`, `production`, `login` and `off` are unchanged, and the input is not changed. The output equals Melaio's (`golden/envForFile.json`). Like Melaio, a key that is secret in one place is emptied wherever it appears. |
| AC7 | `schema.test.ts` › "AC7 …": the items made from `fixtures/` have the ids `repo:example-get.json` and `repo:env/example.json`, and Windows `\\` paths give the same ids. The flow `repo:example.json` resolves `n1` to `repo:example-get.json` and `n2` to `repo:example-post.json`, with no references missing. A missing reference is reported, and a path outside the collection is refused. |

### Commands and results

- `cmp` of the 4 copied fixtures against `melaio-one/.melaio/beepost/`: identical.
- `pnpm --filter @beepost-hub/format golden`: wrote 8 golden files. `pnpm golden:check`: `same` × 8, 0 differ.
- `pnpm --filter @beepost-hub/format exec vitest run test/schema.test.ts test/edit.test.ts test/env.test.ts` (run from `packages/format` as `npx vitest run …`): 3 files passed. Tests: **53 passed, 0 failed**.
  - `packages/format/test/schema.test.ts` (AC1, AC2, AC7): 29 passed, 0 failed
  - `packages/format/test/edit.test.ts` (AC3, AC4, AC5): 21 passed, 0 failed
  - `packages/format/test/env.test.ts` (AC6): 3 passed, 0 failed
- `npx tsc --noEmit`: no errors.

## Left out and follow-ups

- `createsNotebook` from Melaio's `notebook.ts` was not ported: it depends on the Melaio app (an open project), not on the file format.
- `pnpm install` stops with `ERR_PNPM_IGNORED_BUILDS` (esbuild's install script was skipped), but the packages are installed and `tsx`/`vitest` work. Allowing esbuild's build (`onlyBuiltDependencies`) is left to US-H1.8.
