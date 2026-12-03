#!/usr/bin/env bash
# Deploy Yaren to a DigitalOcean Droplet with Docker Compose.
#
# Required:
#   DEPLOY_HOST=your.droplet.ip.or.domain
#
# Optional:
#   DEPLOY_USER=root                 (default: root)
#   DEPLOY_PATH=/opt/yaren           (default: /opt/yaren)
#   DEPLOY_SSH_KEY=~/.ssh/id_ed25519 (default: ssh agent / default key)
#   DEPLOY_ENV=1                     (also upload local .env.production)
#
# Example:
#   DEPLOY_HOST=164.92.x.x pnpm deploy:do
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DEPLOY_HOST="${DEPLOY_HOST:-}"
DEPLOY_USER="${DEPLOY_USER:-root}"
DEPLOY_PATH="${DEPLOY_PATH:-/opt/yaren}"
DEPLOY_ENV="${DEPLOY_ENV:-0}"
SSH_OPTS=(-o StrictHostKeyChecking=accept-new)
if [[ -n "${DEPLOY_SSH_KEY:-}" ]]; then
  SSH_OPTS+=(-i "$DEPLOY_SSH_KEY")
fi

if [[ -z "$DEPLOY_HOST" ]]; then
  echo "error: set DEPLOY_HOST to your DigitalOcean droplet IP or hostname" >&2
  echo "  DEPLOY_HOST=164.92.x.x pnpm deploy:do" >&2
  exit 1
fi

if ! command -v rsync >/dev/null 2>&1; then
  echo "error: rsync is required on this machine" >&2
  exit 1
fi

REMOTE="${DEPLOY_USER}@${DEPLOY_HOST}"
SSH_BASE=(ssh "${SSH_OPTS[@]}")
ssh_cmd() { "${SSH_BASE[@]}" "$REMOTE" "$@"; }
# Quote each SSH opt so keys with spaces still work when passed to rsync -e.
RSYNC_SSH="ssh"
for opt in "${SSH_OPTS[@]}"; do
  RSYNC_SSH+=" $(printf '%q' "$opt")"
done
rsync_cmd() { rsync -az --delete -e "$RSYNC_SSH" "$@"; }

echo "==> Checking SSH access to $REMOTE"
ssh_cmd "docker compose version >/dev/null && mkdir -p '$DEPLOY_PATH'"

echo "==> Syncing project to $REMOTE:$DEPLOY_PATH"
RSYNC_EXCLUDES=(
  --exclude .git
  --exclude node_modules
  --exclude '**/node_modules'
  --exclude apps/web/dist
  --exclude apps/uploads
  --exclude .env
  --exclude .env.local
  --exclude .DS_Store
  --exclude 'agent-transcripts'
  --exclude '.cursor'
)
if [[ "$DEPLOY_ENV" != "1" ]]; then
  RSYNC_EXCLUDES+=(--exclude .env.production)
fi

rsync_cmd "${RSYNC_EXCLUDES[@]}" "$ROOT/" "$REMOTE:$DEPLOY_PATH/"

echo "==> Ensuring .env.production on droplet"
ssh_cmd "cd '$DEPLOY_PATH' &&
  if [[ ! -f .env.production ]]; then
    cp .env.production.example .env.production
    echo 'Created .env.production from example — edit DATABASE_URL and JWT_SECRET on the droplet, then re-run deploy.' >&2
    exit 2
  fi
  if grep -Eq 'CHANGE_ME|example\\.internal|replace-with-a-long-random-secret' .env.production; then
    echo 'error: .env.production still has placeholder values. Edit it on the droplet first.' >&2
    exit 2
  fi"

echo "==> Ensuring Docker network \"yaren\" exists (for Caddy)"
ssh_cmd "docker network inspect yaren >/dev/null 2>&1 || docker network create yaren"

echo "==> Building and starting containers on droplet"
ssh_cmd "cd '$DEPLOY_PATH' &&
  docker compose -f docker-compose.prod.yml -f docker-compose.prod.do.yml up -d --build --remove-orphans"

echo "==> Waiting for API health"
healthy=0
for _ in $(seq 1 45); do
  if ssh_cmd "cd '$DEPLOY_PATH' && docker compose -f docker-compose.prod.yml -f docker-compose.prod.do.yml exec -T api node -e \"fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))\"" >/dev/null 2>&1; then
    echo "API is healthy"
    healthy=1
    break
  fi
  sleep 2
done
if [[ "$healthy" -ne 1 ]]; then
  echo "error: API did not become healthy in time. Check logs on the droplet." >&2
  ssh_cmd "cd '$DEPLOY_PATH' && docker compose -f docker-compose.prod.yml -f docker-compose.prod.do.yml logs --tail=80 api" || true
  exit 1
fi

echo "==> Service status"
ssh_cmd "cd '$DEPLOY_PATH' && docker compose -f docker-compose.prod.yml -f docker-compose.prod.do.yml ps"

echo
echo "Deployed to DigitalOcean droplet $DEPLOY_HOST"
echo "  App path:  $DEPLOY_PATH"
echo "  Web (internal): http://web:80 on Docker network \"yaren\""
echo "  Point Caddy at web:80, API proxy /api* and /uploads* to api:3000"
echo "  Logs: ssh $REMOTE 'cd $DEPLOY_PATH && docker compose -f docker-compose.prod.yml -f docker-compose.prod.do.yml logs -f'"
