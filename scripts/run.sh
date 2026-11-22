#!/usr/bin/env bash
# Linux / macOS Run Script for driveConnector
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PROJECT_ROOT}"

MODE="${1:-local}"
PORT="${2:-8000}"

if [ "${MODE}" = "docker" ]; then
    echo "Starting driveConnector with Docker Compose..."
    docker compose up --build
else
    echo "Starting driveConnector in native local mode on http://localhost:${PORT}..."
    if [ -f "${PROJECT_ROOT}/.venv/bin/uvicorn" ]; then
        UVICORN_BIN="${PROJECT_ROOT}/.venv/bin/uvicorn"
    else
        UVICORN_BIN="uvicorn"
    fi

    exec "${UVICORN_BIN}" backend.app:app --host 0.0.0.0 --port "${PORT}" --reload
fi
