#!/bin/sh
# EXAMPLE backup script for the production stack (NFR-6: daily, kept 30 days).
#
# NOTE: the scheduler now takes a nightly backup by itself (pg_dump custom format + attachments, into the
# `backups` volume, with a record, administrator notices and a quarterly restore test; docs/DEPLOYMENT.md,
# section 9). This script is kept as an OPTIONAL extra copy from the host (plain SQL, readable by any
# PostgreSQL version). It uses different file names (db-*.sql.gz), so the two never touch each other's files.
#
# Adapt the paths, then test a restore (docs/DEPLOYMENT.md, "Backups and restore").
#
# Works with the bundled database (pg_dump inside the db container) and with an
# EXTERNAL one (DATABASE_URL set in .env.production): then pg_dump runs in a throwaway
# postgres client container that connects over the network, with the password passed
# through a private temporary env file, never on a command line. If your provider does
# its own snapshots and point-in-time recovery you may rely on those for the database
# and back up only the attachments (SKIP_DB=1). PG_CLIENT_IMAGE must have a major
# version at least that of the server (default postgres:16-alpine).
#
# Writes into BACKUP_DIR:
#   db-YYYYMMDD-HHMMSS.sql.gz            pg_dump of the database
#   attachments-YYYYMMDD-HHMMSS.tar.gz   the attachments volume
# and deletes files older than KEEP_DAYS. Copy BACKUP_DIR off this machine as well,
# and keep .env.production (INTEGRATION_SECRET_KEY!) with the backups.
#
# Cron example (daily at 01:30, as the user that may run docker):
#   30 1 * * * cd /opt/issue-tracker && ./docker/backup.sh >> /var/log/issue-tracker-backup.log 2>&1
set -eu

cd "$(dirname "$0")/.."
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${KEEP_DAYS:-30}"
ENV_FILE="${ENV_FILE:-.env.production}"
PG_CLIENT_IMAGE="${PG_CLIENT_IMAGE:-postgres:16-alpine}"

# Value of a variable in the env file (last assignment wins; quotes removed).
envval() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | tr -d "\"'"; }

COMPOSE="docker compose --env-file $ENV_FILE -f docker-compose.prod.yml"
EXTERNAL=0
if [ -n "$(envval DATABASE_URL)" ]; then
  EXTERNAL=1
  COMPOSE="$COMPOSE -f docker-compose.external-db.yml"
fi
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"
umask 077

# 1. Database.
DB_FILE="db-$STAMP.sql.gz"
if [ "${SKIP_DB:-0}" = "1" ]; then
  echo "SKIP_DB=1: database not dumped (relying on the provider's snapshots)."
  DB_FILE="(skipped)"
elif [ "$EXTERNAL" = "0" ]; then
  # Bundled: pg_dump runs inside the db container, so no port is needed.
  $COMPOSE exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' \
    | gzip > "$BACKUP_DIR/$DB_FILE"
else
  # External: the app image turns DATABASE_URL into libpq variables (libpq rejects the
  # Prisma-only URL parameters); they go to a private temp file for the client container.
  ENVTMP="$(mktemp)"
  trap 'rm -f "$ENVTMP"' EXIT
  $COMPOSE run --rm --no-deps -T migrate node dist/src/commands/pg-env.js > "$ENVTMP"
  CA_MOUNT=""
  if [ -n "$(envval DB_CA_FILE)" ]; then CA_MOUNT="-v $(envval DB_CA_FILE):/certs/db-ca.crt:ro"; fi
  # shellcheck disable=SC2086
  docker run --rm --env-file "$ENVTMP" --add-host host.docker.internal:host-gateway $CA_MOUNT \
    "$PG_CLIENT_IMAGE" pg_dump --no-owner --no-acl \
    | gzip > "$BACKUP_DIR/$DB_FILE"
  rm -f "$ENVTMP"
fi
# A failed dump leaves an empty gzip stream (plain sh has no pipefail); do not keep it as a backup.
if [ "$DB_FILE" != "(skipped)" ] && [ "$(gzip -dc "$BACKUP_DIR/$DB_FILE" | head -c 100 | wc -c)" -lt 20 ]; then
  echo "ERROR: the database dump is empty; see the messages above." >&2
  rm -f "$BACKUP_DIR/$DB_FILE"
  exit 1
fi

# 2. Attachments. A throwaway container borrows the app container's volumes (read-only).
docker run --rm --volumes-from "$($COMPOSE ps -q app):ro" -v "$(cd "$BACKUP_DIR" && pwd):/backup" \
  alpine tar czf "/backup/attachments-$STAMP.tar.gz" -C /data/attachments .

# 3. Retention.
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'db-*.sql.gz' -o -name 'attachments-*.tar.gz' \) -mtime +"$KEEP_DAYS" -delete

echo "$(date -Iseconds) backup written: $DB_FILE attachments-$STAMP.tar.gz"
