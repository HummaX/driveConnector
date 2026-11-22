#!/usr/bin/env bash
# Linux / macOS Automated Setup Script for driveConnector
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PROJECT_ROOT}"

echo "=========================================================="
echo "driveConnector Automated Setup (Linux/macOS)"
echo "=========================================================="

# 1. Verify Python availability
if ! command -v python3 &>/dev/null; then
    echo "Error: Python 3 is not found in PATH. Please install Python 3.10+." >&2
    exit 1
fi
echo "[1/5] Detected Python: $(python3 --version)"

# 2. Virtual Environment Creation
if [ ! -d ".venv" ]; then
    echo "[2/5] Creating Python virtual environment in .venv..."
    python3 -m venv .venv
else
    echo "[2/5] Virtual environment already exists (.venv)"
fi

VENV_PYTHON="${PROJECT_ROOT}/.venv/bin/python"
VENV_PIP="${PROJECT_ROOT}/.venv/bin/pip"

# 3. Dependency Installation
echo "[3/5] Installing dependencies from backend/requirements.txt..."
"${VENV_PIP}" install --upgrade pip --quiet
"${VENV_PIP}" install -r "${PROJECT_ROOT}/backend/requirements.txt" --quiet
echo "[3/5] Dependencies installed successfully."

# 4. Environment Configuration (.env)
if [ ! -f "${PROJECT_ROOT}/.env" ]; then
    echo "[4/5] Creating .env from .env.example..."
    cp "${PROJECT_ROOT}/.env.example" "${PROJECT_ROOT}/.env"
    echo "[4/5] Created .env with default local configuration."
else
    echo "[4/5] Existing .env file found; preserving settings."
fi

# 5. Local Storage Scaffolding
echo "[5/5] Scaffolding local storage directories..."
mkdir -p "${PROJECT_ROOT}/storage/videos" \
         "${PROJECT_ROOT}/storage/metadata" \
         "${PROJECT_ROOT}/storage/config" \
         "${PROJECT_ROOT}/storage/temp"
echo "[5/5] Storage directories ready in ./storage"

echo ""
echo "=========================================================="
echo "driveConnector setup complete!"
echo "Run the test suite:  python3 run_tests.py"
echo "Start the server:    ./scripts/run.sh"
echo "=========================================================="
