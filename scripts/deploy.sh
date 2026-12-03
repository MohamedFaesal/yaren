#!/usr/bin/env bash
# Deploy Yaren production stack (API + web) with Docker Compose.
# Public HTTPS is handled by host Nginx → 127.0.0.1:8080
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

COMPOSE=(docker compose -f docker-compose.prod.yml)
ENV_FILE=".env.production"
ENV_EXAMPLE=".env.production.example"

if ! command -v docker >/dev/null 2>&1; then
  echo "error: docker is not installed or not on PATH" >&2
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "error: docker compose plugin is required" >&2
  exit 1
fi

if [[ ! -f "$ENV_FILE" ]]; then
  if [[ -f "$ENV_EXAMPLE" ]]; then
    echo "Missing $ENV_FILE."
    echo "Copy $ENV_EXAMPLE to $ENV_FILE, fill in DATABASE_URL and JWT_SECRET, then re-run:"
    echo "  cp $ENV_EXAMPLE $ENV_FILE"
  else
    echo "error: missing $ENV_FILE" >&2
  fi
  exit 1
fi

# shellcheck disable=SC1090
set -a
# shellcheck source=/dev/null
source "$ENV_FILE"
set +a

missing=()
[[ -z "${DATABASE_URL:-}" || "$DATABASE_URL" == *"CHANGE_ME"* || "$DATABASE_URL" == *"example.internal"* ]] && missing+=("DATABASE_URL")
[[ -z "${JWT_SECRET:-}" || "$JWT_SECRET" == *"replace-with"* || "$JWT_SECRET" == *"CHANGE_ME"* ]] && missing+=("JWT_SECRET")

if ((${#missing[@]} > 0)); then
  echo "error: set real values in $ENV_FILE for: ${missing[*]}" >&2
  exit 1
fi

echo "==> Building and starting production services"
"${COMPOSE[@]}" up -d --build --remove-orphans

echo "==> Waiting for API health"
healthy=0
for _ in $(seq 1 40); do
  if "${COMPOSE[@]}" exec -T api node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" >/dev/null 2>&1; then
    echo "API is healthy"
    healthy=1
    break
  fi
  sleep 2
done
if [[ "$healthy" -ne 1 ]]; then
  echo "error: API did not become healthy in time" >&2
  "${COMPOSE[@]}" logs --tail=80 api || true
  exit 1
fi

echo "==> Service status"
"${COMPOSE[@]}" ps

echo
echo "Deployed."
echo "  App (local): http://127.0.0.1:8080"
echo "  Public:      Nginx → 127.0.0.1:8080 (see deploy/nginx/operation.yaren.health.conf)"
echo "  Logs:        docker compose -f docker-compose.prod.yml logs -f"
echo "  Stop:        pnpm prod:down"
