# H13 — Design

## Data model

- `api_tokens.role` gets a fourth value, `reader`. The column is text on SQLite and Postgres, so there is no migration.
- `Role` (`auth/roles.ts`) stays viewer, editor, owner: `reader` is not a workspace role and can never be given to a member. The token's type is `Role | "reader"`.

## API/IPC

- API-TOKEN-CREATE takes `role: "reader"` when the caller reads the workspace: as a member, or through `AudienceStore.readerSight`. API-TOKEN-LIST answers it.
- `accessControl` (`auth/hook.ts`): for a `reader` token `req.sight` is always the audiences' sight, never `ALL`, even when the user is a member or an org admin.
- A `reader` token calls only this list, with GET; anything else is 403: API-AUTH-ME, API-WORKSPACE-LIST, API-BRAND-GET, API-GUIDE-TREE, API-GUIDE-GET, API-GUIDE-ENDPOINTS, API-GUIDE-LINKS, API-GUIDE-ASSET, API-APIREF-LIST, API-APIREF-GET, API-APIREF-SPEC, API-PAGE-MARKDOWN, API-LLMS-TXT, API-SEARCH-QUERY. API-MCP-ENDPOINT is allowed with POST.
- `ToolContext` gets the caller's `sight`. The tools use what the routes use: `visibleGuides` for `guide_tree`, `checkGuide` for `read_guide`, `visibleOps`/`apiKeep` for the two API tools, `docsIn` for `search`.
- The routes that skip the audiences when `who.token` is set (API-APIREF-LIST, API-SEARCH-QUERY, API-LLMS-TXT, API-WORKSPACE-LIST) skip them for member tokens only.

## Error codes

- 404 `not found`: a page that is missing or hidden, or a workspace that shares nothing with the user.
- 403: a tool or endpoint outside the list above; a role higher than the user has.

## Technical decisions

- Why an allow list and not the `reader` rows of `ACCESS`? → Those rows include API-COMMENT-CREATE, API-COMMENT-UPDATE and API-INSIGHT-VIEW, which write; `user` rows include API-GROUP-LIST, which names every group of the hub.
- Where is the sight computed? → Once per MCP request, in `mcpServer`, from the database. The MCP server is stateless, so a changed group or audience counts from the next call.
- What must fail closed? → A tool with no sight-aware handler is not offered to a `reader` token. A test lists the tools a `reader` token sees, so a new tool can't slip in.

## Risks

- `visibleWorkspaces` and `roleIn` have many callers that take "has a role" for "is a member". `roleIn` must answer undefined for a `reader` token; the token's own path is separate.
- `read_guide` returns the raw file with its frontmatter, as API-GUIDE-GET does for a group reader today.
