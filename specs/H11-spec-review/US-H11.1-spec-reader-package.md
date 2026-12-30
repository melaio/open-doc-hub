---
id: US-H11.1
title: Spec reader package
fr: FR-H11.1
persona: DEV
priority: M
status: done
after: []
touches: [packages/specs, pnpm-lock.yaml]
---
# US-H11.1 — Spec reader package

> [H11](spec.md) · **FR-H11.1 Reading spec repositories**

## User story

As a developer of the hub, I want spec files read by the same rules as Melaio, so that the hub and the app never show two statuses for one file.

## Acceptance criteria

- [x] **AC1** `packages/specs` reads the specs and stories of any commit of a bare git clone, without a checkout, and imports nothing from `apps/`.
- [x] **AC2** On the `specs/` folder of melaio-one, each file's id, title, status, number of criteria, number of ticked criteria and problems equal those of Melaio's `internal/specs` at the same commit.
- [x] **AC3** A malformed file is returned as a problem with its path and reason, and every other file is still read.
- [x] **AC4** A file over 4 MB is a problem and is not read.

## Implementation notes

- Port of `specparse/` in `melaio-spec-server`: `git.go` (tree and `cat-file --batch`), `read.go`, `text.go`. Its difficult test files come along.
- The package takes a function that runs git, so that the hub passes its guarded `runGit` (`apps/server/src/git/run.ts`).
- The comparison test needs melaio-one and Go on the machine: `MELAIO_ONE_DIR`, default `../melaio-one`. Without them it is skipped and says so. It writes nothing to melaio-one.

## Required tests

Seam: the package's `readSpecs` — `pnpm --filter @beepost-hub/specs test`

- `packages/specs/test/read.test.ts` (AC1, AC3, AC4)
- `packages/specs/test/melaio.test.ts` (AC2)
