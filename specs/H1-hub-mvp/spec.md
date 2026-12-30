---
id: H1
title: Open Doc Hub MVP
status: approved
after: []
owner: duke
---
# H1 — Open Doc Hub MVP

Goal: an organisation self-hosts one Open Doc Hub (MIT, TypeScript, one Docker image) where many teams share, browse, edit and run Beepost notebooks. Each team works in its own workspaces with owner/editor/viewer roles; notebooks stay byte-compatible with Melaio's `melaio.notebook` v1 files, so a notebook moves between Melaio and the hub without changes, and CI runs the same notebooks with `beepost run`.

**Done when:** `docker compose up` starts the hub with Postgres; a notebook made in Melaio is imported into a workspace, edited in the hub UI, run by `beepost run <notebook> --env <x>` in a CI job (exit code reflects the result), exported, and opened again in Melaio with every byte outside the edited cell unchanged.

## Functional requirements

### FR-H1.1 Notebooks and storage
- [US-H1.1](US-H1.1-notebook-format-package.md) (M) — `packages/format`: zod schema and text-preserving edits, identical to Melaio's
- [US-H1.2](US-H1.2-workspaces-collections-notebooks.md) (M) — workspaces → collections → notebooks on disk, metadata in SQLite/Postgres, import/export

### FR-H1.2 Access
- [US-H1.3](US-H1.3-local-auth-and-roles.md) (M) — local users, org admin, per-workspace roles, API tokens
- [US-H1.4](US-H1.4-encrypted-env-secrets.md) (M) — env secrets encrypted at rest, never returned to viewers

### FR-H1.3 Running
- [US-H1.5](US-H1.5-server-runner-ssrf.md) (M) — server-side runner for requests and flows, SSRF allowlist
- [US-H1.7](US-H1.7-cli-run.md) (M) — `beepost run` CLI for CI

### FR-H1.4 Web UI
- [US-H1.6](US-H1.6-web-ui.md) (M) — browse, render Markdown, edit request/flow/env cells, run

### FR-H1.5 Shipping
- [US-H1.8](US-H1.8-docker-and-release.md) (M) — multi-stage Dockerfile, compose with Postgres, GHCR multi-arch image

## Non-functional requirements

- **Compatibility:** the hub never rewrites a notebook beyond the cell being edited; a file Melaio's `readNotebook` accepts is accepted by the hub and vice versa (same errors, same limits: 200 cells, exactly one `beepost` cell whose `variant` equals `kind`).
- **Security:** passwords hashed with argon2id; sessions in HttpOnly, SameSite=Lax, Secure (behind TLS) cookies; CSRF protection on cookie-authenticated writes; secrets encrypted with AES-256-GCM using `HUB_SECRET_KEY`; the runner blocks private, loopback, link-local and metadata addresses unless allowlisted.
- **Limits:** request run timeout 30 s, flow run 5 min, response body kept up to 5 MB, notebook file up to 2 MB (all configurable by env vars).
- **Config:** everything from env vars (`HUB_DATABASE_URL`, `HUB_DATA_DIR`, `HUB_SECRET_KEY`, `HUB_PUBLIC_URL`, `HUB_RUN_ALLOW`, …); the server refuses to start without `HUB_SECRET_KEY`.
- **Correlation IDs:** every screen (`SCR-…`) and endpoint (`API-…`) follows AGENTS.md; dev builds send `X-Api-Id` and show the screen badge, release builds don't.
- **Stack:** Node 22, TypeScript, pnpm monorepo (`packages/format`, `packages/runner`, `apps/server`, `apps/web`, `apps/cli`), Fastify, Drizzle, React + Vite, Vitest.

## Out of scope

- Real-time co-editing (multi-cursor); concurrent saves are resolved by a version check (409 on conflict).
- Git sync: notebooks are stored on disk only; pushing to or pulling from a git repo comes later.
- OIDC / SSO login: local users only in this MVP.
- Scheduled or monitored runs: runs happen on demand only (UI, API, CLI).
- User groups, audit log UI, billing, multi-tenant SaaS.

## Decisions

- 2026-11-30 · Who is the MVP for? → A multi-team organisation: one hub, many teams, each with its own workspaces and per-workspace roles (owner/editor/viewer); an org admin manages users.
- 2026-11-30 · What is out of scope? → Real-time co-edit, git sync, OIDC and scheduled runs (git sync and OIDC move out of the README's first MVP list).
- 2026-11-30 · How do we know it is done? → The Melaio round-trip: compose up, import from Melaio, edit in the hub, run in CI with `beepost run`, export and open in Melaio byte-identical outside the edited cell.
- 2026-11-30 · What is a team? → A workspace's member list; no separate group entity in the MVP.
- 2026-11-30 · Where do env secret values live? → Encrypted in the database, keyed by env notebook and variable; the file on disk keeps them empty, as Melaio's `envForFile` writes them.
- 2026-11-30 · Can viewers run notebooks? → Yes; secrets are injected on the server and masked in the run result, never sent to the viewer.
- 2026-11-30 · Where does the runner live? → `packages/runner`, shared by the server and the CLI, ported from Melaio's `beequest/run.ts` and `script.ts` so results match.
- 2026-11-30 · Approved
