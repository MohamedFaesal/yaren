#!/usr/bin/env bash
# Replace ALL patients, visits, appointments and invoices with demo data.
# Run on the droplet, as root, from the project folder:
#
#   bash scripts/demo-data/seed-digitalocean.sh            # preview only, changes nothing
#   bash scripts/demo-data/seed-digitalocean.sh --replace  # back up, then replace
#
# Undo:
#   bash scripts/demo-data/seed-digitalocean.sh --restore /opt/yaren-backups/<folder>
#
# The data is generated in a temporary database on the droplet. Production changes only at the
# end, in one transaction. Staff, clinics, hotels, services and prices are kept.
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MODE="${1:-preview}"; BACKUP_ROOT="${BACKUP_ROOT:-/opt/yaren-backups}"
DC=(docker compose -f docker-compose.prod.yml)
die() { echo "error: $*" >&2; exit 1; }
case "$MODE" in preview|--replace) ;; --restore) [[ -f "${2:-}/yaren.sql.gz" && -f "${2:-}/uploads.tgz" ]] || die "give the backup folder to restore" ;; *) die "unknown option $MODE" ;; esac

API="$("${DC[@]}" ps -q api)"; [[ -n "$API" ]] || die "the api container is not running; deploy first"
if docker exec "$API" grep -q "seedDummyVisits" /app/apps/api/src/modules/seed-dummy.ts; then die "the running version still re-creates demo patients on every start; deploy the latest code first"; fi
IMAGE="$(docker inspect -f '{{.Image}}' "$API")"
VOLUME="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app/apps/uploads"}}{{.Name}}{{end}}{{end}}' "$API")"; [[ -n "$VOLUME" ]] || die "uploads volume not found"
URL="$(docker exec "$API" printenv DATABASE_URL)"; export PROD_URL="${URL/sslmode=no-verify/sslmode=require}"
NET="${SEED_PROD_NETWORK:-bridge}"
# The client tools must match the server's major version.
MAJOR="$(docker run --rm --network "$NET" -e PROD_URL postgres:17-alpine sh -c 'psql "$PROD_URL" -XAtc "show server_version_num"' | cut -c1-2)"; [[ "$MAJOR" =~ ^[0-9]+$ ]] || die "could not connect to the production database"
PG="postgres:${MAJOR}-alpine"
# Without redirected input, prod must not read the terminal, or it would swallow the confirmation.
query() { prod "$1" < /dev/null; }
prod() { docker run --rm -i --network "$NET" -e PROD_URL "$PG" sh -c "$1"; }

TABLES="patients patient_visits patient_visit_triages patient_visit_encounters patient_visit_encounter_files patient_visit_investigations patient_visit_management_plans patient_visit_nurse_observations patient_visit_monitoring_assessments patient_visit_status_history patient_visit_documents patient_documents visit_report_versions invoices invoice_visits invoice_lines invoice_payments invoice_attachments notification_reads activity_logs visit_number_years patient_mrn_years appointment_number_years lab_clinics"
# Print SQL that replaces those tables with the contents of the temporary database.
swap_sql() {
  local t args=""; for t in $TABLES; do args="$args -t public.$t"; done
  echo "TRUNCATE public.${TABLES// /, public.};"
  docker exec "$TMP" sh -c "pg_dump -U postgres --data-only $args yaren_seed" | grep -vE '^\\(un)?restrict '
  docker exec "$TMP" psql -U postgres -d yaren_seed -XAtc "select format('SELECT pg_catalog.setval(''public.%s'', %s, %s);', s, v, c::text) from (select 'invoice_number_seq' s, last_value v, is_called c from public.invoice_number_seq union all select 'payment_number_seq', last_value, is_called from public.payment_number_seq) x"
}
# Replace the patient files in the uploads volume with those in $1 (staff photos and signatures stay).
swap_files() { docker run --rm -v "$VOLUME:/live" -v "$1:/new:ro" "$PG" sh -ec 'for d in visit-docs patient-docs invoices; do rm -rf "/live/$d"; if [ -d "/new/$d" ]; then cp -a "/new/$d" "/live/$d"; else mkdir -p "/live/$d"; fi; done'; }

echo "Database host: $(sed -E 's#.*@([^/:?]+).*#\1#' <<<"$PROD_URL")"
query 'psql "$PROD_URL" -X -P footer=off -c "select (select count(*) from patients) as patients, (select count(*) from patient_visits) as visits, (select count(*) from invoices) as invoices, (select count(*) from invoice_payments) as payments, (select max(created_at) from patient_visits) as last_visit" -c "select name, mrn, created_at::date as added from patients order by created_at desc limit 10"'
if [[ "$MODE" == preview ]]; then echo "Preview only, nothing changed. Run again with --replace to delete all of the above and add demo data."; exit 0; fi

