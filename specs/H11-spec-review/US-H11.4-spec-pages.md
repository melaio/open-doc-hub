---
id: US-H11.4
title: Spec, story and design pages
fr: FR-H11.2
persona: USER
priority: M
status: done
after: [US-H11.3]
touches: [apps/server/src/specs, apps/server/src/routes/specs.ts, apps/server/src/auth/roles.ts, apps/server/test/spec-pages.test.ts, apps/server/test/roles.test.ts, apps/web/src/specs, apps/web/src/portal/markdown.ts, apps/web/src/App.tsx, apps/server/src/routes/markdown.ts, apps/web/vite.config.ts, packages/specs/src/index.ts]
---
# US-H11.4 — Spec, story and design pages

> [H11](spec.md) · **FR-H11.2 Spec explorer**

## User story

As an approver, I want to read a whole spec in the hub, so that I understand it without opening each Markdown file on the forge.

## Acceptance criteria

- [x] **AC1** SCR-SPEC-DETAIL (API-SPEC-GET) shows the goal, Done when, the requirements with their stories, non-functional requirements, Out of scope and Decisions. It has a Design tab only when the folder holds `design.md`.
- [x] **AC2** SCR-SPEC-STORY shows the status, priority, each criterion ticked or not, the stories it waits for, and the report when there is one.
- [x] **AC3** A relative link to a `.md` file under `specs/` opens in the hub on the same branch; any other Markdown file there opens on SCR-SPEC-DOC. A link to another file of the repository opens on the forge.
- [x] **AC4** In Decisions, an answer that starts with `Assumed:` is labelled Assumed.
- [x] **AC5** HTML, scripts, event handlers and `javascript:` links in a file never run.
- [x] **AC6** Mermaid diagrams are drawn as in guides. An image is shown as a link, so opening a page contacts no other host.
- [x] **AC7** A path outside `specs/`, or a file missing on the branch, answers 404 and never reads another file.

## Implementation notes

- Port of `server/repos/spec.go` and the Spec, Story and Doc screens in `melaio-spec-server`. Render with the portal's `react-markdown` set-up, not `markdown-it`.
- The page's address follows the file's path, so relative links resolve by themselves.
- D2 diagrams stay as code.

## Required tests

Seam: the hub's HTTP API and the spec screens — `pnpm --filter @beepost-hub/server test` and `pnpm --filter @beepost-hub/web test`

- `apps/server/test/spec-pages.test.ts` (AC1, AC2, AC7), `apps/server/test/roles.test.ts` (access)
- `apps/web/src/specs/SpecPages.test.tsx` (AC1–AC6)
