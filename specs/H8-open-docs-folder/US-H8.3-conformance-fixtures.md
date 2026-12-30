---
id: US-H8.3
title: Conformance cases any language can run
fr: FR-H8.1
persona: DEV
priority: M
status: done
after: [US-H8.1]
touches: [standard/odf/conformance, standard/odf/README.md, packages/odf/test/conformance.test.ts]
---
# US-H8.3 — Conformance cases any language can run

> [H8](spec.md) · **FR-H8.1 The standard** — "conforms" means "passes these".

## User story

As a developer of a docs tool in any language, I want a set of folders with the tree each one must read to, so that I prove my tool conforms by running them in my own tests.

## Acceptance criteria

- [x] **AC1** Each case is `standard/odf/conformance/<nn-name>/input/` plus `expected.json`; no case needs a build step or Node to read.
- [x] **AC2** The cases cover at least: H1 titles, number prefixes, `index.md` and `README.md` folder pages, a folder with only an OpenAPI file and a notebook, `_group.md` legacy, non-ASCII and spaced names, slug collisions, dot entries and `node_modules` ignored, `odf.json` with `root` and `ignore`, and an H2-style guides folder.
- [x] **AC3** Link cases list, per page, each relative link and `api:` link with the target it must resolve to (or `null` when it leaves the folder or is missing) in `expected.json`.
- [x] **AC4** Writer cases give an input file, an edit (set `title`, set `order`, new page, new folder, new asset) and the exact expected output bytes or path.

## Implementation notes

- Fixture file names may contain non-ASCII; store them NFC and say so in `standard/odf/README.md`.

## Required tests

- `packages/odf/test/conformance.test.ts` runs every case (with US-H8.4 and US-H8.5)