WORD="DELETE ALL PATIENTS"; [[ "$MODE" == --restore ]] && WORD="RESTORE"
echo; echo "This deletes everything counted above, and the site is offline for several minutes."
read -r -p "Type $WORD to continue: " answer; [[ "$answer" == "$WORD" ]] || die "cancelled, nothing changed"

STAMP="$(date +%Y%m%d-%H%M%S)"; BACKUP="$BACKUP_ROOT/$STAMP"; WORK="$(mktemp -d)"; TMP="yaren-seed-$STAMP"; SNET="yaren-seed-$STAMP"
umask 077; mkdir -p "$BACKUP"
finish() { local code=$?; docker rm -fv "$TMP" >/dev/null 2>&1 || true; docker network rm "$SNET" >/dev/null 2>&1 || true; rm -rf "$WORK"; docker start "$API" >/dev/null || echo "Start the API yourself: docker compose -f docker-compose.prod.yml up -d" >&2; [[ $code -eq 0 ]] || echo "Stopped with an error. Backup folder: $BACKUP" >&2; }
trap finish EXIT; trap 'exit 130' INT TERM
echo "==> Stopping the API"; docker stop "$API" >/dev/null

echo "==> Backing up to $BACKUP"
query 'set -o pipefail; pg_dump --no-owner --no-acl "$PROD_URL" | gzip' > "$BACKUP/yaren.sql.gz"
docker run --rm -v "$VOLUME:/live:ro" "$PG" tar czf - -C /live . > "$BACKUP/uploads.tgz"
gzip -t "$BACKUP/yaren.sql.gz"; gzip -t "$BACKUP/uploads.tgz"
gunzip -c "$BACKUP/yaren.sql.gz" | tail -n 20 | grep -q "database dump complete" || die "the backup is incomplete"

echo "==> Starting a temporary database"
docker network create "$SNET" >/dev/null
docker run -d --name "$TMP" --network "$SNET" --network-alias seeddb -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=yaren_seed "$PG" -c fsync=off -c synchronous_commit=off >/dev/null
for _ in $(seq 1 60); do docker exec "$TMP" psql -h 127.0.0.1 -U postgres -d yaren_seed -c 'select 1' >/dev/null 2>&1 && break; sleep 1; done
SOURCE="$BACKUP"; [[ "$MODE" == --restore ]] && SOURCE="$2"
gunzip -c "$SOURCE/yaren.sql.gz" | docker exec -i "$TMP" psql -U postgres -d yaren_seed -X -q -v ON_ERROR_STOP=1 >/dev/null
mkdir "$WORK/uploads"

if [[ "$MODE" == --restore ]]; then
  tar xzf "$SOURCE/uploads.tgz" -C "$WORK/uploads"
else
  docker exec -i "$TMP" psql -U postgres -d yaren_seed -X -q -v ON_ERROR_STOP=1 -v seed_copy=1 < scripts/demo-data/prepare.sql
  echo "==> Generating demo data (about 5 to 10 minutes)"
  docker run --rm --network "$SNET" -e DATABASE_URL=postgres://postgres@seeddb:5432/yaren_seed -e JWT_SECRET=temporary-demo-generator-only \
    -v "$PWD/scripts/demo-data:/app/apps/api/demo:ro" -v "$WORK/uploads:/app/apps/uploads" -w /app/apps/api "$IMAGE" npx tsx demo/run.ts > "$BACKUP/generate.log" 2>&1 \
    || { grep -v '"level":30' "$BACKUP/generate.log" | tail -n 15 >&2; die "generating failed, production was not changed"; }
  grep -E '^\{"steps"' "$BACKUP/generate.log"
fi

echo "==> Writing to production"
swap_sql > "$WORK/swap.sql"
prod 'psql "$PROD_URL" -X -q -1 -v ON_ERROR_STOP=1 >/dev/null' < "$WORK/swap.sql"
swap_files "$WORK/uploads"
query 'psql "$PROD_URL" -X -P footer=off -c "select (select count(*) from patients) as patients, (select count(*) from patient_visits) as visits, (select count(*) from invoices) as invoices, (select count(*) from invoice_payments) as payments"'
echo "Done. Backup of the previous data: $BACKUP"
echo "Undo: bash scripts/demo-data/seed-digitalocean.sh --restore $BACKUP"
