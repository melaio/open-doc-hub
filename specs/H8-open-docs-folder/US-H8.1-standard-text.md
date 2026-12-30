---
id: US-H8.1
title: Write the ODF v1 standard text
fr: FR-H8.1
persona: DEV
priority: M
status: done
after: []
touches: [standard/odf/v1.md, standard/odf/README.md, README.md, packages/odf/package.json, packages/odf/tsconfig.json, packages/odf/test/standard.test.ts, pnpm-lock.yaml]
---
# US-H8.1 — Write the ODF v1 standard text

> [H8](spec.md) · **FR-H8.1 The standard** — one document any tool can implement from.

## User story

As a developer of a docs tool, I want one short, normative document that says how a folder of docs is read and written, so that my tool shows a folder exactly as every other ODF tool does.

## Acceptance criteria

- [x] **AC1** `standard/odf/v1.md` defines, with MUST/SHOULD wording, items (Markdown pages, OpenAPI and notebook documents, assets), ignored entries (dot entries, `node_modules`, `ignore` globs) and the optional `odf.json` manifest.
- [x] **AC2** It defines the title rule (frontmatter `title`, then first `# ` heading, then the humanized file name; OpenAPI `info.title`; notebook name) and the order rule (frontmatter `order`, then number prefix `01-`, `2_`, `10 `, then title, natural order).
- [x] **AC3** It defines the folder page (`index.md`, else `README.md`, case-insensitive), folder title and order from that page or the folder name, and `_group.md` as a deprecated read-only alias.
- [x] **AC4** It defines the slug (frontmatter `slug`, else the name without prefix and extension, diacritics folded, lower-case, `-` separated, made unique in its folder with `-2`, `-3`) with worked examples including `Hướng dẫn/` and `Getting Started.md`.
- [x] **AC5** It defines relative page links (`../setup.md#install`), `api:METHOD /path` links, relative asset paths that must stay inside the folder, and where writers put new assets (`assets/` next to the page).
- [x] **AC6** It lists the standard frontmatter keys with types, says unknown keys are kept by writers, and that tool state lives in `.<tool>/`; no rule names Melaio, Beepost or the hub except as an example.

## Implementation notes

- Keep it under 2 500 words; every rule links to at least one conformance case of US-H8.3.
- `standard/odf/README.md` says what ODF is, its version and how to run the fixtures; the repo README links it.

## Required tests

- `packages/odf/test/standard.test.ts`: every conformance case named in `v1.md` exists, and every case is named in `v1.md` (AC1–AC6 stay in step with US-H8.3).

## Decisions

- 2026-12-17 · US-H8.1's required test (packages/odf/test/standard.test.ts) checks that every conformance case named in v1.md exists. Those case folders are US-H8.3's deliverable, and US-H8.3 comes after US-H8.1, so the test can't fully pass in this story as written. How should I handle it? → Existence check waits for H8.3
