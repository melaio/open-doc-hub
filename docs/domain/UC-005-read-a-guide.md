---
id: UC-005
name: Read a guide
scope: [apps/web/src/portal/markdown.ts, apps/web/src/portal/code, apps/web/src/portal/PageNav.tsx, packages/format/src/anchor.ts]
serves: [BR-004]
---
# UC-005 — Read a guide

## Intent
- Actor: Reader
- Trigger: they open a guide in the portal or on a public site
- Goal: see what matters, only the variant they use, and the way to the next page

## Main flow
1. (proposed) The reader opens a guide and sees each callout as a box that names its type: Note, Tip, Important, Warning or Caution.
2. (proposed) They unfold a section to read what is in it.
3. (proposed) They pick a tab of a code box and see and copy that variant.
4. (proposed) At the end of the page they go to the previous or the next page of the sidebar.

## Alternative flows
2a. (proposed) A link to a heading, or a comment's notification, leads into a folded section: it unfolds and the passage is shown.
3a. (proposed) Another code box, on this page or the next ones, has a tab with the label they picked: it shows that tab.
4a. (proposed) The page is the first or the last of the sidebar: only the other link shows.

## Exceptions
E1. (proposed) A quote starts with a type the hub doesn't know: it shows as an ordinary quote, as it is written.
E2. (proposed) A foldable section is never closed: its content shows unfolded and no text is lost.
E3. (proposed) A labelled code block has no other one next to it: it shows as an ordinary code box with the label as its title.

## Postconditions
- The page's Markdown file is unchanged.

## Business rules
- **RULE-01** (proposed) The portal, the public site and the editor's preview show the blocks of a guide the same way.
- **RULE-02** (proposed) Of the raw HTML in a guide, only a foldable section and its title are shown; everything else is dropped.
- **RULE-03** (proposed) Previous and next lead only to pages the reader may read, in the order of the sidebar they see.
- **RULE-04** (proposed) The marker of a known callout type is never shown as text on the page, in a search result or in the page's description.

## Acceptance criteria
- **AC1** (proposed) (main, RULE-01) **Given** a guide with one callout of each of the five types **When** it is opened in the portal, on the public site and in the editor's preview **Then** each shows a box with the type's name and its Markdown, links and lists included
- **AC2** (proposed) (E1) **Given** a quote that starts with [!DANGER] **When** the page is opened **Then** it shows as an ordinary quote with that text
- **AC3** (proposed) (RULE-04) **Given** a public guide that starts with a warning callout **When** it is found by search and its description is read **Then** neither holds [!WARNING], and a comment on a passage of the callout still finds it
- **AC4** (proposed) (main) **Given** a details block with a summary and Markdown in it **When** the page is opened **Then** it is folded under its title and unfolds by mouse and keyboard, and one written with open starts unfolded
- **AC5** (proposed) (RULE-02) **Given** a details block with an onclick attribute, a script and an iframe in it **When** the page is opened **Then** the section shows without any of the three
- **AC6** (proposed) (2a) **Given** a heading and a commented passage inside a folded section **When** the reader opens a link to the heading, from On this page or another page, or the comment's notification **Then** the section unfolds and the heading or passage is in view
- **AC7** (proposed) (E2) **Given** a details block with no closing tag **When** the page is opened **Then** its title and content show unfolded
- **AC8** (proposed) (main) **Given** two code blocks in a row labelled npm and pnpm **When** the reader picks pnpm by mouse or arrow keys **Then** one box shows the pnpm code and Copy copies that code
- **AC9** (proposed) (3a) **Given** the reader picked pnpm **When** they look at another box with a PNPM tab, open the next page or reload **Then** it shows pnpm, and a box without that label shows its first tab
- **AC10** (proposed) (E3) **Given** a code block labelled npm with text after it **When** the page is opened **Then** it shows as one code box titled npm, without tabs
- **AC11** (proposed) (main) **Given** a page in the middle of the sidebar **When** the reader reaches its end **Then** Previous and Next name the pages before and after it, a folder's own page coming before the pages in it, and open them
- **AC12** (proposed) (4a) **Given** the first and the last page of the sidebar **When** each is opened **Then** the first has only Next and the last only Previous; a page that isn't in the sidebar has neither
- **AC13** (proposed) (RULE-03) **Given** a public site with a private page between two public ones, in two languages **When** a visitor follows Next **Then** it skips the private page and never leaves the language they read
