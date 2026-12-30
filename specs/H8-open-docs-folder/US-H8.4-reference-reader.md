---
id: US-H8.4
title: Reference reader in packages/odf
fr: FR-H8.2
persona: DEV
priority: M
status: done
after: [US-H8.2, US-H8.3]
touches: [packages/odf/package.json, packages/odf/src/index.ts, packages/odf/src/read.ts, packages/odf/src/frontmatter.ts, packages/odf/src/slug.ts, packages/odf/src/links.ts, packages/odf/test/conformance.test.ts, pnpm-workspace.yaml, packages/odf/src/headings.ts, packages/odf/test/frontmatter.test.ts, packages/odf/test/perf.test.ts, pnpm-lock.yaml, .github/workflows/ci.yml]
---
# US-H8.4 — Reference reader in packages/odf

> [H8](spec.md) · **FR-H8.2 Reference implementation** — the hub reads ODF through one package.

## User story

As a hub developer, I want a package that reads a folder into the ODF tree and resolves its links, so that the hub's guides and any TypeScript tool share one implementation that is proven by the fixtures.

## Acceptance criteria

- [x] **AC1** `readFolder(dir)` returns, for every conformance case, a tree deep-equal to its `expected.json`.
- [x] **AC2** `resolveLink(tree, fromPath, href)` returns every link case's expected target, and `null` for a path that leaves the folder, has a NUL or goes through a symlink out of it.
- [x] **AC3** `parseFrontmatter(text)` reads YAML frontmatter (not only flat `key: value`) and returns the body's start offset; a file with broken frontmatter is still a page, titled by H1 or file name.
- [x] **AC4** A 2 000-page folder reads in under 1 s, checked by a test that CI runs.

## Implementation notes

- No dependency on `apps/server`; YAML through the `yaml` package already in the lockfile if present, else one small dependency.

## Required tests

- `packages/odf/test/conformance.test.ts` (AC1, AC2)
- `packages/odf/test/frontmatter.test.ts` (AC3)
- `packages/odf/test/perf.test.ts` (AC4)

## Decisions

- 2026-12-17 · US-H8.4/AC4 says a 2,000-page folder reads in under 1 s "on the CI runner". This repository has no git remote, so CI can't run yet. On your Mac the test takes 290 ms, and ci.yml now runs it on every push. How should AC4 be handled? → Accept the local time
