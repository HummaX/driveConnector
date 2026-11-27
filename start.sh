#!/usr/bin/env bash
# All-in-one setup & launch script for driveConnector (Linux VPS / Ubuntu / Debian)
set -euo pipefail

REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cd "${REPO_ROOT}"

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  SUDO="sudo"
fi

# 1. Install Docker + Compose plugin if missing
if ! command -v docker >/dev/null 2>&1; then
  echo "[1/5] Installing Docker..."
  curl -fsSL https://get.docker.com | $SUDO sh
  $SUDO systemctl enable --now docker >/dev/null 2>&1 || true
else
  echo "[1/5] Docker already installed."
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Error: 'docker compose' plugin is required. Install docker-compose-plugin and re-run."
  exit 1
fi

# 2. Generate .env with fresh random secrets if missing
if [ ! -f ".env" ]; then
  echo "[2/5] Creating .env from .env.example..."
  cp .env.example .env
  python3 - <<'PY'
import pathlib, secrets
p = pathlib.Path(".env")
secret_keys = {
    "MONGO_INITDB_ROOT_PASSWORD",
    "MONGO_EXPRESS_PASS",
    "JWT_SECRET_KEY",
    "ADMIN_DEFAULT_PASSWORD",
    "JDOWNLOADER_PASSWORD",
}
out = []
for line in p.read_text(encoding="utf-8").splitlines():
    if "=" in line and not line.lstrip().startswith("#"):
        k, v = line.split("=", 1)
        if k.strip() in secret_keys and not v.strip():
            line = f"{k.strip()}={secrets.token_hex(24)}"
    out.append(line)
p.write_text("\n".join(out) + "\n", encoding="utf-8")
PY
else
  echo "[2/5] Existing .env found — keeping your configuration."
fi

# Read configured STORAGE_DIR / HLS_RAM_DIR safely
STORAGE_DIR="$(grep -E '^STORAGE_DIR=' .env | tail -n1 | cut -d'=' -f2- || echo '/mnt/storage')"
HLS_RAM_DIR="$(grep -E '^HLS_RAM_DIR=' .env | tail -n1 | cut -d'=' -f2- || echo '/mnt/hls-ram')"
STORAGE_DIR="${STORAGE_DIR:-/mnt/storage}"
HLS_RAM_DIR="${HLS_RAM_DIR:-/mnt/hls-ram}"

# 3. Prepare runtime folders & mount 12 GB tmpfs RAM disk for HLS chunks
echo "[3/5] Preparing storage, WireGuard, Stremio cache, and 12G tmpfs RAM disk..."
mkdir -p "${REPO_ROOT}/gluetun/wireguard" "${REPO_ROOT}/stremio-cache"
$SUDO mkdir -p "${STORAGE_DIR}"
HLS_RAM_DIR="${HLS_RAM_DIR}" bash "${REPO_ROOT}/scripts/setup-ramdisk.sh"
FSTAB_LINE="tmpfs ${HLS_RAM_DIR} tmpfs defaults,noatime,size=12G,mode=0775,uid=10001,gid=10001 0 0"
if ! grep -Fq "${HLS_RAM_DIR} " /etc/fstab 2>/dev/null; then
  echo "${FSTAB_LINE}" | $SUDO tee -a /etc/fstab >/dev/null
fi
$SUDO chown -R 10001:10001 "${REPO_ROOT}/gluetun" "${STORAGE_DIR}" "${HLS_RAM_DIR}"

# 4. Build & start the full Docker Compose stack
echo "[4/5] Building and starting containers..."
$SUDO docker compose up -d --build

# 5. Print URL and quick instructions
HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"
echo ""
echo "[5/5] driveConnector is running!"
echo "  Web UI:     http://${HOST_IP}"
echo "  API Direct: http://${HOST_IP}:8000"
echo "  Tip: Click the VPN pill in the top bar -> 'Upload .conf' to connect WireGuard right from your browser."
