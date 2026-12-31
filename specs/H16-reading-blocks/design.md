# H16 — Design

## Data model

No change. The reader's tab choice is kept in the browser (localStorage), as the theme is.

## Syntax

- Callout: a quote whose first line is only `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]`, in any letter case.
- Foldable section: `<details>` or `<details open>` with a `<summary>`, a blank line, Markdown, a blank line, `</details>`.
- Code tab: `tab="npm"` after the language of a fence. Two or more such fences with only blank lines between them are one box.

## Rendering

- The blocks are made in the remark plugin `guideMarkdown` (`apps/web/src/portal/markdown.ts`), which all three screens already use. It turns the nodes into elements before `skipHtml` drops raw HTML, so no HTML parser is added.
- The code box of `portal/code/CodeBlock.tsx` gets the tabs. Every tab's code stays in the DOM, hidden, so comments find their passage.
- `plainOf` (`packages/format/src/anchor.ts`) leaves out a callout's marker; search, comment anchors and a page's description all read through it.

## Previous and next

- The order is the sidebar's: for a site with languages, `spacesOf(...).side`; else the whole tree. A folder's own page comes before its children.
- Both screens already have this tree, filtered to what the reader may read, so there is no new endpoint.

## API/IPC

- API-PUBLIC-LLMS-FULL, `GET /<site>/llms-full.txt`, rewritten by `publicSiteUrl` to `/api/public/:site/llms-full.txt`: `text/plain`, under the public site's rate limit. An old site slug answers 301, as API-PUBLIC-LLMS does.
- Each page is its public URL, then the Markdown of its `.md` view, in the order of `llms.txt`.

## Error codes

- 404 for a site that doesn't exist or has nothing public; 429 over the rate limit. Both are those of API-PUBLIC-LLMS.

## Technical decisions

- Why GitHub's callouts and not GitBook's? → The docs live in git: GitHub shows `{% hint %}` as raw text.
- Why a label after the language for tabs? → It adds no component: a reader without support shows ordinary code blocks one below the other.
- Why before US-H12.2? → That story renders the same Markdown on the server; with the blocks settled first it is written once.

## Risks

- Existing comment anchors were made with the marker in the text around them. Their quote should still be found; a test in `packages/format` covers one next to a callout.
- A large site makes a large file: it stops at 5 MB and lists the pages left.
