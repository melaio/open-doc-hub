---
id: US-H8.2
title: JSON Schemas for the manifest, the frontmatter and the tree
fr: FR-H8.1
persona: DEV
priority: M
status: done
after: [US-H8.1]
touches: [standard/odf/schema/odf.schema.json, standard/odf/schema/frontmatter.schema.json, standard/odf/schema/tree.schema.json, packages/odf/test/schema.test.ts, packages/odf/package.json, pnpm-lock.yaml]
---
# US-H8.2 — JSON Schemas for the manifest, the frontmatter and the tree

> [H8](spec.md) · **FR-H8.1 The standard** — the shapes a tool can validate without reading prose.

## User story

As a developer of a docs tool, I want JSON Schemas for what ODF reads and produces, so that my tool and my editor validate them the same way.

## Acceptance criteria

- [x] **AC1** `odf.schema.json` (draft 2020-12) accepts `{"odf": 1}` and a manifest with `title`, `root` and `ignore`, and rejects `odf: 2` and a `root` with `..`.
- [x] **AC2** `frontmatter.schema.json` types `title`, `order`, `slug`, `description`, `tags`, `hidden` and allows any other key.
- [x] **AC3** `tree.schema.json` describes the reader's output: `odf: 1` and nodes with `kind` (`page`, `folder`, `openapi`, `notebook`), `path`, `slug`, `title`, `order`, optional `page` for a folder, and `children`.
- [x] **AC4** Every `expected.json` of the conformance cases validates against `tree.schema.json`, and every fixture manifest against `odf.schema.json`.

## Implementation notes

- Each schema's `$id` is its file name relative to `standard/odf/schema/`, under no Melaio or hub domain.

## Required tests

- `packages/odf/test/schema.test.ts` (AC1–AC4)

## Decisions

- 2026-12-17 · US-H8.2/AC4 checks every `expected.json` and fixture manifest, but `standard/odf/conformance/` doesn't exist yet: US-H8.3 creates it, after this story. How should I handle AC4? → Guarded check, tick AC4
