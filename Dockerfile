# syntax=docker/dockerfile:1.7
# Open Doc Hub (US-H1.8): the server, the web UI and the beepost CLI in one Node 22 slim image that runs as uid 10001.
#   build  everything with its dev tools, on the builder's own platform (its output is JavaScript)
#   deps   the server's production packages only, on the target platform (some are native addons)
#   final  node_modules, the bundles and the web build, read-only for the app user; only /data (HUB_DATA_DIR) is writable
ARG NODE_IMAGE=node:22-bookworm-slim
ARG PNPM_VERSION=12.23.0

FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/odf/package.json packages/odf/
COPY packages/format/package.json packages/format/
COPY packages/openapi/package.json packages/openapi/
COPY packages/runner/package.json packages/runner/
COPY packages/specs/package.json packages/specs/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/cli/package.json apps/cli/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store,sharing=locked \
    pnpm install --frozen-lockfile --store-dir /pnpm-store
COPY . .
RUN pnpm --filter @beepost-hub/web build \
 && pnpm --filter @beepost-hub/server build \
 && pnpm --filter @beepost/cli build

FROM ${NODE_IMAGE} AS deps
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/odf/package.json packages/odf/
COPY packages/format/package.json packages/format/
COPY packages/openapi/package.json packages/openapi/
COPY packages/runner/package.json packages/runner/
COPY packages/specs/package.json packages/specs/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/cli/package.json apps/cli/
# One flat node_modules the bundles resolve from: the production packages of the server and its workspace packages
# (which the CLI uses too). The workspace's own links are dropped (bundled in), and so is every source map.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store,sharing=locked \
    pnpm install --prod --frozen-lockfile --store-dir /pnpm-store --filter "@beepost-hub/server..." --config.node-linker=hoisted \
 && rm -rf node_modules/@beepost node_modules/@beepost-hub \
 && find node_modules -type f -name "*.map" -delete

FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    HUB_DATA_DIR=/data \
    HUB_PORT=8080 \
    HUB_WEB_DIR=/app/apps/web/dist
# US-H7.5: git sources run the git CLI; openssh-client for ssh remotes and deploy keys (spec H7 NFR "Image").
RUN apt-get update \
 && apt-get install -y --no-install-recommends git openssh-client ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN groupadd --gid 10001 hub \
 && useradd --uid 10001 --gid hub --no-create-home --home-dir /data --shell /usr/sbin/nologin hub \
 && mkdir /data && chown hub:hub /data && chmod 700 /data
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=build /src/apps/server/dist apps/server/dist
COPY --from=build /src/apps/web/dist apps/web/dist
COPY --from=build /src/apps/cli/dist apps/cli/dist
RUN ln -s /app/apps/cli/dist/beepost.mjs /usr/local/bin/beepost
USER 10001:10001
VOLUME ["/data"]
EXPOSE 8080
# API-HEALTH-CHECK (US-H1.8/AC2): 200 when the database and HUB_DATA_DIR are reachable
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.HUB_PORT || 8080) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--no-node-snapshot", "apps/server/dist/main.mjs"]
