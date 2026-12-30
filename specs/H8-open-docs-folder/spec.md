---
id: H8
title: Open Docs Folder (ODF) — an open standard for a folder of docs
status: approved
after: [H2]
owner: duke
---
# H8 — Open Docs Folder (ODF): an open standard for a folder of docs

Goal: write down, once and for every tool, how a plain folder of docs is read and written, so that Beepost Hub (TypeScript) and Melaio One (Go) — and any other tool — show the same folder the same way, and no rule is "Melaio's" or "the hub's". ODF v1 covers Markdown pages (YAML frontmatter) and JSON/YAML documents (OpenAPI files, Beepost notebooks) in one model: what is an item, its title, order and slug, what a folder's page is, how links and assets resolve, which frontmatter keys are standard, and where a tool keeps its own state. It ships in this repo as a document, JSON Schemas and conformance fixtures with expected results, plus a TypeScript reference package `packages/odf` that passes them. The hub's guides then follow ODF (H7 is revised to build on it); Melaio One adopts it in its own spec against the same fixtures.

**Done when:** `standard/odf/v1.md` is published with its schemas; every case in `standard/odf/conformance/` has an input folder and an `expected.json` tree; `packages/odf` reads every case to exactly its `expected.json` (titles from frontmatter or H1, number prefixes ordering and dropped from slugs, `README.md`/`index.md` as the folder's page, an OpenAPI file and a notebook listed with their own titles); and a guides folder written for H2 (`_group.md`, frontmatter titles) reads the same as today.

## Functional requirements

### FR-H8.1 The standard
- [US-H8.1](US-H8.1-standard-text.md) (M) — `standard/odf/v1.md`: items, titles, order, slugs, folder pages, links, assets, tool state
- [US-H8.2](US-H8.2-schemas.md) (M) — JSON Schemas for `odf.json`, the frontmatter and the tree
- [US-H8.3](US-H8.3-conformance-fixtures.md) (M) — conformance cases with expected trees, runnable from any language

### FR-H8.2 Reference implementation
- [US-H8.4](US-H8.4-reference-reader.md) (M) — `packages/odf` reads a folder into the ODF tree and resolves links
- [US-H8.5](US-H8.5-reference-writer.md) (M) — `packages/odf` writes by ODF: frontmatter edits, new page and folder names, asset paths

## Non-functional requirements

- **Tool-neutral:** no rule, key, file or folder name in the standard names Melaio, Beepost or the hub; tool-specific names appear only as examples. Existing format names a document carries (`"format": "melaio.notebook"`) are recognised as they are.
- **Plain files:** a folder with no `odf.json`, no frontmatter and any file names is a valid ODF folder; a GitHub-style docs repo reads unmodified.
- **Lossless:** a conforming writer keeps unknown frontmatter keys, the body's bytes and unknown JSON keys unchanged.
- **Versioned:** the manifest and the tree carry `odf: 1`; a breaking change is a new `v2.md`, v1 stays readable.
- **Portable fixtures:** the conformance cases are files and JSON only, so a Go or any other test can run them without Node.
- **License:** the standard and fixtures are MIT like the repo.

## Out of scope

- Melaio One reading or writing ODF (its own spec, against these fixtures).
- The hub's guides switching to `packages/odf` (revised US-H7.3, US-H7.4).
- Who may read a page (the hub's H5 audiences stay in the database, not in ODF).
- MDX, custom components, themes, or how a portal looks.
- A registry, a website or a governance process for the standard.

## Decisions

- 2026-12-15 · Should the docs conventions of H7 be a tool-neutral standard shared by Melaio One and Beepost? → Yes: a separate standard, not tied to Melaio or the hub.
- 2026-12-15 · What is it called? → Open Docs Folder (ODF).
- 2026-12-15 · Where does it live? → In beepost-hub (`standard/odf/`, MIT); Melaio One refers to it.
- 2026-12-15 · What does a folder's page look like? → One default for Markdown and JSON folders alike: `index.md`, else `README.md`, is the folder's page and gives the folder its title (frontmatter, then H1) and `order`; a folder with no page (e.g. only OpenAPI or notebooks) takes title and order from its own name. No settings-only file is needed.
- 2026-12-15 · Is ODF written before H7 is built? → Yes: write ODF first, then revise H7 to read and write by it.
- 2026-12-15 · What about the hub's `_group.md`? → Assumed: read as a deprecated v1 alias for folder title and order when the folder has no page, so H2 folders read as before; writers never create it.
- 2026-12-15 · Which JSON/YAML files are items? → Assumed: OpenAPI 3.x (`openapi` key) as an API reference titled by `info.title`, and notebooks (`"format": "melaio.notebook"`) titled by their name; any other file is an asset.
- 2026-12-15 · Which frontmatter keys are standard? → Assumed: `title`, `order`, `slug`, `description`, `tags`, `hidden`; any other key belongs to a tool, is ignored by readers and kept by writers. `audience` is not defined in v1 because the hub (access groups) and Melaio (reader type) mean different things by it.
- 2026-12-15 · Where does a tool keep its own state? → Assumed: in a dot folder named after the tool (`.melaio/`, `.beepost-hub/`); dot files and folders are never items; a tool lists per-install state in `.git/info/exclude`.
- 2026-12-15 · Where do new assets go? → Assumed: an `assets/` folder next to the page, file name made unique; any relative path in a page is valid when reading.
- 2026-12-15 · How are endpoints linked? → Assumed: `api:METHOD /path` links (today's hub syntax) resolve to the operation in an OpenAPI item of the folder.
- 2026-12-15 · Is a root manifest required? → Assumed: no; `odf.json` is optional and holds `odf`, `title`, `root` (sub-folder) and `ignore` globs.
- 2026-12-17 · Approved by MACALLAN-BE-Duke
