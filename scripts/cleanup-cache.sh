#!/usr/bin/env bash
# Prune idle Stremio cache files older than 6 hours and keep total cache under 200 GB.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CACHE_DIR="${STREMIO_CACHE_DIR:-${REPO_ROOT}/stremio-cache}"
MAX_BYTES=$((200 * 1024 * 1024 * 1024))
IDLE_MINUTES="${STREMIO_CACHE_IDLE_MINUTES:-360}"

if [ ! -d "${CACHE_DIR}" ]; then
    echo "Cache directory does not exist: ${CACHE_DIR}"
    exit 0
fi

# 1. Remove idle cache files untouched for more than 6 hours (360 minutes)
find "${CACHE_DIR}" -type f -mmin "+${IDLE_MINUTES}" -delete 2>/dev/null || true
find "${CACHE_DIR}" -mindepth 1 -type d -empty -delete 2>/dev/null || true

# 2. Enforce 200 GB ceiling by deleting oldest files first
get_size_bytes() {
    du -sb "${CACHE_DIR}" 2>/dev/null | awk '{print $1}' || echo "0"
}

TOTAL_BYTES="$(get_size_bytes)"
while [ "${TOTAL_BYTES:-0}" -gt "${MAX_BYTES}" ]; do
    OLDEST_FILE="$(find "${CACHE_DIR}" -type f -printf '%T@ %p\n' 2>/dev/null | sort -n | head -n 1 | cut -d' ' -f2-)"
    if [ -z "${OLDEST_FILE}" ] || [ ! -f "${OLDEST_FILE}" ]; then
        break
    fi
    rm -f "${OLDEST_FILE}"
    TOTAL_BYTES="$(get_size_bytes)"
done

find "${CACHE_DIR}" -mindepth 1 -type d -empty -delete 2>/dev/null || true
echo "Stremio cache cleanup complete (${CACHE_DIR}: $((TOTAL_BYTES / 1024 / 1024)) MB used)"
