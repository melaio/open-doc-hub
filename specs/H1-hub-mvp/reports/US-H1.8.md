# Report — US-H1.8 Docker image, compose and release

Status: AC1–AC6 proved and ticked. AC5 is ticked on a local proof (2026-12-03, accepted in the story's Decisions); the first GitHub tag run is a follow-up. Story set to `review`.

## What changed

- `Dockerfile` has three stages:
  - build: on the builder's platform, it builds the web UI and bundles the server and the CLI with esbuild (`apps/*/scripts/build.mjs`, no source maps).
  - deps: the server's production packages only, installed with `node-linker=hoisted` on the target platform.
  - final: `node:22-bookworm-slim`, uid 10001, a root-owned `/app`, `/data` writable, `beepost` on the PATH, and `HEALTHCHECK` calling `/healthz`.
- `docker-compose.yml`: `db` (Postgres 16) and `hub`, with the volumes `db` and `hub-data`; `.env.example`; `.dockerignore`.
- `GET /healthz` (API-HEALTH-CHECK, public) is in `apps/server/src/routes/health.ts`. It answers 503 if the database fails or doesn't answer within 2 s (`Database.ping`), or if `HUB_DATA_DIR` can't be read and written.
- `scripts/ci/docker-checks.sh` has five steps: `image`, `up`, `db-down`, `mock` and `persist`.
- `.github/workflows/ci.yml` gets a new `image` job, can now be called from another workflow, and runs on branch pushes only. `.github/workflows/release.yml` is new.
- `apps/web/e2e/roundtrip.spec.ts` is the AC4 round-trip test.
- `README.md` gets a "Self-hosting with Docker" section and a table of every env var with its default.

## Acceptance criteria

- **AC1** `docker build -t open-doc-hub:ci .` succeeds, then `docker-checks.sh image` prints:
  `✓ open-doc-hub:ci: uid 10001, Node v22.23.5, no source map, none of our 12 dev dependencies (@playwright/test … esbuild jsdom tsx typescript vite vitest), /app read-only and /data writable for uid 10001; /app/apps holds only: cli/dist server/dist web/dist; beepost on the PATH`.
  The image is 307 MB. The CI `image` job runs the same check.
- **AC2** `test/health.test.ts`, 3 tests: 200 without a session; 503 when `HUB_DATA_DIR` is gone; 503 when the database fails or doesn't answer within 2 s.
  On the compose stack, `docker-checks.sh db-down` gives: `Postgres stopped: GET /healthz → 503 {"status":"unavailable","database":"unreachable","dataDir":"ok"}`, then `Postgres back → 200`.
  The image's `HEALTHCHECK` is `["CMD","node","-e","fetch('http://127.0.0.1:' + … + '/healthz')…"]`, and compose reports the container `healthy`.
- **AC3** `.env` holds only `HUB_SECRET_KEY`, `HUB_ADMIN_EMAIL` and `HUB_ADMIN_PASSWORD`. On an empty stack (after `down -v`), `docker-checks.sh up 60` gives:
  `✓ hub healthy 7 s after start` and `✓ migrations ran; Postgres tables: api_tokens collections env_secrets members notebooks secret_keys sessions users workspaces`.
- **AC4** `roundtrip.spec.ts` ran against the compose stack (`E2E_HUB_URL`), with `beepost` run from inside the image through `docker compose exec`: `1 passed`.
  - It imports Melaio's `example-get.json`, changes the URL in SCR-NOTEBOOK-DETAIL and saves.
  - It creates a token, runs `beepost run roundtrip/ci/example-get.json --hub … --env mock.json` (exit 0, `✓ status is 200`, `✓ it echoes the query`), then exports.
  - The bytes before and after the beepost cell's data are identical, and `readNotebook` opens the file.
  - `diff` against the original shows changes only in lines 15–22, the request's data.
  - Locally the CLI ran through a wrapper that rewrote the host port 18090 to 8080 (see the deviations below). These are the CI job's steps run on this machine, not yet a run on GitHub.
- **AC6** `docker-checks.sh persist` runs `down`, then `up` (healthy after 5 s), then: `✓ the admin signs in (users in the db volume)`, `✓ workspace roundtrip is still listed (db volume)`, `✓ roundtrip/ci/example-get.json: the same 1377 bytes as before down (hub-data volume)`. Volumes: `open-doc-hub_db` and `open-doc-hub_hub-data`.
- **AC5** *proved locally and ticked* on that local proof, as you decided on 2026-12-03 ("Accept local proof", in the story's Decisions). `release.yml` runs on a `v*` tag: it runs the tests (`ci.yml` through `workflow_call`), then builds and pushes `linux/amd64,linux/arm64` to `ghcr.io/${owner,,}/open-doc-hub:<version>` and `:latest`.
  - I ran the same build and push as the workflow's `build-push-action` step, against a temporary `registry:2` with a `docker-container` buildx builder: `docker buildx build --platform linux/amd64,linux/arm64 --push -t localhost:5055/acme/open-doc-hub:0.1.0 -t …:latest`.
  - The registry's `tags/list` gives `{"tags":["0.1.0","latest"]}`. Both tags have the same `Docker-Content-Digest` (`sha256:b88f6b03647a3097b15016d19c6be662d99aca826c3066bd53c562413a155685`), an OCI image index whose platforms are `linux/amd64 linux/arm64` (plus 2 attestations).
  - I pulled and ran `:latest` on each platform: `linux/amd64: x86_64 uid=10001 v22.23.5 /usr/local/bin/beepost` and `linux/arm64: aarch64 uid=10001 v22.23.5 /usr/local/bin/beepost`. Both print `isolated-vm ok`.
  - `actionlint` (the `rhysd/actionlint` image) on `ci.yml` and `release.yml` exits 0.
  - Not yet run on GitHub, deferred to the first real release: the `v*` tag trigger, the tests running before `publish`, the GHCR login, and the push to `ghcr.io/<owner>`.

## Tests run

| Command | Result |
|---|---|
| `pnpm --filter @beepost-hub/server exec vitest run test/health.test.ts test/roles.test.ts` | 156 passed, 0 failed |
| `pnpm --filter @beepost-hub/server test` (SQLite) | 254 passed, 0 failed (11 files) |
| `pnpm --filter @beepost-hub/server typecheck`, `@beepost/cli typecheck`, `@beepost-hub/web typecheck` | no errors |
| `docker build -t open-doc-hub:ci .` / `docker buildx build --platform linux/amd64` | both succeed (31 s / 21 s with cache) |
| `scripts/ci/docker-checks.sh image`, `up 60`, `db-down`, `mock`, `persist` | all ✓ |
| `pnpm --filter @beepost-hub/web e2e roundtrip.spec.ts` against the compose stack | 1 passed, 0 failed |
| `pnpm --filter @beepost-hub/web e2e` (local hub) | 9 passed, 0 failed |
| `actionlint ci.yml release.yml` | 0 problems (rerun on 2026-12-03, exit 0) |
| `docker buildx build --platform linux/amd64,linux/arm64 --push` to a local `registry:2` (AC5) | both tags pushed, same digest, both platforms run |
| `shellcheck scripts/ci/docker-checks.sh` | exit 0 (2 info-level notes, intentional) |

I didn't run the server suite on Postgres locally; the CI `test (postgres)` job covers it.

### Required tests → where they ran

- CI job: build the image, `docker compose up`, poll `/healthz` (AC2, AC3, AC6) → CI `image` job; locally `docker build` + `docker-checks.sh up 60`, `db-down`, `persist`: all ✓ (healthy after 7 s).
- Playwright + CLI end-to-end round-trip with byte comparison (AC4) → `roundtrip.spec.ts` against the compose stack: 1 passed, 0 failed.
- Check in CI that the container user is not root (AC1) → `docker-checks.sh image`: `uid 10001`.

## Outside touches

- `.dockerignore`: keeps `node_modules`, `dist`, `.env`, `.git` and `specs` out of the build context (AC1).
- `.env.example`: the three variables AC3 allows.
- `.gitignore`: `.env`, so the secret key and the admin password are never committed.
- `scripts/ci/docker-checks.sh`: the CI job's checks (AC1–AC4, AC6), which run the same way locally.
- `apps/server/src/db/index.ts`: `Database.ping()` for `/healthz` (AC2). No schema change.
- `apps/server/src/auth/roles.ts`: `API-HEALTH-CHECK: public`. Every route needs an access rule, and the HEALTHCHECK has no session.
- `apps/server/src/app.ts`: registers the health route.
- `apps/server/src/main.ts`: closes the server and the database on SIGTERM/SIGINT, so `docker compose down` stops cleanly (AC6).
- `apps/server/test/roles.test.ts`: adds the new route to the access table test, which must cover all of `ACCESS`.
- `apps/server/scripts/build.mjs`, `apps/cli/scripts/build.mjs`, and `build` plus `esbuild` (a dev dependency, same version as `packages/runner`) in both `package.json` files: the image runs JS bundles, not `tsx`, so it has no dev dependency (AC1).
- `pnpm-lock.yaml`: `esbuild` for `apps/server` and `apps/cli` (`pnpm install --offline`).
- `apps/web/e2e/env.ts` and `apps/web/playwright.config.ts`: `E2E_HUB_URL` points the tests at a hub that's already running (the compose stack), and they start nothing then (AC4).
- `apps/web/e2e/mock-api.mjs`: also echoes the query as `args`, like httpbin, which Melaio's `example-get.json` checks (AC4).
- `README.md`: self-hosting and every env var with its default (implementation note).

## Deviations and notes

- Port 8080 on this machine is taken by another container (`seaweedfs`), so the local checks ran with `HUB_PORT=18090` (host port). For AC4 a wrapper in `/tmp` rewrote `--hub 127.0.0.1:18090` to `:8080` inside the container. CI uses 8080 throughout.
- The default image in `docker-compose.yml` and the README is `ghcr.io/macallan-be-duke/open-doc-hub:latest` (the git user, lowercased); the owner wasn't settled. `HUB_IMAGE` overrides it.
- After an edit, the request's JSON is expanded and indented further (`editBeepostData`, US-H1.1, golden-tested against Melaio). It stays inside the edited cell.

## Follow-ups

- First release: add the GitHub remote, push a tag `v0.1.0`, then check that the `release` run passed and that both tags are on GHCR with `linux/amd64` and `linux/arm64`. AC5 is already ticked on the local proof.
- Confirm the GHCR owner of the default image.
