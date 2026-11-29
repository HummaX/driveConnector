#!/usr/bin/env bash
# Automated MongoDB backup script with gzip compression and rolling retention.
set -euo pipefail

STORAGE_DIR="${STORAGE_DIR:-/mnt/storage}"
BACKUP_DIR="${BACKUP_DIR:-${STORAGE_DIR}/backups/mongo}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-7}"
STAMP="$(date -u +%Y%m%d_%H%M%S)"
TARGET="${BACKUP_DIR}/mongo_${STAMP}.archive.gz"

mkdir -p "${BACKUP_DIR}"

if command -v mongodump >/dev/null 2>&1; then
  mongodump --uri="${MONGODB_URL:?MONGODB_URL is required}" --archive="${TARGET}" --gzip
else
  docker exec media_mongodb mongodump \
    --username="${MONGO_INITDB_ROOT_USERNAME:?}" \
    --password="${MONGO_INITDB_ROOT_PASSWORD:?}" \
    --authenticationDatabase=admin \
    --archive --gzip > "${TARGET}"
fi

find "${BACKUP_DIR}" -type f -name 'mongo_*.archive.gz' -mtime +"${RETENTION_DAYS}" -delete
echo "[backup_mongo] Saved ${TARGET} (retention ${RETENTION_DAYS}d)"
