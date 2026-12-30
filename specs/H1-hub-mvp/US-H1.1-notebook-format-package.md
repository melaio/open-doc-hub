---
id: US-H1.1
title: Notebook format package
fr: FR-H1.1
persona: DEV
priority: M
status: done
after: []
touches: [packages/format, package.json, pnpm-workspace.yaml, .gitignore]
---
# US-H1.1 — Notebook format package

> [H1](spec.md) · **FR-H1.1 Notebooks and storage** — `packages/format` reads, validates and edits `melaio.notebook` v1 files exactly as Melaio does.

## User story

As a hub developer, I want one package that validates and edits notebooks the way Melaio does, so that the server, the web UI and the CLI never produce a file Melaio would read differently.

## Acceptance criteria

- [x] **AC1** A zod schema `notebookSchema` accepts every notebook in a fixture set exported from Melaio and returns the same object as Melaio's `readNotebook` for each.
- [x] **AC2** It rejects with the same message as `readNotebook`: wrong `format`/`version`, unknown `kind`, empty `name`, missing `cells`, more than 200 cells, an unknown cell kind, zero or two `beepost` cells, and a `beepost` cell whose `variant` differs from `kind`.
- [x] **AC3** `editBeepostData(text, edit)` changes only the `beepost` cell's `data`: for each fixture, the bytes before and after that cell are identical to the input, and the result equals Melaio's `editBeepostDataInNotebookText` on the same input.
- [x] **AC4** `editDoc`, `editName` and `writeCase` give byte-identical output to Melaio's `editDocInNotebookText`, `editNotebookName` and `writeCaseInNotebookText` on the fixtures.
- [x] **AC5** When the text-preserving path cannot apply, the fallback writes `JSON.stringify(nb, null, 2) + "\n"`, as Melaio does.
- [x] **AC6** `envForFile(data)` empties every secret value in `vars` and in each profile's `vars`, keeps `secret: true`, and keeps all other fields unchanged.
- [x] **AC7** Item ids are `repo:<file>` (path relative to the collection root, `/` separators), and a flow's request references resolve with them.

## Implementation notes

- Port `melaio-one/frontend/src/lib/beequest/notebook.ts`, plus the parts of `model.ts` (`envOf`, `KV`) and `docdoc.ts` it needs. Keep the function bodies close to the original so a diff against Melaio stays readable.
- Fixtures: copy a request, a flow and an env notebook (one with profiles and secrets) from a Melaio workspace into `packages/format/test/fixtures/`.
- No runtime dependency beyond zod.

## Required tests

- `packages/format/test/schema.test.ts` (AC1, AC2, AC7)
- `packages/format/test/edit.test.ts` (AC3, AC4, AC5) — golden files compared byte for byte
- `packages/format/test/env.test.ts` (AC6)
