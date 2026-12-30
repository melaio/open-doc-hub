# Report — US-H4.2 Read tools

## What changed

- `apps/server/src/mcp/tools/read.ts` (new): the nine read tools. They call the same stores and search service as the HTTP routes.
- `packages/format/src/schema.ts` (new): a short description of the notebook format and one JSON Schema (draft-07) of request, flow and env notebooks.
- `apps/server/src/app.ts`: `/mcp` serves these tools; the `mcpTools` option still replaces them in tests.
- `apps/server/test/mcp-read.test.ts` (new): every tool, called with a viewer's API token.

## Choices

- **API overview**: `list_api_reference` lists the workspace's APIs. `read_api_page` returns the overview without an `endpoint`, and that endpoint's page with one. The list stays short when a workspace has many APIs.
- **`notebook_format` wraps no endpoint**, but every tool needs an access rule. It uses the one of API-NOTEBOOK-GET: whoever reads notebooks may read their format.
- **Secret variables** are replaced in the env's own variables and in every profile. A variable is secret by the hub's own rule: it, or one of the same name in the env, has `secret: true`.
- **`read_guide`** returns the whole file as `text` and leaves out the route's `body`, which repeats it without the frontmatter.

## Outside touches

- `apps/server/src/app.ts`: gives the tools to `/mcp`; without it no client sees them (AC1–AC6).
- `packages/format/src/schema.ts`: the description and schema, which AC6 takes from `packages/format`.
- `packages/format/src/index.ts`: exports them (AC6).

## Quick gate

Run on 2026-12-15:

- `pnpm --filter @beepost-hub/format typecheck`: passed, exit 0, no errors.
- `pnpm --filter @beepost-hub/server typecheck`: passed, exit 0, no errors (sources and tests).
- `pnpm --filter @beepost-hub/server build`: passed, exit 0, `dist/main.mjs` written.
- Lint: the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are in `apps/server/test/mcp-read.test.ts`. They typecheck and have not been run yet; Verify runs them.

- **AC1** "US-H4.2/AC1": the collections of the token's workspace only; the notebooks' path, name, kind, version and last editor, equal to the route's answer.
- **AC2** "US-H4.2/AC2": a request and a flow equal to the route's answer and its ETag; an env whose secrets are exactly `{ name, secret: true, set }`, with none of its four secret values in the text; `set: false` for a secret without a value.
- **AC3** "US-H4.2/AC3": the group and its page; the guide's Markdown, with the version of the route's ETag.
- **AC4** "US-H4.2/AC4": the workspace's one API; the overview and an endpoint page, each the same text as its `.md` view.
- **AC5** "US-H4.2/AC5": kind, title, path and snippet; nothing from another workspace that has the same word; no secret value in a hit.
- **AC6** "US-H4.2/AC6": the schema accepts every fixture of `packages/format` and rejects its broken notebooks, except the one case named below.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/mcp-read.test.ts` — US-H4.2/AC1, US-H4.2/AC2, US-H4.2/AC3, US-H4.2/AC4, US-H4.2/AC5, US-H4.2/AC6

## Left out and follow-ups

- The schema can't reject a notebook with two beepost cells: draft-07 can't count them. The description states the rule, and `notebookSchema` refuses such a notebook.
- US-H4.4: an env read through MCP can't be saved back as it is. The file needs `{ key, value: "", secret: true }`, and the form AC2 asks for drops a variable's `off` flag. The description gives the file's form; `update_notebook` has to handle the rest.
- The schema's notes on what the hub doesn't run yet (some flow steps, GraphQL bodies, some auth types) repeat what `packages/runner` refuses. Update them when the runner gains one.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 11:52: a batch of 3 built stories (US-H4.1, US-H4.2, US-H4.3), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-read.test.ts` pass · exit 0 · 2.7s
- **AC2** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-read.test.ts` pass · exit 0 · 2.7s
- **AC3** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-read.test.ts` pass · exit 0 · 2.7s
- **AC4** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-read.test.ts` pass · exit 0 · 2.7s
- **AC5** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-read.test.ts` pass · exit 0 · 2.7s
- **AC6** ticked by Verify — [V3](#v3) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-read.test.ts` pass · exit 0 · 2.7s

### V3

`pnpm --filter @beepost-hub/server exec vitest run test/mcp-read.test.ts` — pass · exit 0 · 2.7s · proves US-H4.2/AC1, US-H4.2/AC2, US-H4.2/AC3, US-H4.2/AC4, US-H4.2/AC5, US-H4.2/AC6

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/mcp-read.test.ts (14 tests) 775ms

 Test Files  1 passed (1)
      Tests  14 passed (14)
   Start at  11:52:47
   Duration  2.16s (transform 267ms, setup 0ms, collect 1.20s, tests 775ms, environment 0ms, prepare 42ms)
```
