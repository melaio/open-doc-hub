# Open Docs Folder (ODF)

ODF is an open standard for a plain folder of docs: which files are pages, what their titles, order and URLs are, how links and images resolve, and how a tool edits them without spoiling the rest. It covers Markdown pages with YAML frontmatter, OpenAPI files and notebooks. Any tool may implement it.

- **Version:** 1
- **Text:** [v1.md](v1.md)
- **License:** MIT, like the rest of this repository

## Conformance fixtures

`v1.md` names the cases that prove each rule. Each one is a folder, `conformance/<nn-name>/`, with an `input/` folder and an `expected.json`. They are files and JSON only, so any language can run them:

1. Read the case's `input/` folder with your tool.
2. Compare the tree with `expected.json`, without the extra keys below. The order of arrays matters; the order of object keys doesn't.
3. Check the extra keys the case has.

The tree is described by [tree.schema.json](schema/tree.schema.json). All paths are relative to the root.

| Extra key | Meaning |
|---|---|
| `links` | the links of a page and their targets |
| `edits`, `after` | the edits a writer makes, and the tree when all are made |
| `refusedManifests` | texts that a reader must refuse as the `odf.json` of this folder |
| `symlinks` | symbolic links to add to a copy of `input/` before reading it |

### Links

`links` maps a page's path to its relative and `api:` links, each with its `href` as written in the page, without angle brackets. External links are not listed. `target` is `null` when the link resolves to nothing, else an object:

| Key | Meaning |
|---|---|
| `kind` | `page`, `folder`, `openapi`, `notebook`, `asset` or `operation` |
| `path` | the target's path; `""` is the root folder; for an operation, its OpenAPI file |
| `heading` | the text of the heading the fragment names; absent when there is none |
| `method`, `endpoint` | for an operation, its method in upper case and its key in `paths` |

### Edits

Cases `16` to `20` are for tools that write; a tool that only reads can skip their `edits`. Make the edits in order, on one copy of `input/`. Then the folder must read as `after`.

| `op` | What it does |
|---|---|
| `set` | sets the keys in `set` on the page or folder `at` |
| `new-page` | adds a page titled `title` to the folder `in` |
| `new-folder` | adds a folder titled `title` to the folder `in` |
| `new-asset` | adds the file `name`, holding `content`, for the page `page` |

`expect` has the result: `files` gives the exact text of every file the edit writes, `path` the path of what it adds, and `link` the link to a new asset. Every other file stays as it was. `"refused": true` means the writer must refuse the edit and write nothing.

Exact bytes need a fixed form where `v1.md` leaves a choice. In these cases:

- a value is written as plain YAML, without quotes;
- a changed key keeps its line and the comment after it;
- added lines end as the file's other lines do; a new file uses LF;
- a new page is its frontmatter block and nothing else.

### Names and bytes

File names in the fixtures may have non-ASCII characters and are stored in Unicode NFC. If your file system returns names in another form, normalise them to NFC before you compare.

Some files have CRLF line ends or a byte order mark on purpose. Copy the fixtures without converting them.

Symbolic links don't survive a checkout on every system, so they are listed in `symlinks`: `path` is where to make the link and `to` is what it points to, relative to the link's folder. The expected result is the same without them.
