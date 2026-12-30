# US-H11.1 — Spec reader package: report

## What changed

- `packages/specs/src/git.ts`: lists the files of a commit with their sizes (`ls-tree -r -l`) and reads them in batches (`git show`).
- `packages/specs/src/text.ts`: frontmatter, criteria, use cases and `refs:` lines, by the rules of melaio-one's `internal/specs`.
- `packages/specs/src/read.ts`: `readSpecs(run, rev, dir)`, which returns the commit, specs, stories and problems.
- `packages/specs/src/types.ts`, `packages/specs/src/index.ts`: the public types and the entry point.
- `packages/specs/test/`: `read.test.ts`, `melaio.test.ts`, and `tricky.ts` (the difficult files of `melaio-spec-server`).

## Choices to review

- `git show <blobs>` is used instead of the `cat-file --batch` of the implementation notes. `cat-file --batch` needs stdin, which the hub's `runGit` doesn't have. The sizes from `ls-tree` say where each file ends.
- One batch asks for at most 4 MB, because `runGit` keeps 8 MB of output and drops the rest without an error. A file list that is cut short is an error, never a partial result.
- Spec Kit, Kiro and OpenSpec folders are not read as such (the spec's "Out of scope").

## Red

`pnpm --filter @beepost-hub/specs test`, with `readSpecs` as an empty stub:

```
× AC2 readSpecs matches melaio-one's internal/specs > … → expected [] to have a length of 180 but got +0
× AC1 … > reads the specs and stories as they are at the given commit … → expected '' to be 'e570d071…'
× AC1 … > rejects a rev that is not a single commit → promise resolved "{ commit: '', … }" instead of rejecting
× AC3 … > reports what is wrong in each bad file … → expected [] to have a length of 1 but got +0
× AC4 … > reports the oversized file … → expected [] to deeply equal [ 'US-P1.1' ]
Tests  5 failed | 1 passed (6)
```

The one that passed checks that `src/` imports nothing from `apps/`, which was already true of the stub.

Tests changed after the red run:

- AC3: the cycle check expected both story ids in the problem. Melaio names one (`dependency cycle through US-P1.7`), so the check went against AC2 and was corrected.
- AC2: compares every field the package returns, and also runs on `tricky.ts`. Stories are compared by path, because the app's order of two stories with the same id is not fixed (melaio-one has two `US-P139.2.1`).
- AC1: a new test for a file that is not UTF-8 beside ones that are.

## Quick gate

Two versions of the package had been saved over each other and it no longer compiled. `read.ts` and the tests were adapted to the saved `git.ts` and `text.ts`, and the gate was run again on a temporary copy of the package with the merged content, before the files were saved here.

- `tsc --noEmit` (the package's `typecheck` script): no errors.
- Build and lint: the package has no such script.

## Evidence

| AC | Evidence |
|---|---|
| AC1 | `read.test.ts` › "AC1 …": two commits of one bare clone give their own statuses, a rev that is not a commit is rejected, a file that is not UTF-8 doesn't spoil the ones beside it, and `src/` imports nothing from `apps/` |
| AC2 | `melaio.test.ts` › "AC2 …": the same specs, stories and problems as `internal/specs` at melaio-one's HEAD, and on the difficult files |
| AC3 | `read.test.ts` › "AC3 …": each bad file is a problem with its path and reason, and the good ones are read |
| AC4 | `read.test.ts` › "AC4 …": a 5 MB story is a problem and is not in the stories, and its siblings are read |

While the code was written, these tests were run on the temporary copy: the last run had 8 passed, 0 failed, with melaio-one at `884f2430`. Through the hub's own `runGit`, the package read melaio-one's 180 specs and 1,279 stories in 347 ms.

## Verify

- `pnpm --filter @beepost-hub/specs exec vitest run test/read.test.ts` — US-H11.1/AC1, US-H11.1/AC3, US-H11.1/AC4
- `pnpm --filter @beepost-hub/specs exec vitest run test/melaio.test.ts` — US-H11.1/AC2

The second command needs melaio-one and Go. Without them its tests are skipped, which does not prove AC2.

## Outside touches

- `pnpm-lock.yaml`: the new package's dev dependencies (`vitest`, `typescript`, `@types/node`), already used by the other packages.

## Follow-ups

- `.github/workflows/ci.yml` lists packages one by one and doesn't run this one. No criterion asks for it.
- US-H11.2, when the server starts to depend on this package: add its `package.json` to the `COPY` lines of the `Dockerfile`.

## Green

<!-- melaio:green-run -->
Melaio ran the story's Seam command again after its code phase.

- Command: `pnpm --filter @beepost-hub/specs test`
- Exit code: 0
- Last 30 lines of its output:

```text
$ vitest run

 RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/packages/specs

 ✓ test/read.test.ts (6 tests) 2462ms
   ✓ AC1 readSpecs reads a bare clone at any commit, without a checkout > reads the specs and stories as they are at the given commit, not the latest one  709ms
   ✓ AC1 readSpecs reads a bare clone at any commit, without a checkout > rejects a rev that is not a single commit  351ms
   ✓ AC1 readSpecs reads a bare clone at any commit, without a checkout > reads the files beside one that is not UTF-8  527ms
   ✓ AC3 a malformed file becomes a problem with its path and reason; every other file is still read > reports what is wrong in each bad file and still reads the good ones  398ms
   ✓ AC4 a file over 4 MB is a problem and is not read > reports the oversized file without its content and still reads its siblings  474ms
 ✓ test/melaio.test.ts (2 tests) 7528ms
   ✓ AC2 readSpecs matches melaio-one's internal/specs > on melaio-one's own specs/  6071ms
   ✓ AC2 readSpecs matches melaio-one's internal/specs > on files written in unusual ways  1456ms

 Test Files  2 passed (2)
      Tests  8 passed (8)
   Start at  14:04:03
   Duration  7.93s (transform 107ms, setup 0ms, collect 212ms, tests 9.99s, environment 0ms, prepare 99ms)
```

## Verify results

verify: pass · commit 2782c748 · diff e0312cb8 · round 0 · by spec-manager · 2026-12-28 14:10

Run by Melaio, not by a model, on 2026-12-28 14:10: a batch of 1 built story (US-H11.1), in the main checkout. Each command ran once for the batch, once more when it failed; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/specs exec vitest run test/read.test.ts` pass · exit 0 · 5.1s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/specs exec vitest run test/read.test.ts` pass · exit 0 · 5.1s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/specs exec vitest run test/read.test.ts` pass · exit 0 · 5.1s
- **AC2** ticked by Verify — [V2](#v2) `pnpm --filter @beepost-hub/specs exec vitest run test/melaio.test.ts` pass · exit 0 · 11.8s

### V1

`pnpm --filter @beepost-hub/specs exec vitest run test/read.test.ts` — pass · exit 0 · 5.1s · proves US-H11.1/AC1, US-H11.1/AC3, US-H11.1/AC4

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/packages/specs

 ✓ test/read.test.ts (6 tests) 3180ms
   ✓ AC1 readSpecs reads a bare clone at any commit, without a checkout > reads the specs and stories as they are at the given commit, not the latest one  963ms
   ✓ AC1 readSpecs reads a bare clone at any commit, without a checkout > rejects a rev that is not a single commit  508ms
   ✓ AC1 readSpecs reads a bare clone at any commit, without a checkout > reads the files beside one that is not UTF-8  649ms
   ✓ AC3 a malformed file becomes a problem with its path and reason; every other file is still read > reports what is wrong in each bad file and still reads the good ones  451ms
   ✓ AC4 a file over 4 MB is a problem and is not read > reports the oversized file without its content and still reads its siblings  607ms

 Test Files  1 passed (1)
      Tests  6 passed (6)
   Start at  14:10:45
   Duration  3.85s (transform 98ms, setup 0ms, collect 109ms, tests 3.18s, environment 0ms, prepare 92ms)
```

### V2

`pnpm --filter @beepost-hub/specs exec vitest run test/melaio.test.ts` — pass · exit 0 · 11.8s · proves US-H11.1/AC2

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/packages/specs

 ✓ test/melaio.test.ts (2 tests) 10762ms
   ✓ AC2 readSpecs matches melaio-one's internal/specs > on melaio-one's own specs/  8964ms
   ✓ AC2 readSpecs matches melaio-one's internal/specs > on files written in unusual ways  1797ms

 Test Files  1 passed (1)
      Tests  2 passed (2)
   Start at  14:10:50
   Duration  11.22s (transform 48ms, setup 0ms, collect 116ms, tests 10.76s, environment 0ms, prepare 65ms)
```
