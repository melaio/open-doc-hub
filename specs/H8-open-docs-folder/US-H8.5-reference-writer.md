---
id: US-H8.5
title: Reference writer in packages/odf
fr: FR-H8.2
persona: DEV
priority: M
status: done
after: [US-H8.4]
touches: [packages/odf/src/write.ts, packages/odf/src/index.ts, packages/odf/test/conformance.test.ts, packages/odf/test/write.test.ts, packages/odf/src/read.ts, packages/odf/src/links.ts]
---
# US-H8.5 — Reference writer in packages/odf

> [H8](spec.md) · **FR-H8.2 Reference implementation** — edits that keep the file as its author wrote it.

## User story

As a hub developer, I want the package to make the edits an editor needs the ODF way, so that a page saved in the hub stays byte-identical outside what was changed and reads the same in every ODF tool.

## Acceptance criteria

- [x] **AC1** `setFrontmatter(text, patch)` gives each writer case's exact expected bytes: changed keys only, unknown keys, comments and the body unchanged; a page without frontmatter gets a block only when a key is set.
- [x] **AC2** `newPagePath(tree, folder, title)` and `newFolderPath(tree, parent, title)` give the expected paths; a new folder gets an `index.md` page, never `_group.md`.
- [x] **AC3** `assetPath(tree, pagePath, fileName)` gives `assets/<name>` next to the page, with `-2`, `-3` when the name is taken.
- [x] **AC4** Reading the output of every writer case with `readFolder` gives the case's expected tree.

## Implementation notes

- Writers never reformat YAML they did not change; set keys are appended in the standard's key order.

## Required tests

- `packages/odf/test/conformance.test.ts` (AC1–AC4)
- `packages/odf/test/write.test.ts` (AC1 edge cases)
