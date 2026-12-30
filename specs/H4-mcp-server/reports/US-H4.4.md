# Report — US-H4.4 Collection, request, flow and env notebook tools

## What changed

- `apps/server/src/mcp/tools/notebooks.ts` (new): `create_collection`, `create_notebook` and `update_notebook`. They call the same store, env-setup check and search service as the HTTP routes.
- `apps/server/src/app.ts`: `/mcp` serves these tools after the guide tools.
- `apps/server/test/mcp-notebooks.test.ts` (new): AC1–AC5, called with viewer, editor and owner API tokens.
- `packages/format/src/notebook.ts` is in the story's `touches` but needed no change.

## Choices

- **File format**: a notebook is written as Melaio and the web UI write one (two-space JSON, the fields `notebookSchema` keeps), so saving it there without an edit gives the same bytes. Fields the format doesn't know are dropped.
- **Secrets sent back as read**: `read_notebook` shows a secret as `{ name, secret: true, set }`, which isn't how the file holds it. `update_notebook` turns it back into the file's variable, with the fields the read left out (`off`).
- **A secret stays secret**: a variable that is already secret keeps `secret: true` when the AI leaves the flag out, and a value on it is refused. A name that is secret anywhere in the env is secret in every profile, as in `envForFile`.
- **Env variables must be lists of objects** (422 otherwise). This is stricter than `notebookSchema`: the secret check can't read another shape.
- **Env files with secret values still in them** (dropped into the data folder) can't be replaced, as in US-H4.3: the values would be lost.
- **Env notebooks** follow `HUB_ENV_SETUP_ROLE`, as API-NOTEBOOK-SAVE does.
- **`kind`** must be the notebook's own kind; another one is a 422.

## Outside touches

- `apps/server/src/app.ts`: gives the tools to `/mcp`; without it no client sees them (AC1–AC5).

## Quick gate

Run on 2026-12-15:

- `pnpm --filter @beepost-hub/server typecheck`: passed, exit 0, no errors (sources and tests).
- `pnpm --filter @beepost-hub/server build`: passed, exit 0.
- Lint: the project has no lint script.

The gate proves no criterion by itself: each one waits for its test under Verify.

## Evidence

The tests are in `apps/server/test/mcp-notebooks.test.ts`. They typecheck and have not been run yet; Verify runs them.

- **AC1** "US-H4.4/AC1": a collection made in the token's workspace; six bad names refused with the route's own message; taken and reserved names; another workspace is "not found".
- **AC2** "US-H4.4/AC2": a request, a flow and an env compared with their bytes on disk; every invalid notebook of the format package fails with `notebookSchema`'s message; a taken path keeps its notebook.
- **AC3** "US-H4.4/AC3": a save on the version read; a stale version answers 409 with the current one and the file is unchanged; the last editor and the search index follow.
- **AC4** "US-H4.4/AC4": a declared secret; values refused in four shapes, with nothing written and no value in the error; stored values revealed unchanged after a save.
- **AC5** "US-H4.4/AC5": five notebooks opened through API-NOTEBOOK-GET and API-NOTEBOOK-EXPORT, and turned into items and back with the code the web UI uses, byte for byte; `beepost run` passes on a request and a flow with an env secret. `golden:check` was run on 2026-12-15: Melaio's own `notebook.ts` gives the same output as the hub's golden files (8 of 8 "same").

## Verify

- `pnpm --filter @beepost-hub/server exec vitest run test/mcp-notebooks.test.ts` — US-H4.4/AC1, US-H4.4/AC2, US-H4.4/AC3, US-H4.4/AC4, US-H4.4/AC5
- `pnpm --filter @beepost-hub/format golden:check` — US-H4.4/AC5

## Left out and follow-ups

- `golden:check` needs the `melaio-one` checkout next to this repository (or `MELAIO_ONE`).
- AC5 checks the web UI through the API and the format code it loads notebooks with, not in a browser.

## Verify results

Run by Melaio, not by a model, on 2026-12-15 12:13: a batch of 3 built stories (US-H4.4, US-H4.5, US-H4.6), in the main checkout. Each command ran once for the batch; a passing command ticks the criteria it proves, a failing one unticks them.

- **AC1** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-notebooks.test.ts` pass · exit 0 · 3.7s
- **AC2** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-notebooks.test.ts` pass · exit 0 · 3.7s
- **AC3** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-notebooks.test.ts` pass · exit 0 · 3.7s
- **AC4** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-notebooks.test.ts` pass · exit 0 · 3.7s
- **AC5** ticked by Verify — [V1](#v1) `pnpm --filter @beepost-hub/server exec vitest run test/mcp-notebooks.test.ts` pass · exit 0 · 3.7s; [V2](#v2) `pnpm --filter @beepost-hub/format golden:check` pass · exit 0 · 301ms

### V1

`pnpm --filter @beepost-hub/server exec vitest run test/mcp-notebooks.test.ts` — pass · exit 0 · 3.7s · proves US-H4.4/AC1, US-H4.4/AC2, US-H4.4/AC3, US-H4.4/AC4, US-H4.4/AC5

```text
RUN  v3.2.7 /Users/duke/Documents/me/beepost-hub/apps/server

 ✓ test/mcp-notebooks.test.ts (20 tests) 1395ms

 Test Files  1 passed (1)
      Tests  20 passed (20)
   Start at  12:13:14
   Duration  3.07s (transform 289ms, setup 0ms, collect 1.43s, tests 1.39s, environment 0ms, prepare 56ms)
```

### V2

`pnpm --filter @beepost-hub/format golden:check` — pass · exit 0 · 301ms · proves US-H4.4/AC5

```text
$ tsx scripts/golden.ts --check
same read.json
same errors.json
same editData.json
same editDoc.json
same editName.json
same writeCase200.json
same writeCase201.json
same envForFile.json
```
