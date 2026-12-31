<p align="center">
  <img src=".github/logo.svg" width="80" alt="Open Doc Hub logo">
</p>

<h1 align="center">Open Doc Hub</h1>

<p align="center">
  Self-hosted docs for API teams: guides, API reference and runnable requests in one place.
</p>

<p align="center">
  <a href="https://github.com/melaio/open-doc-hub/actions/workflows/ci.yml"><img src="https://github.com/melaio/open-doc-hub/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2b8861" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22-2b8861" alt="Node 22 or later">
  <img src="https://img.shields.io/badge/docker-amd64%20%7C%20arm64-2b8861" alt="Docker: amd64 and arm64">
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-2b8861" alt="Pull requests welcome"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#features">Features</a> ·
  <a href="#use-with-ai-assistants">AI assistants</a> ·
  <a href="#data-backup-and-upgrades">Backup and upgrades</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#contributing">Contributing</a>
</p>

Open Doc Hub is one server where your teams write Markdown guides, publish OpenAPI references, and share HTTP requests that readers can run. Content stays in plain files that you can keep in git.

The requests are Beepost notebooks. Beepost is the HTTP client of Melaio, a developer app: requests, flows and environments with `{{variables}}`. You don't need Melaio to use the hub.

**Status:** version 0.1, before the first release. Until a release is published, [run it from source](#from-source).

## Features

**Write**

- Markdown guides with an editor, live preview, and images stored next to the pages.
- API reference generated from OpenAPI 3.0, OpenAPI 3.1 or Swagger 2.0.
- Two-way git sync: the hub pulls on a button, a webhook or a schedule, and each save becomes a commit and a push.

**Run**

- HTTP requests and multi-step flows, run in the browser UI, from the command line or in CI.
- Environments and profiles, with secrets encrypted at rest (AES-256-GCM).

**Publish**

- Workspaces with owner, editor and viewer roles.
- An audience for each folder, API or page: members, chosen groups, or everyone.
- Your logo, favicon, site name and brand colour, in light and dark themes: one logo and favicon for the hub, and each workspace's own.
- Built-in search that needs no external service, plus `sitemap.xml` and `llms.txt`.

**Work together**

- Comment threads on a page or on selected text, with mentions.
- Page feedback, page views, searches that found nothing, and a broken-link report.
- Review of specs kept in git: read them on any branch and approve them on a GitHub or GitLab pull request.
- An MCP endpoint, so AI assistants can read, search, write and run content with a token's role.

## Quick start

Each release publishes one image, `ghcr.io/melaio/open-doc-hub`, for linux/amd64 and linux/arm64. It is tagged with the version and `latest`, and holds the server, the web UI and the `beepost` CLI.

> **Keep a copy of `HUB_SECRET_KEY`.** It encrypts every stored secret. Losing it loses them all, and the hub won't start with another key.

### docker run

One container, with its database in a SQLite file:

```sh
export HUB_SECRET_KEY="$(openssl rand -base64 32)"
echo "$HUB_SECRET_KEY"     # keep a copy
docker run -d --name open-doc-hub -p 8080:8080 -v open-doc-hub-data:/data \
  -e HUB_SECRET_KEY ghcr.io/melaio/open-doc-hub:latest
docker logs open-doc-hub   # prints a one-time link to create the admin
```

Pin a version instead of `latest` where it matters.

### Docker Compose

For a team, run the hub with Postgres. Save this as `docker-compose.yml`:

```yaml
name: open-doc-hub

services:
  db:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: hub
      POSTGRES_PASSWORD: "<database password>"
      POSTGRES_DB: hub
    volumes:
      - db:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U hub -d hub"]
      interval: 2s
      retries: 30

  hub:
    image: ghcr.io/melaio/open-doc-hub:latest
    restart: unless-stopped
    depends_on:
      db:
        condition: service_healthy
    ports:
      - "8080:8080"
    environment:
      HUB_DATABASE_URL: "postgres://hub:<database password>@db:5432/hub"
      # openssl rand -base64 32
      HUB_SECRET_KEY: "<the key>"
      HUB_ADMIN_EMAIL: admin@example.com
      HUB_ADMIN_PASSWORD: "<a strong password>"
    volumes:
      - hub-data:/data

volumes:
  db:
  hub-data:
```

Use a database password made of letters and digits, since it is also part of a URL. Run `docker compose up -d`, then open http://localhost:8080 and sign in as the admin.

Other settings from [Configuration](#configuration) go under `environment` the same way.

### From source

The `docker-compose.yml` in this repository builds the image from your checkout and runs it with Postgres:

```sh
git clone https://github.com/melaio/open-doc-hub.git
cd open-doc-hub
cp .env.example .env       # set HUB_SECRET_KEY and the first admin
docker compose up -d
```

To fill the hub with demo content, run `node apps/server/scripts/seed.mjs` (Node 22 or later).

## Getting started

With the hub up and the admin signed in:

1. **Create a workspace.** Each team or product gets its own, with its own members and content.
2. **Add content.** Write guides in the editor, attach a git repository that holds Markdown, or import an OpenAPI document.
3. **Add people.** Create their accounts as an admin, then give each one a role in the workspace: viewer, editor or owner.
4. **Choose who reads what.** Set the audience of a folder, API or page. Public pages also need `HUB_PUBLIC_DOCS=on`.
5. **Connect your tools.** Make an API token for [CI](#run-notebooks-in-ci) or for an [AI assistant](#use-with-ai-assistants).

## How it fits together

```mermaid
flowchart LR
  browser[Browser] --> hub
  cli[beepost CLI and CI] --> hub
  ai[AI assistants] -->|MCP| hub
  hub[Open Doc Hub]
  hub --> files[(Data folder: guides and notebooks)]
  hub --> db[(Postgres or SQLite: users, roles, settings)]
  hub <-->|pull and push| git[Git repository]
  hub -->|runs requests| api[Your APIs]
```

Guides and notebooks are files on disk; the database holds the data around them.

## Run notebooks in CI

The `beepost` command runs a request or a flow and can write a JUnit report. [Get the command](#2-get-the-beepost-command) from a checkout or from the Docker image.

```sh
# a notebook on the hub; BEEPOST_TOKEN holds an API token
beepost run payments/checkout/create-cart.json --hub https://hub.example.com \
  --env staging.json --reporter cli,junit --out report.xml

# a local file, with no hub
beepost run ./create-cart.json --env ./staging.json

# broken links in a workspace's guides
beepost links --hub https://hub.example.com --workspace payments
```

`beepost run` exits with 0 when everything passed, 1 when a test failed or a request errored, and 2 when the run couldn't start. `beepost --help` lists the options.

## Open formats

Your content isn't locked in: both formats are plain files, documented in this repository.

### Notebooks

Notebooks are plain JSON files, byte-compatible with Melaio, so a team can point Melaio at the hub or at a git repository of `.json` notebooks.

- A file is JSON `{ format: "melaio.notebook", version: 1, kind: "request"|"flow"|"env", name, cells[] }`. Cells are `markdown` | `beepost` | `test`, with exactly one `beepost` cell whose `variant` equals `kind`, and at most 200 cells. Items are identified as `repo:<file>`, and flows reference requests by those ids. Env secrets are written out with empty values (`envForFile`).
- The schema and its reader are in [`packages/format`](packages/format).

### Open Docs Folder (ODF)

[Open Docs Folder](standard/odf/README.md) is an open standard, kept in this repository, for how a plain folder of docs is read and written by any tool.

## Use with AI assistants

An AI assistant works on one workspace of a hub over MCP: it reads, searches and runs notebooks and guides, and writes them when its token allows it. It never sees a secret value. The examples use a hub at `https://hub.example.com`.

### 1. Make a token

Sign in to the hub and open **API tokens** in the top bar (SCR-ACCOUNT-TOKENS). Name the token, pick the workspace and a role, then copy the token: it is shown once.

- **viewer**: reads, searches and runs.
- **editor**: also writes guides and notebooks, imports OpenAPI documents and deletes to the trash.

The role can't be higher than yours in that workspace. A token reaches one workspace: for another one, make another token and add a second server entry.

### 2. Get the `beepost` command

Clients that start a local command use `beepost mcp`, which forwards their messages to the hub's `/mcp`. It reads the token from `BEEPOST_TOKEN` only. A client that speaks HTTP doesn't need it: see [Direct HTTP](#direct-http).

From a checkout of this repository, with Node 22 or 24:

```sh
pnpm install
chmod +x apps/cli/bin/beepost.js
ln -s "$PWD/apps/cli/bin/beepost.js" /usr/local/bin/beepost
```

Or use the Docker image, which contains it: wherever a config below runs `beepost`, run `docker run --rm -i -e BEEPOST_TOKEN ghcr.io/melaio/open-doc-hub beepost` instead.

### Claude Code

```sh
claude mcp add beepost --env BEEPOST_TOKEN="$BEEPOST_TOKEN" -- beepost mcp --hub https://hub.example.com
```

### Claude Desktop

In `claude_desktop_config.json` (Settings → Developer → Edit Config), then restart the app:

```json
{
  "mcpServers": {
    "beepost": {
      "command": "beepost",
      "args": ["mcp", "--hub", "https://hub.example.com"],
      "env": { "BEEPOST_TOKEN": "<token>" }
    }
  }
}
```

If the app can't find `beepost` or `node`, make `command` the full path of `node` and put the full path of `apps/cli/bin/beepost.js` first in `args`.

With Docker:

```json
{
  "mcpServers": {
    "beepost": {
      "command": "docker",
      "args": ["run", "--rm", "-i", "-e", "BEEPOST_TOKEN", "ghcr.io/melaio/open-doc-hub", "beepost", "mcp", "--hub", "https://hub.example.com"],
      "env": { "BEEPOST_TOKEN": "<token>" }
    }
  }
}
```

### Cursor

In `~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project: the same JSON as Claude Desktop. The file holds the token, so don't commit it.

### Direct HTTP

The hub speaks MCP's Streamable HTTP transport at `/mcp` (API-MCP-ENDPOINT), with the token as a bearer token. In Claude Code:

```sh
claude mcp add --transport http beepost https://hub.example.com/mcp --header "Authorization: Bearer $BEEPOST_TOKEN"
```

In Cursor:

```json
{
  "mcpServers": {
    "beepost": {
      "url": "https://hub.example.com/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

To check a token by hand, list its tools:

```sh
curl https://hub.example.com/mcp \
  -H "Authorization: Bearer $BEEPOST_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

### When it doesn't connect

`beepost mcp` writes one line on stderr and exits with code 2 when the token is missing or refused, or the hub can't be reached. It also stops if the hub goes away while it runs: reconnect the server in the assistant. Revoking the token on SCR-ACCOUNT-TOKENS cuts the assistant off at its next request.

## Behind a reverse proxy (TLS)

TLS is the proxy's job. With Caddy in the same Docker network:

```caddyfile
hub.example.com {
	reverse_proxy hub:8080
}
```

Then set two variables on the hub:

- `HUB_PUBLIC_URL=https://hub.example.com`, the address people open.
- `HUB_TRUST_PROXY=uniquelocal`, so the hub reads each visitor's address and `https` from the proxy's headers. Use the proxy's own address or CIDR when it is on another network.

Don't publish port 8080 to the internet next to the proxy.

### A public site on its own domain

A workspace's public site can have its own domain, such as `docs.example.com`, with short addresses and without the hub's app or sign-in page. With the hub at `hub.example.com`:

1. Point the DNS of `docs.example.com` at the proxy.
2. Send both names to the hub. Caddy gets a certificate for each and passes the name on:

   ```caddyfile
   hub.example.com, docs.example.com {
   	reverse_proxy hub:8080
   }
   ```

3. Set these variables on the hub:

   ```sh
   HUB_PUBLIC_URL=https://hub.example.com
   HUB_TRUST_PROXY=uniquelocal
   HUB_PUBLIC_DOCS=on
   ```

4. As an org admin, open the workspace's Manage · Settings and save `docs.example.com` as its Domain.

`https://docs.example.com/` now opens the site, and its old address `https://hub.example.com/<site>/…` redirects there. The domain answers 404 until the workspace has a public page.

Removing the domain brings the old address back. A browser or a proxy may still show its copy of a page for up to a minute. Take the name out of the proxy too, or it opens the hub itself.

The hub finds the site by the request's host. It reads `X-Forwarded-Host` only from a proxy that `HUB_TRUST_PROXY` names. A proxy that doesn't send that header must pass the `Host` header on unchanged (nginx: `proxy_set_header Host $host;`), and `X-Forwarded-Proto` so that the hub knows about `https`.

## Data, backup and upgrades

Guides and notebooks are in `/data`, the `hub-data` volume. Users, roles and settings are in Postgres, or in `/data/.hub.sqlite` without it.

Back up both parts of a Compose deployment:

```sh
docker compose exec -T db pg_dump -U hub hub > hub.sql
docker run --rm -v open-doc-hub_hub-data:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/hub-data.tgz -C /data .
```

With SQLite, stop the container, archive its `open-doc-hub-data` volume the same way, then start it again. Back up `HUB_SECRET_KEY` too, apart from the data.

- Upgrade a published image: `docker compose pull && docker compose up -d`.
- Upgrade from source: `git pull && docker compose up -d --build`.
- Releases: pushing a version tag `v1.2.3` runs CI, then publishes `:1.2.3` and `:latest`.
- Health: `GET /healthz` (API-HEALTH-CHECK) answers 200, or 503 when the database or the data folder can't be reached; the image's `HEALTHCHECK` uses it.
- CLI in the image: `docker compose exec -e BEEPOST_TOKEN hub beepost run <workspace>/<collection>/<file> --hub http://127.0.0.1:8080 --env <env>.json`.
- Without Docker: `pnpm install`, `pnpm --filter @beepost-hub/web build`, `pnpm --filter @beepost-hub/server start`.

## Configuration

Every setting is an env var. The repository's compose file passes every setting of `.env.example` from `.env`, and also `HUB_PUBLIC_URL`, `HUB_RUN_ALLOW`, `HUB_RUN_DENY_PUBLIC`, `HUB_ASSET_MAX_MB`, the `HUB_GIT_…` settings, `HUB_GITHUB_URL`, `HUB_GITLAB_URL` and their `…_CLIENT_ID` and `…_CLIENT_SECRET`. Add others under `hub.environment`.

| Variable | Default | Meaning |
|---|---|---|
| `HUB_SECRET_KEY` | — (required) | 32-byte key, base64 or hex, that encrypts env secrets (AES-256-GCM); the hub won't start without it, nor with another key than its secrets were stored with |
| `HUB_SECRET_KEY_PREVIOUS` | — | the key being rotated out: at start-up every secret is re-sealed with `HUB_SECRET_KEY` in one transaction (see below) |
| `HUB_TRASH_DAYS` | `30` | days a deleted workspace, API source, notebook or guide can be restored from the trash; older ones are purged at start-up and daily |
| `HUB_PUBLISH_ROLE` | `owner` | who sets who reads a guide folder, API, tag folder or page (members, groups, public): `owner` or `editor` |
| `HUB_ENV_SETUP_ROLE` | `editor` | who sets up an environment on the web Beepost (variables, profiles, secrets): `editor` or `owner` |
| `HUB_PUBLIC_DOCS` | off | `on` lets docs be public; off hides every public page at once and keeps the settings |
| `HUB_PUBLIC_RATE_LIMIT` | no limit | requests a minute one IP may send to the public site, images included; beyond it, 429 with `Retry-After` |
| `HUB_TRUST_PROXY` | off | set it behind a reverse proxy, so the hub reads each visitor's address, `https` and host from the `X-Forwarded-…` headers: the proxies' addresses, comma-separated (`10.0.0.0/8,127.0.0.1`), or `uniquelocal` for a proxy in the same private or Docker network. `on` trusts any sender: only when nobody can reach the hub except through the proxy |
| `HUB_COMMENT_RATE_LIMIT` | `30` | comments a minute one user may write, edit or delete; beyond it, 429 with `Retry-After` |
| `HUB_ASSET_MAX_MB` | `5` | the largest image or PDF (MiB) an editor pastes or drops next to a page; beyond it, 413 |
| `HUB_GIT_PULL_INTERVAL` | `300` | seconds between the scheduled pulls of each workspace attached to a git repository; `0` turns them off |
| `HUB_GIT_MAX_MB` | `200` | the largest repository (MB) a git source clones |
| `HUB_GIT_ALLOW_PRIVATE` | off | `1` lets a git source's host resolve to a private or loopback address |
| `HUB_DATA_DIR` | `./data` (`/data` in the image) | notebooks on disk, and the SQLite file when there is no `HUB_DATABASE_URL` |
| `HUB_DATABASE_URL` | SQLite `file:$HUB_DATA_DIR/.hub.sqlite` | `postgres://…`, or `sqlite:` / `file:` |
| `HUB_ADMIN_EMAIL`, `HUB_ADMIN_PASSWORD` | — | the first org admin, created on an empty database; without them the log prints a one-time setup link |
| `HUB_PUBLIC_URL` | `http://localhost:$HUB_PORT` | the hub's address, used in the setup link, the links of `/llms.txt` and Open in Melaio |
| `HUB_AI_LINKS` | `on` | `off`: the Copy page menu hides Open in ChatGPT, Claude and Perplexity (Copy page and View as Markdown stay) |
| `HUB_MCP` | `on` | `off` removes `/mcp`, where AI assistants connect (see [Use with AI assistants](#use-with-ai-assistants)) |
| `HUB_PORT` | `8080` | listening port (in compose: the port on the host) |
| `HUB_HOST` | `0.0.0.0` | listening address |
| `HUB_MAX_NOTEBOOK_BYTES` | `2097152` (2 MB) | largest notebook file |
| `HUB_RUN_ALLOW` | — | CIDRs and host names, comma-separated, that runs may reach although private, loopback, link-local or metadata |
| `HUB_RUN_DENY_PUBLIC` | `false` | `true`: runs reach only `HUB_RUN_ALLOW` |
| `HUB_RUN_TIMEOUT_MS` | `30000` | one request |
| `HUB_RUN_FLOW_TIMEOUT_MS` | `300000` | one flow |
| `HUB_RUN_MAX_BODY_BYTES` | `5242880` (5 MB) | response body kept |
| `HUB_RUN_SCRIPT_TIMEOUT_MS` | `5000` | one pre, post or test script |
| `HUB_GITHUB_URL`, `HUB_GITLAB_URL` | `https://github.com`, `https://gitlab.com` | the GitHub and GitLab whose pull requests the hub reads for spec repositories; set one to your self-managed server's `https://` address. One on a private address also needs `HUB_GIT_ALLOW_PRIVATE=1` |
| `HUB_GITHUB_CLIENT_ID`, `HUB_GITHUB_CLIENT_SECRET` | — | the OAuth app members connect their GitHub account with, to approve specs in their own name. Its callback URL is `<HUB_PUBLIC_URL>/api/forge/github/callback`; the hub asks for the `repo` scope. Without both, GitHub isn't offered |
| `HUB_GITLAB_CLIENT_ID`, `HUB_GITLAB_CLIENT_SECRET` | — | the same for GitLab: a confidential application with the `api` scope and the callback `<HUB_PUBLIC_URL>/api/forge/gitlab/callback` |
| `HUB_WEB_DIR` | `apps/web/dist` (`/app/apps/web/dist` in the image) | the built web UI |
| `NODE_ENV` | `production` in the image | anything else is a dev build (`X-Api-Id` headers) |

Compose only: `HUB_IMAGE` (the image to run, default `open-doc-hub:local`, built from the checkout), `HUB_DB_PASSWORD` (Postgres password, default `hub`).

### Rotating HUB_SECRET_KEY

1. Make a new key: `openssl rand -base64 32`.
2. In `.env`, move the current key to `HUB_SECRET_KEY_PREVIOUS` and put the new one in `HUB_SECRET_KEY`.
3. Restart the hub once. It re-seals every env secret and secret workspace variable with the new key in one transaction and logs `HUB_SECRET_KEY rotation: re-sealed N secret(s)`. If a value can't be opened the hub doesn't start, names the step, and changes nothing.
4. Remove `HUB_SECRET_KEY_PREVIOUS` (left set, it only logs a warning). From now on the old key alone is refused at start-up.

## Development

You need Node 22 or 24 (the script sandbox, `isolated-vm`, doesn't run on Node 26 yet), pnpm and Docker. Copy `.env.example` to `.env`, set `HUB_SECRET_KEY` and the first admin, then use these commands:

| Command | What it does |
|---|---|
| `pnpm install` | installs the dependencies |
| `pnpm hub:restart` | builds the image, recreates the `hub` container, waits for `/healthz` and opens the hub |
| `pnpm hub:build` | only builds the image; the running hub stays as it is |
| `pnpm hub:seed` | adds demo workspaces, users, OpenAPI collections and long guides |
| `pnpm hub:fresh` | restarts, then seeds |
| `pnpm dev:ui` | runs the web UI on http://localhost:5173 with hot reload, `/api` proxied to that hub |
| `pnpm typecheck` | checks the types of every package |
| `pnpm test` | runs the tests of every package |

[CONTRIBUTING.md](CONTRIBUTING.md#where-things-are) lists what each folder holds.

## Contributing

Issues and pull requests are welcome. Open an issue before a large change; small fixes can go straight to a pull request. [CONTRIBUTING.md](CONTRIBUTING.md) covers the setup, the tests and pull requests.

## Security

Report a vulnerability privately, as [SECURITY.md](SECURITY.md) says, not in a public issue.

## License

[MIT](LICENSE) © Melaio
