#!/usr/bin/env bash
# Local review helpers: the hub in Docker (docker-compose.yml + .env) and the web UI under Vite with hot reload.
#   scripts/dev.sh ui        Vite on http://localhost:5173 (HMR), /api proxied to the Docker hub on HUB_PORT
#   scripts/dev.sh build     only build the image (HUB_IMAGE, default open-doc-hub:local)
#   scripts/dev.sh restart   rebuild the image, recreate the hub container, wait for /healthz, open the browser
#   scripts/dev.sh seed      fill the running hub with demo data (apps/server/scripts/seed.mjs)
#   scripts/dev.sh fresh     restart, then seed
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [ -f .env ]; then set -a; . ./.env; set +a; fi
export HUB_IMAGE="${HUB_IMAGE:-open-doc-hub:local}"
HUB_URL="${HUB_URL:-http://localhost:${HUB_PORT:-8080}}"
export HUB_URL

healthy() { curl -fsS "$HUB_URL/healthz" >/dev/null 2>&1; }

wait_healthy() {
  printf 'waiting for %s/healthz' "$HUB_URL"
  for _ in $(seq 1 60); do
    if healthy; then echo " ok"; return 0; fi
    printf '.'; sleep 1
  done
  echo " timed out"
  docker compose logs hub --tail 30
  return 1
}

# Free space in Docker's VM, in GB (the build needs a few for node_modules and the pnpm store).
free_gb() { docker run --rm alpine df -k / 2>/dev/null | awk 'NR==2 { print int($4 / 1048576) }'; }

build() {
  echo "building $HUB_IMAGE"
  if ! docker build -t "$HUB_IMAGE" .; then
    echo "build failed. If it says 'no space left on device': docker builder prune -af && docker image prune -f, or raise Docker Desktop's disk limit" >&2
    exit 1
  fi
}

restart() {
  local free
  free="$(free_gb)"
  if [ -n "$free" ] && [ "$free" -lt 4 ]; then
    echo "Docker VM has ${free} GB free: pruning the build cache"
    docker builder prune -f >/dev/null
  fi
  build
  # the previous build of the tag is now dangling
  docker image prune -f >/dev/null
  docker compose up -d db
  docker compose up -d --no-deps --force-recreate hub
  wait_healthy
}

seed() {
  healthy || { echo "the hub at $HUB_URL is not up: run scripts/dev.sh restart first" >&2; exit 1; }
  node apps/server/scripts/seed.mjs
}

ui() {
  healthy || echo "warning: the hub at $HUB_URL is not up, /api calls will fail (scripts/dev.sh restart)" >&2
  echo "Vite with /api -> $HUB_URL"
  exec pnpm --filter @beepost-hub/web exec vite --open
}

case "${1:-}" in
  ui) ui ;;
  build) build ;;
  restart) restart; open "$HUB_URL" 2>/dev/null || true ;;
  seed) seed ;;
  fresh) restart; seed; open "$HUB_URL" 2>/dev/null || true ;;
  *) sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
