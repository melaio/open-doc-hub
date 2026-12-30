# Specs — spec-driven development

Each spec folder is one deliverable; each user story is **one file**. The story file is the source
of truth: content, status and dependencies live in it. Same format as Melaio's own specs
(`melaio-one/specs/README.md`).

```
specs/
  README.md                 # this file
  H1-hub-mvp/
    spec.md                 # goal, done-when, FR → stories, NFR
    US-H1.1-….md            # one story per file
    reports/US-H1.1.md      # written by whoever finishes the story
```

## Story file

Frontmatter (flat YAML, each key once): `id`, `title`, `fr`, `persona` (USER · ADMIN · DEV),
`priority` (M · S · C), `status` (todo · doing · built · review · done · blocked; `built` = coded and through the quick gate, waiting for Verify, never counted as done), `after` (story ids),
`touches` (paths), optional `note`. Sections: `## User story`, `## Acceptance criteria`
(`- [ ] **AC1** …`), `## Implementation notes`, `## Required tests`.

- File name: `<id>-<slug>.md`. Refer to an AC from outside as `US-H1.2/AC1` (tests, reports, commits).
- Tick `[x]` an AC **only** with evidence (a test, a command and its output) recorded in the story's report.
- Name the `SCR-…` / `API-…` correlation IDs (see AGENTS.md) whenever a story talks about a screen or an endpoint.

## Spec file (`spec.md`)

Frontmatter: `id`, `title`, `status` (draft · approved), `after`, optional `owner`. Sections: goal,
`**Done when:**`, `## Functional requirements` (FR → stories), `## Non-functional requirements`,
`## Out of scope`, `## Decisions` (`- YYYY-MM-DD · Question? → Answer.`, newest last).

A `draft` spec is not built; once `approved`, the next story is the `doing` one, else the first
`todo` whose `after` are all `done`.

## Report (`reports/<id>.md`)

What changed (files), how each AC was verified (test name or command + output), what was left
out and why, follow-ups.

## Rules a draft must keep

- One new folder `specs/<id>-<slug>/` whose id no other spec folder uses.
- `spec.md`: frontmatter id equal to the folder's id; a title; an `## Out of scope` section with at
  least one line; at most 1100 words.
- 1 to 8 stories, each a `US-<id>.<n>-<slug>.md` file.
- Each story has at least one unticked acceptance criterion of at least three words.
- `after` may name only an earlier story of the same draft.
- A drafted story has status `todo`.
