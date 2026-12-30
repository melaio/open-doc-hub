# Report — US-H4.3 Guide and doc cell tools

## What changed

- `apps/server/src/mcp/tools/guides.ts` (new): `create_guide`, `update_guide` and `edit_notebook_doc`. They call the same stores, env-setup check and search service as the HTTP routes.
- `apps/server/src/app.ts`: `/mcp` serves these tools after the read tools.
- `packages/format/src/notebook.ts`: one line, a fix described under Choices.
- `apps/server/src/auth/hook.ts`, `apps/server/src/auth/envsetup.ts`: types only.
- `apps/server/test/mcp-guides.test.ts` (new): AC1–AC5, called with viewer, editor and owner API tokens.

## Choices

- **`$` in Markdown**: `editDocInNotebookText` passed the new text to `String.replace` as a pattern, so `$$`, `$&` or `` `$` `` in a doc was corrupted. It now writes the text as it is. Text without those patterns gives the same bytes as before.
- **Edits that can't keep every other byte are refused** (422, nothing written). `editDocInNotebookText` rewrites the whole file when the cell's text is escaped in an unusual way, and changes the wrong cell when the same text comes earlier in the file.
- **Env files with secret values still in them** (dropped into the data folder) are refused too: reads empty those values, so saving the text back would lose them.
- **Env notebooks** follow `HUB_ENV_SETUP_ROLE`, as API-NOTEBOOK-SAVE does.
- **A cell that isn't a doc cell** answers 422 with the indexes of the doc cells. A 404 would read only "not found" (US-H4.1/AC4).

## Outside touches

- `apps/server/src/app.ts`: gives the tools to `/mcp`; without it no client sees them (AC1–AC5).
- `packages/format/src/notebook.ts`: the `$` fix, so the cell gets exactly the Markdown sent (AC3).
- `apps/server/src/auth/hook.ts`: the `Caller` type, so a check can take an MCP call's principal (AC3, the spec's Permissions rule).
- `apps/server/src/auth/envsetup.ts`: takes a `Caller`, so the tool makes the route's env-setup check instead of a copy of it (AC3).

## Quick gate

Run on 2026-12-15:

- `pnpm --filter @beepost-hub/format typecheck`: passed, exit 0, no errors.
- `pnpm --filter @beepost-hub/server typecheck`: passed, exit 0, no errors (sources and tests).
- `pnpm --filter @beepost-hub/server build`: passed, exit 0.
- Lint: the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are in `apps/server/test/mcp-guides.test.ts`. They typecheck and have not been run yet; Verify runs them.

- **AC1** "US-H4.3/AC1": the new guide's bytes on disk and its place in `guide_tree`; "already exists" for a taken path, whose guide stays as it was.
- **AC2** "US-H4.3/AC2": a save on the version read; a stale version answers 409 with the current one and the file is unchanged; no version is a 400.
- **AC3** "US-H4.3/AC3": four notebooks compared byte for byte outside the edited cell, with Markdown full of `$`, quotes and accents; a stale or missing version; the refused cases above.
- **AC4** "US-H4.3/AC4": a created guide, an updated guide and an edited doc, each found by search in under 2 s and showing the token's user as last editor.
- **AC5** "US-H4.3/AC5": none of the three tools in a viewer's `tools/list`; each call by name is "forbidden" and changes nothing.

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` — US-H4.3/AC1, US-H4.3/AC2, US-H4.3/AC3, US-H4.3/AC4, US-H4.3/AC5
- `pnpm --filter @beepost-hub/format exec vitest run test/edit.test.ts` — US-H4.3/AC3

## Left out and follow-ups

- Melaio has the same `$` bug in `melaio-one/frontend/src/lib/beequest/notebook.ts` (`replaceCellTexts`). It is another repository and was not changed.
- A doc cell the tool refuses has to be changed by saving the whole notebook: in the web UI, or with the notebook tools of US-H4.4.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 11:52: a batch of 3 built stories (US-H4.1, US-H4.2, US-H4.3), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` pass · exit 0 · 3.3s
- **AC2** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` pass · exit 0 · 3.3s
- **AC3** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` pass · exit 0 · 3.3s; [V5](#v5) `pnpm --filter @beepost-hub/format exec vitest run test/edit.test.ts` pass · exit 0 · 2s
- **AC4** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` pass · exit 0 · 3.3s
- **AC5** ticked by Verify — [V4](#v4) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` pass · exit 0 · 3.3s

### V4

`pnpm --filter @beepost-hub/server exec vitest run test/mcp-guides.test.ts` — pass · exit 0 · 3.3s · proves US-H4.3/AC1, US-H4.3/AC2, US-H4.3/AC3, US-H4.3/AC4, US-H4.3/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/mcp-guides.test.ts (18 tests) 1134ms

 Test Files  1 passed (1)
      Tests  18 passed (18)
   Start at  11:52:50
   Duration  2.76s (transform 302ms, setup 0ms, collect 1.38s, tests 1.13s, environment 0ms, prepare 73ms)
```

### V5

`pnpm --filter @beepost-hub/format exec vitest run test/edit.test.ts` — pass · exit 0 · 2s · proves US-H4.3/AC3

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/packages/format

 ✓ test/edit.test.ts (21 tests) 10ms

 Test Files  1 passed (1)
      Tests  21 passed (21)
   Start at  11:52:54
   Duration  326ms (transform 45ms, setup 0ms, collect 73ms, tests 10ms, environment 0ms, prepare 43ms)
```
