---
id: H16
title: Reading blocks — callouts, foldable sections, code tabs, previous and next, llms-full.txt
status: approved
after: [H2, H5, H7]
owner: duke
---
# H16 — Reading blocks: callouts, foldable sections, code tabs, previous and next, llms-full.txt

Give guides the reading aids that readers know from GitBook, written in Markdown that still reads well on GitHub and in any editor. Today a `> [!NOTE]` shows as a plain quote with its marker, a `<details>` loses its fold and its title, variants of one command stand one below the other, a page ends without a way to the next one, and an AI tool has to fetch a site page by page.

**Done when:** a visitor of a public site reads a page with a warning box, unfolds a section, picks `pnpm` once and sees it on the next page too, reaches that page with Next, and one request to `/<site>/llms-full.txt` gives the text of every public page and of no other.

The behaviour is in [UC-005](../../docs/domain/UC-005-read-a-guide.md) and [UC-006](../../docs/domain/UC-006-take-a-whole-site-as-text.md); the technical design is in [design.md](design.md).

## Non-functional requirements

- **Same everywhere:** SCR-GUIDE-DETAIL, SCR-PUBLIC-DOCS and the preview of SCR-MANAGE-CONTENT show a guide's blocks the same way.
- **Safe HTML:** only `<details>`, its `open` and `<summary>` are read; all other raw HTML is still dropped.
- **Files untouched:** nothing is rewritten in a page's Markdown, its `.md` view or its git repository.
- **Accessible:** folds and tabs work with the keyboard, and a callout's type is said in words, not by colour alone.
- **Correlation IDs:** the new endpoint has an ID and a row in `ACCESS` and in `roles.test.ts`.

## Items

- [H16.1](H16.1-callouts.md) Callouts
- [H16.2](H16.2-foldable-sections.md) Foldable sections
- [H16.3](H16.3-code-tabs.md) Code tabs
- [H16.4](H16.4-previous-and-next-page.md) Previous and next page
- [H16.5](H16.5-llms-full-txt-of-a-public-site.md) llms-full.txt of a public site

## Out of scope

- GitBook's `{% hint %}` and `{% tabs %}` syntax, and importing a GitBook space.
- Tabs around anything other than code blocks, and MDX or custom components.
- Cards, steps, columns, math, reusable content and variables.
- Buttons in the editor that insert these blocks.
- The blocks in notebooks, comments and API descriptions.
- Previous and next on API Reference pages.
- `llms-full.txt` for signed-in readers: they have `/llms.txt` and MCP.
- The server's HTML of a public page (US-H12.2), which must show the same blocks when it is built.

## Decisions

- 2026-12-30 · Which GitBook features come first? → Callouts, foldable sections, code tabs, previous and next, and `llms-full.txt`; then H12.
- 2026-12-30 · Which later ones are wanted? → After H12: MCP for public docs and page history. Change requests wait for a team that needs review. AI answers aren't planned now, and a WYSIWYG editor is dropped.
- 2026-12-30 · GitBook's syntax or GitHub's? → GitHub's for callouts and foldable sections: the docs live in git, where `{% hint %}` shows as raw text.
- 2026-12-30 · Do tabs break H7's rule of no custom components? → Assumed: no; a tab is a label after a code block's language, and a reader without support shows ordinary code blocks.
- 2026-12-30 · Where is the reader's tab kept? → Assumed: in their browser, as the theme is.
- 2026-12-30 · How large may `llms-full.txt` be? → Assumed: 5 MB of whole pages, then the addresses of the others.
- 2026-12-30 · Before or after H12? → Before: US-H12.2 renders the same Markdown on the server, so the blocks are settled first.
- 2026-12-30 · Is a WYSIWYG editor still dropped? → No: US-H7.2 now uses the block editor of Melaio's Docs space, on the same Markdown files. When the portal draws callouts and foldable sections, take them out of `NOT_DRAWN` in `apps/web/scripts/port-docs-editor.mjs` so the editor offers them.
- 2026-12-30 · Approved by MACALLAN-BE-Duke
