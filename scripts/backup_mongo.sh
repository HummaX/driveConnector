#!/usr/bin/env bash
# Automated MongoDB backup script with gzip compression and rolling retention.
set -euo pipefail
umask 077

STORAGE_DIR="${STORAGE_DIR:-/mnt/storage}"
if [ -d "/backups" ]; then
  BACKUP_DIR="${BACKUP_DIR:-/backups/mongo}"
else
  BACKUP_DIR="${BACKUP_DIR:-${STORAGE_DIR}/backups/mongo}"
fi
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-7}"
STAMP="$(date -u +%Y%m%d_%H%M%S)"
TARGET="${BACKUP_DIR}/mongo_${STAMP}.archive.gz"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}" || true

if command -v mongodump >/dev/null 2>&1; then
  TMP_CFG="$(mktemp)"
  trap 'rm -f "${TMP_CFG}"' EXIT
  chmod 600 "${TMP_CFG}"
  printf 'uri: "%s"\n' "${MONGODB_URL:?MONGODB_URL is required}" > "${TMP_CFG}"
  mongodump --config="${TMP_CFG}" --archive="${TARGET}" --gzip
else
  docker exec -i -e MONGO_INITDB_ROOT_USERNAME="${MONGO_INITDB_ROOT_USERNAME:?}" \
    -e MONGO_INITDB_ROOT_PASSWORD="${MONGO_INITDB_ROOT_PASSWORD:?}" \
    media_mongodb sh -c 'mongodump --username="$MONGO_INITDB_ROOT_USERNAME" --password="$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase=admin --archive --gzip' > "${TARGET}"
fi

chmod 600 "${TARGET}" || true
find "${BACKUP_DIR}" -type f -name 'mongo_*.archive.gz' -mtime +"${RETENTION_DAYS}" -delete
echo "[backup_mongo] Saved ${TARGET} (retention ${RETENTION_DAYS}d)"
