# Contributing

Open an issue before a large change, so the approach is agreed before you write the code. Small fixes can go straight to a pull request. Report vulnerabilities as [SECURITY.md](SECURITY.md) says, not in an issue.

## Set up

You need Node 22 or 24 (the script sandbox, `isolated-vm`, doesn't run on Node 26 yet) and pnpm. Docker is needed only to run the whole hub locally.

```sh
pnpm install
pnpm typecheck
```

To run the hub, copy `.env.example` to `.env`, fill in `HUB_SECRET_KEY` and the first admin, and set `HUB_IMAGE=open-doc-hub:local`. Then:

```sh
pnpm hub:restart   # build the image and start the hub
pnpm hub:seed      # add demo content
pnpm dev:ui        # the web UI with hot reload, on http://localhost:5173
```

## Where things are

| Folder | What it holds |
|---|---|
| `apps/server` | the API server |
| `apps/web` | the web UI |
| `apps/cli` | the `beepost` command |
| `packages/format` | the notebook format |
| `packages/runner` | runs requests and flows, with the script sandbox |
| `packages/openapi` | OpenAPI import and reference |
| `packages/odf` | the Open Docs Folder reader |
| `packages/specs` | the spec reader |
| `standard/odf` | the Open Docs Folder standard and its conformance cases |
| `specs` | the specs features are built from |

## Test

Run the tests of the package you changed:

```sh
pnpm --filter @beepost-hub/server test
```

`pnpm test` runs every package. The CLI's tests also need `xmllint`. CI runs the server tests on SQLite and on Postgres; set `HUB_DATABASE_URL` to choose the database locally.

The browser tests run apart:

```sh
pnpm --filter @beepost-hub/web exec playwright install chromium
pnpm --filter @beepost-hub/web e2e
```

The `golden` scripts and one test in `packages/specs` compare with a checkout of Melaio next to this repository. Without it the test is skipped, and you don't need the scripts.

## Send a pull request

1. Keep it to one change, and add or update the tests that cover it.
2. Give a new screen or endpoint its correlation ID, as [AGENTS.md](AGENTS.md) describes.
3. Keep the notebook format byte-compatible with Melaio.
4. Say what changed, why, and how you tested it.

Contributions are released under the [MIT license](LICENSE).
