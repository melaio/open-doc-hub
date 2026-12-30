---
id: US-H4.4
title: Collection, request, flow and env notebook tools
fr: FR-H4.3
persona: DEV
priority: M
status: done
after: [US-H4.2]
touches: [apps/server/src/mcp/tools/notebooks.ts, packages/format/src/notebook.ts, apps/server/test/mcp-notebooks.test.ts, apps/server/src/app.ts]
---
# US-H4.4 — Collection, request, flow and env notebook tools

> [H4](spec.md) · **FR-H4.3 Writing** — the AI writes runnable requests and flows.

## User story

As a developer, I want my assistant to create requests, flows and envs in our collections, so that I can describe a test in words and get a notebook the team can run.

## Acceptance criteria

- [x] **AC1** `create_collection` (API-COLLECTION-CREATE) creates a collection in the token's workspace with the name rules of `checkName`.
- [x] **AC2** `create_notebook` (API-NOTEBOOK-SAVE) takes a path, kind (`request`, `flow`, `env`) and the notebook JSON, validates it with `notebookSchema`, and fails with the validation message when it is invalid or the path exists.
- [x] **AC3** `update_notebook` (API-NOTEBOOK-SAVE) replaces a notebook given its `version`; a stale version returns the current version and writes nothing.
- [x] **AC4** In an env notebook the AI can declare a variable secret (`secret: true`, value `""`); a non-empty value on a secret variable is refused, and a secret already set keeps its stored value after the save.
- [x] **AC5** A notebook written by the tool opens unchanged in the web UI and in Melaio, and `beepost run` runs it (H1 compatibility).

## Implementation notes

- A flow refers to requests by notebook path; a missing one is reported by the runner, not refused at save, as in H1.

## Required tests

- `apps/server/test/mcp-notebooks.test.ts` (AC1–AC5)
