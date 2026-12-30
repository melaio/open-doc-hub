---
id: US-H1.8
title: Docker image, compose and release
fr: FR-H1.5
persona: ADMIN
priority: M
status: done
after: [US-H1.6, US-H1.7]
touches: [Dockerfile, .dockerignore, docker-compose.yml, .env.example, .gitignore, .github/workflows, scripts/ci/docker-checks.sh, apps/server/src/routes/health.ts, apps/server/src/db/index.ts, apps/server/src/auth/roles.ts, apps/server/src/app.ts, apps/server/src/main.ts, apps/server/test/health.test.ts, apps/server/test/roles.test.ts, apps/server/scripts/build.mjs, apps/server/package.json, apps/cli/scripts/build.mjs, apps/cli/package.json, pnpm-lock.yaml, apps/web/e2e/roundtrip.spec.ts, apps/web/e2e/env.ts, apps/web/e2e/mock-api.mjs, apps/web/playwright.config.ts, README.md]
---
# US-H1.8 — Docker image, compose and release

> [H1](spec.md) · **FR-H1.5 Shipping** — one multi-arch image on GHCR, a compose file with Postgres, configured by env vars.

## User story

As an org admin, I want to start the hub with `docker compose up` and upgrade by pulling a new image, so that self-hosting takes minutes and needs no build tools.

## Acceptance criteria

- [x] **AC1** The multi-stage `Dockerfile` builds the server, the web UI and the CLI; the final image is Node 22 slim, runs as a non-root user (uid 10001), and contains no dev dependencies or source maps.
- [x] **AC2** `GET /healthz` (API-HEALTH-CHECK) returns 200 when the database and `HUB_DATA_DIR` are reachable and 503 otherwise; the image's `HEALTHCHECK` uses it.
- [x] **AC3** `docker compose up` with the shipped `docker-compose.yml` and a `.env` holding only `HUB_SECRET_KEY` and the admin credentials starts the hub and Postgres, runs migrations, and the hub is healthy within 60 seconds.
- [x] **AC4** The Melaio round-trip passes on that stack: import a Melaio notebook, edit its request in the UI, run `beepost run` against it in a CI job, export it, and open it in Melaio with every byte outside the edited cell unchanged.
- [x] **AC5** A GitHub Actions workflow runs the tests, then builds `linux/amd64` and `linux/arm64` and pushes `ghcr.io/<owner>/open-doc-hub:<version>` and `:latest` on a version tag.
- [x] **AC6** Data survives `docker compose down && docker compose up`: notebooks on the `hub-data` volume, metadata in the `db` volume.

## Implementation notes

- Every setting is an env var; document them in README with defaults. Without `HUB_DATABASE_URL` the hub uses SQLite in `HUB_DATA_DIR`.
- The image's `/app` is read-only for the app user; only `HUB_DATA_DIR` is writable.

## Required tests

- CI job: build the image, `docker compose up`, poll `/healthz` (AC2, AC3, AC6)
- Playwright + CLI end-to-end script for the round-trip with byte comparison of the exported file (AC4)
- Check in CI that the container user is not root (AC1)

## Decisions

- 2026-12-02 · Which GitHub owner should the shipped docker-compose.yml pull the image from (ghcr.io/<owner>/open-doc-hub:latest)? This repo has no git remote, and AC3 allows only HUB_SECRET_KEY and the admin credentials in .env, so the owner must be written into the file. The release workflow itself uses the repository's owner automatically. → No need to setup git right now
- 2026-12-02 · How should I prove AC3, AC4 and AC6 (docker compose up, the round-trip, down/up), and AC5 (multi-arch push to GHCR on a tag)? The Docker CLI is installed (OrbStack), but its daemon isn't running, and AC5 can only really be shown by pushing a version tag to GitHub. → Start OrbStack locally
- 2026-12-03 · AC5 can only be proved by a real `v*` tag run on GitHub that pushes to GHCR. This repo still has no git remote, and the `gh` CLI isn't installed here. How should I prove AC5? → Local proof only
- 2026-12-03 · AC5 still can't be proved as written: the repo has no git remote, no v* tag, and neither `gh` nor `act` is installed. The local multi-arch build and push proof is already in the report. What should I do with AC5? → Accept local proof
