#!/usr/bin/env bash
# Dump SabLab PostgreSQL database to /opt/sablab-secrets/postgres (keeps last 14 dumps).
set -euo pipefail

DEST="${1:-/opt/sablab-secrets/postgres}"
SABLAB="${SABLAB_ROOT:-/opt/sablab}"

if [[ -f "${SABLAB}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${SABLAB}/.env"
  set +a
fi

DB_NAME="${POSTGRES_DB:-sablab}"
DB_USER="${POSTGRES_USER:-sablab}"

if ! docker inspect -f '{{.State.Running}}' sablab-postgres 2>/dev/null | grep -q true; then
  echo "sablab-postgres is not running — skipping DB backup" >&2
  exit 0
fi

mkdir -p "${DEST}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${DEST}/${DB_NAME}-${STAMP}.sql.gz"

docker exec sablab-postgres pg_dump -U "${DB_USER}" -d "${DB_NAME}" --clean --if-exists | gzip > "${OUT}"
chmod 600 "${OUT}"

# Keep the 14 most recent backups
ls -1t "${DEST}/${DB_NAME}"-*.sql.gz 2>/dev/null | tail -n +15 | xargs -r rm -f
echo "PostgreSQL backup saved to ${OUT}"
