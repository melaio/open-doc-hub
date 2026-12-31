#!/usr/bin/env bash
# US-H1.8: the checks of the Docker image and of the compose stack. CI's image job runs them; they run the same way
# locally, from any folder, with a .env beside docker-compose.yml and HUB_IMAGE naming the image under test:
#   image [name]     AC1: uid 10001, Node 22, no dev dependency, no source map, /app read-only and /data writable
#   up [seconds]     AC2 + AC3: docker compose up -d; the hub healthy within that time (60); the migrations ran
#   db-down          AC2: GET /healthz is 503 while Postgres is stopped, 200 again once it is back
#   mock             AC4: the hub with HUB_RUN_ALLOW=127.0.0.1/32, and apps/web/e2e/mock-api.mjs on its own loopback
#   persist <file>   AC6: after down && up the admin signs in, the workspace is listed and the notebook exports <file>
set -euo pipefail
cd "$(dirname "$0")/../.."

HUB_URL=${HUB_URL:-http://127.0.0.1:${HUB_PORT:-8080}}
ROUNDTRIP=${ROUNDTRIP:-roundtrip/ci/example-get.json}
MOCK_PORT=${MOCK_PORT:-8788}

fail() {
  echo "✗ $*" >&2
  exit 1
}
hub_id() { docker compose ps -q hub; }
health_of() {
  local id
  id=$(hub_id)
  if [ -n "$id" ]; then docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id"; else echo none; fi
}

# Docker's health of the hub is "healthy" and GET /healthz answers 200, at most $1 s after $2 (epoch seconds).
wait_healthy() {
  local limit=$1 start=$2 state
  while :; do
    state=$(health_of)
    if [ "$state" = healthy ] && curl -fsS -o /dev/null "$HUB_URL/healthz"; then
      echo "✓ hub healthy $(($(date +%s) - start)) s after start; GET /healthz: $(curl -fsS "$HUB_URL/healthz")"
      return 0
    fi
    if (($(date +%s) - start >= limit)); then
      docker compose ps >&2
      docker compose logs --tail 80 hub >&2
      fail "the hub isn't healthy within $limit s (Docker health: ${state:-none})"
    fi
    sleep 1
  done
}

# GET /healthz answers $1 within $2 s.
wait_status() {
  local want=$1 limit=$2 start code
  start=$(date +%s)
  while :; do
    code=$(curl -s -o /dev/null -w '%{http_code}' "$HUB_URL/healthz" || true)
    if [ "$code" = "$want" ]; then return 0; fi
    if (($(date +%s) - start >= limit)); then fail "GET /healthz answers $code, not $want, after $limit s"; fi
    sleep 1
  done
}

image() {
  local img=${1:-${HUB_IMAGE:?give an image name or set HUB_IMAGE}} uid node maps dev found apps
  uid=$(docker run --rm --entrypoint id "$img" -u)
  [ "$uid" = 10001 ] || fail "the container runs as uid $uid, not 10001"
  node=$(docker run --rm --entrypoint node "$img" -v)
  [[ $node == v22.* ]] || fail "Node $node, not 22"
  maps=$(docker run --rm --entrypoint find "$img" /app -name '*.map')
  [ -z "$maps" ] || fail "source maps in the image: $maps"
  # Our devDependencies, type packages aside (some production packages depend on @types/* themselves).
  # One that a package in the image depends on is a production package too (ajv: a devDependency of odf, and fastify's).
  dev=$(node -e '
    const fs = require("fs");
    const files = ["package.json", ...["apps", "packages"].flatMap((d) => fs.readdirSync(d).map((x) => `${d}/${x}/package.json`))];
    const names = new Set(files.filter((f) => fs.existsSync(f)).flatMap((f) => Object.keys(JSON.parse(fs.readFileSync(f, "utf8")).devDependencies ?? {})));
    console.log([...names].filter((n) => !n.startsWith("@types/")).sort().join(" "));')
  # shellcheck disable=SC2086
  found=$(docker run --rm --entrypoint node "$img" -e '
    const fs = require("fs");
    const root = "/app/node_modules/";
    const needed = new Set();
    for (const f of fs.readdirSync(root, { recursive: true })) {
      if (!/(^|\/)node_modules\/(@[^/]+\/)?[^/]+\/package\.json$/.test(`node_modules/${f}`)) continue;
      for (const d of Object.keys(JSON.parse(fs.readFileSync(root + f, "utf8")).dependencies ?? {})) needed.add(d);
    }
    console.log(process.argv.slice(1).filter((d) => fs.existsSync(root + d) && !needed.has(d)).join(" "));' $dev)
  [ -z "$found" ] || fail "dev dependencies in the image: $found"
  docker run --rm --entrypoint sh "$img" -c 'touch /app/x 2>/dev/null || touch /app/node_modules/x 2>/dev/null || touch /app/apps/server/dist/x 2>/dev/null' &&
    fail "uid 10001 can write in /app"
  docker run --rm --entrypoint sh "$img" -c 'touch /data/x' || fail "uid 10001 can't write in /data"
  apps=$(docker run --rm --entrypoint sh "$img" -c 'cd /app/apps && ls -d */*')
  echo "✓ $img: uid $uid, Node $node, no source map, none of our $(wc -w <<<"$dev" | tr -d ' ') dev dependencies ($dev),"
  echo "  /app read-only and /data writable for uid 10001; /app/apps holds only:" $apps
  echo "  HEALTHCHECK $(docker image inspect -f '{{json .Config.Healthcheck.Test}}' "$img")"
  echo "  beepost on the PATH: $(docker run --rm --entrypoint beepost "$img" --help 2>&1 | head -n 1)"
}

up() {
  local limit=${1:-60} start tables
  start=$(date +%s)
  docker compose up -d
  wait_healthy "$limit" "$start"
  tables=$(docker compose exec -T db psql -U hub -d hub -tAc "select string_agg(table_name, ' ' order by table_name) from information_schema.tables where table_schema = 'public'")
  [ -n "$tables" ] || fail "no table in Postgres: the migrations didn't run"
  echo "✓ migrations ran; Postgres tables: $tables"
}

db_down() {
  docker compose stop db
  wait_status 503 15
  echo "✓ Postgres stopped: GET /healthz → 503 $(curl -s "$HUB_URL/healthz")"
  docker compose start db
  wait_status 200 60
  echo "✓ Postgres back: GET /healthz → 200 $(curl -s "$HUB_URL/healthz")"
}

mock() {
  local start
  start=$(date +%s)
  HUB_RUN_ALLOW=127.0.0.1/32 docker compose up -d hub
  wait_healthy 60 "$start"
  docker rm -f e2e-mock >/dev/null 2>&1 || true
  docker run -d --name e2e-mock --network "container:$(hub_id)" -v "$PWD/apps/web/e2e:/e2e:ro" -e MOCK_PORT="$MOCK_PORT" \
    node:22-bookworm-slim node /e2e/mock-api.mjs >/dev/null
  for _ in $(seq 1 30); do
    if docker compose exec -T hub node -e "fetch('http://127.0.0.1:$MOCK_PORT/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; then
      echo "✓ mock API on the hub's own loopback (127.0.0.1:$MOCK_PORT), allowed by HUB_RUN_ALLOW"
      return 0
    fi
    sleep 1
  done
  docker logs e2e-mock >&2
  fail "the mock API doesn't answer"
}

persist() {
  local expected=${1:?persist <the file exported before>} ws col file jar out start list
  IFS=/ read -r ws col file <<<"$ROUNDTRIP"
  [ -s "$expected" ] || fail "no exported file at $expected"
  docker rm -f e2e-mock >/dev/null 2>&1 || true
  docker compose down
  start=$(date +%s)
  docker compose up -d
  wait_healthy 60 "$start"
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
  jar=$(mktemp)
  out=$(mktemp)
  curl -fsS -c "$jar" -o /dev/null -H 'content-type: application/json' \
    --data "$(node -e 'console.log(JSON.stringify({ email: process.env.HUB_ADMIN_EMAIL, password: process.env.HUB_ADMIN_PASSWORD }))')" \
    "$HUB_URL/api/auth/login" || fail "the admin can't sign in after down && up"
  echo "✓ the admin signs in (users in the db volume)"
  list=$(curl -fsS -b "$jar" "$HUB_URL/api/workspaces") || fail "API-WORKSPACE-LIST failed"
  [[ $list == *"$ws"* ]] || fail "workspace $ws is gone: $list"
  echo "✓ workspace $ws is still listed (db volume)"
  curl -fsS -b "$jar" -o "$out" "$HUB_URL/api/workspaces/$ws/collections/$col/export/$file" || fail "$ROUNDTRIP can't be exported"
  cmp "$expected" "$out" || fail "$ROUNDTRIP changed across down && up"
  echo "✓ $ROUNDTRIP: the same $(wc -c <"$out" | tr -d ' ') bytes as before down (hub-data volume)"
  docker volume ls --filter label=com.docker.compose.project=open-doc-hub --format '  volume {{.Name}}'
}

case "${1:-}" in
  image) shift; image "$@" ;;
  up) shift; up "$@" ;;
  db-down) db_down ;;
  mock) mock ;;
  persist) shift; persist "$@" ;;
  *) sed -n '2,9p' "$0" >&2; exit 2 ;;
esac
