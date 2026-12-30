# Report — US-H1.7 beepost CLI for CI

## What changed

`apps/cli` (new package `@beepost/cli`, binary `beepost`):

- `bin/beepost.js`: starts `src/main.ts` with tsx and `--no-node-snapshot` (isolated-vm, as in US-H1.5); its exit code is the CLI's.
- `src/args.ts`: `beepost run <notebook> [options]`. The option names are Melaio's where its CLI has the same option (`--env`, `--profile`, `--env-var`, `--reporter`, `--out`); `--hub`, `--var` and `--root` are new. A usage error is a `CliError` (exit 2).
- `src/hub.ts`: `API-RUN-START` with `Authorization: Bearer $BEEPOST_TOKEN`. No time limit on the answer, since a flow may run for minutes. 401, 403, other errors and an unreachable hub all exit 2. `.json` is added to a notebook or env name that lacks it.
- `src/local.ts`: reads the notebook, the request notebooks under `--root` (default: the notebook's folder; a flow names them `repo:<path>`, as Melaio and the hub do) and the env file (an env notebook, or its `{vars, profiles}` data). It fills secrets from `BEEPOST_SECRET_<KEY>`, applies `--profile`, then `--var`, and runs `runNotebook` from `packages/runner`.
- `src/report.ts`: the terminal lines (one per request or step, one per test, a summary) and the JUnit writer (escaping as in Melaio's `report.ts`).
- `src/cli.ts`: chooses the mode, masks every known secret value in each line, error and report, writes the report and returns 0, 1 or 2.
- Tests: `test/run-local.test.ts`, `test/run-hub.test.ts`, `test/junit.test.ts`, the shared test collection in `test/notebooks.ts`, and `test/junit.xsd` (Jenkins' junit-10 layout, with stricter types).

## Acceptance criteria

- **AC1** `run-hub.test.ts` › "runs <workspace>/<collection>/<file> with --env and BEEPOST_TOKEN…": a test hub listens on a port, and `BEEPOST_TOKEN` is a viewer's API token. The mock receives `x-api-key` = the env secret, which the hub put in. Output: `Echo (request, on http://127.0.0.1:<port>)`, then `✓ Echo · POST http://127.0.0.1:<port>/echo?key=•••• · 200 OK · 1/1 tests · <n> ms`, then `    ✓ status is 200`, then `✓ passed · 1 ok, 0 failed, 0 skipped · tests 1/1 · …`. The flow test (`w/c/echo-flow --env env --profile bob`) prints one line per step (`✓ echo …`, `✓ who · GET …/who/bob · 200 OK · 1/1 tests · …`), each followed by its tests.
- **AC2** `run-local.test.ts` › "running local files" (4 tests). `echo.json --env env.json` with `BEEPOST_SECRET_APIKEY` set: the mock gets the key in the header and the query, and `{"user": "ann"}` in the body; exit 0. A flow reads its requests from the notebook's folder; `--root .` runs a flow kept in `flows/`, and without `--root` its step fails. `BEEPOST_SECRET_api_key` matches `apiKey`; with no env file, `BEEPOST_SECRET_user` becomes the variable.
- **AC3** Exit codes:
  - 1 for a failing test (`✗ Fail · … · 0/1 tests · … — 1 of 1 test failed`) and for a request that errors (port 1).
  - 2 for 15 usage errors (no command, unknown command, missing file, a file that isn't a notebook, an env file run as a notebook, unknown option, `--profile` without `--env`, a missing or wrong env file, an unknown profile, `--reporter html`, `--out` without junit, a notebook outside `--root`, two notebooks).
  - On the hub, 2 for: no token, a bad token (`(401)`), an unreachable hub, 404, a bad path, a non-http URL, and `--var` (`run-hub.test.ts`).
  - The real binary exits 0, 1 and 2 (`the beepost binary exits 0, 1 and 2 as cli() answers`).
- **AC4** `junit.test.ts`:
  - `mixed-flow.json --reporter junit --out reports/report.xml` writes 6 test cases (4 steps and 2 tests), `failures="1" errors="1" skipped="1"`: a failing test as `<failure type="AssertionError">`, the request that errors as `<error type="Error">`, and the step not run as `<skipped message="Nothing before it succeeded"/>`.
  - `xmllint --noout --schema test/junit.xsd` says `validates`, also for a report with `<>&"'` and a control character in its names, and for a run that failed before any step.
  - The schema refuses a `<testcase/>` with no name (`fails to validate`), so the check means something.
- **AC5** `run-local.test.ts` › "--var and --profile": `--var user=zed` (and `--var=user=yan`) → `/who/zed`, and `env.json` is unchanged on disk afterwards. `--profile bob` and `--profile p-bob` → `/who/bob`. `--profile bob --var user=zed` → `/who/zed`. `--var novalue` → exit 2, `beepost: --var takes key=value`.
- **AC6**
  - Local (`run-local.test.ts`, 3 tests): a failing test whose message holds the key prints `••••` and never the key, in the output and in `out/leak.xml`. A `--var` given to a secret variable and an `--env-var` value are masked too, and so is the key in an error line (`beepost: can't read ••••.json: no such file`).
  - Hub (`run-hub.test.ts` › "AC6 on the hub"): neither the env's secret nor `BEEPOST_TOKEN` appears in the output or the report.

## Tests run

| Required test | Command | Result |
|---|---|---|
| — | `pnpm install` | `@beepost/cli` added to the lockfile |
| — | `pnpm --filter @beepost/cli typecheck` | `tsc --noEmit`, no errors |
| `apps/cli/test/run-local.test.ts` | `pnpm --dir apps/cli exec vitest run test/run-local.test.ts` | `Tests  14 passed (14)` |
| `apps/cli/test/run-hub.test.ts` | `pnpm --dir apps/cli exec vitest run test/run-hub.test.ts` | `Tests  5 passed (5)` |
| `apps/cli/test/junit.test.ts` | `pnpm --dir apps/cli exec vitest run test/junit.test.ts` | `Tests  4 passed (4)` (xmllint, libxml 20913) |
| all three | `pnpm --filter @beepost/cli test` | 3 files, 23 passed, 0 failed |

The hub test ran on SQLite. CI runs it on Postgres too, which was not run locally.

## Outside touches

- `.github/workflows/ci.yml`: typechecks and tests `@beepost/cli`, and installs `libxml2-utils` when `xmllint` is missing (AC4's validation).
- `pnpm-lock.yaml`: the new package and its dependencies (`tsx`, `undici`, all already in the lockfile).
- `apps/cli/test/run-hub.test.ts` imports `apps/server/test/hub.ts` (`startHub`) and `packages/runner/test/mock.ts` without changing them.

## Left out, and follow-ups

- **`--var` on a hub**: refused with exit 2, because `API-RUN-START` takes no variables. Supporting it means adding `vars` to that public API. **To review.**
- **Local runs have no SSRF guard**: they may reach any address (`0.0.0.0/0, ::/0`), because they run on the developer's or CI runner's own machine, often against localhost. **To review.**
- **Extra options** beyond the ACs: `--env-var` (Melaio's name; its value is masked), `--root`, and `.json` added to hub names. **To review.**
- **A step that failed only through its tests** has a passing JUnit case of its own; its failing tests carry the failure, so it isn't counted twice.
- **Not done**: publishing to npm (`@beepost/cli` depends on the private workspace packages, so it needs a bundle first) and adding it to the Docker image (US-H1.8). No AC asks for either.
