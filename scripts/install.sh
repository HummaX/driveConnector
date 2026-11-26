#!/usr/bin/env bash
# ==============================================================================
# driveConnector 1-Line Autonomous Production Installer (Ubuntu / Debian / Linux)
# Zero-Login Media Streaming & Cloud Processing Node
# ==============================================================================
set -euo pipefail

INSTALL_DIR="${HOME}/driveConnector"
PORT="${PORT:-8000}"

echo "=========================================================="
echo " Starting driveConnector 1-Line Autonomous Installation"
echo " Target Directory: ${INSTALL_DIR}"
echo " Port:             ${PORT}"
echo " Auth Mode:        Zero-Login (Public Streaming)"
echo "=========================================================="

# 1. Install System Dependencies
if command -v apt-get &>/dev/null; then
    echo "[1/6] Installing system packages (python3, ffmpeg, git)..."
    if [ "$(id -u)" -eq 0 ]; then
        apt-get update -qq && apt-get install -y -qq git python3 python3-venv python3-pip ffmpeg curl
    else
        sudo apt-get update -qq && sudo apt-get install -y -qq git python3 python3-venv python3-pip ffmpeg curl
    fi
fi

# 2. Clone or Update Repository
echo "[2/6] Syncing driveConnector repository..."
if [ -d "${INSTALL_DIR}/.git" ]; then
    cd "${INSTALL_DIR}"
    git fetch origin main
    git checkout main
    git pull origin main
else
    git clone -b main https://github.com/HummaX/driveConnector.git "${INSTALL_DIR}"
    cd "${INSTALL_DIR}"
fi

# 3. Create Python Virtual Environment & Install Dependencies
echo "[3/6] Setting up virtual environment and Python dependencies..."
python3 -m venv .venv
.venv/bin/pip install --upgrade pip --quiet
.venv/bin/pip install -r backend/requirements.txt --quiet

# 4. Scaffolding Storage & Environment Config
echo "[4/6] Initializing storage directories and .env configuration..."
mkdir -p storage/videos storage/metadata storage/config storage/temp

if [ ! -f .env ]; then
    cp .env.example .env
fi
# Point STORAGE_DIR to the user's accessible storage directory instead of /mnt/storage
sed -i "s|^STORAGE_DIR=.*|STORAGE_DIR=${INSTALL_DIR}/storage|" .env
sed -i "s|^PORT=.*|PORT=${PORT}|" .env
if [ -n "${MONGODB_URL:-}" ]; then
    if grep -q '^MONGODB_URL=' .env; then
        sed -i "s|^MONGODB_URL=.*|MONGODB_URL=${MONGODB_URL}|" .env
    else
        echo "MONGODB_URL=${MONGODB_URL}" >> .env
    fi
fi
if [ -n "${DATABASE_NAME:-}" ]; then
    if grep -q '^DATABASE_NAME=' .env; then
        sed -i "s|^DATABASE_NAME=.*|DATABASE_NAME=${DATABASE_NAME}|" .env
    else
        echo "DATABASE_NAME=${DATABASE_NAME}" >> .env
    fi
fi

# Open firewall port if ufw or iptables are active
if command -v ufw &>/dev/null; then
    if [ "$(id -u)" -eq 0 ]; then
        ufw allow "${PORT}/tcp" || true
    else
        sudo ufw allow "${PORT}/tcp" || true
    fi
fi
if command -v iptables &>/dev/null; then
    if [ "$(id -u)" -eq 0 ]; then
        iptables -I INPUT -p tcp --dport "${PORT}" -j ACCEPT || true
    else
        sudo iptables -I INPUT -p tcp --dport "${PORT}" -j ACCEPT || true
    fi
fi

# 5. Set Up Systemd Background Service
echo "[5/6] Registering and starting background systemd service..."
SERVICE_FILE="/etc/systemd/system/driveconnector.service"
CURRENT_USER="$(whoami)"
CPU_CORES="$(nproc 2>/dev/null || echo 1)"
CPU_QUOTA="$(( CPU_CORES * 90 ))%"

SERVICE_CONTENT="[Unit]
Description=driveConnector Media Streaming Server
After=network.target

[Service]
Type=simple
User=${CURRENT_USER}
WorkingDirectory=${INSTALL_DIR}
Environment=\"PATH=${INSTALL_DIR}/.venv/bin:/usr/local/bin:/usr/bin\"
ExecStart=${INSTALL_DIR}/.venv/bin/uvicorn backend.app:app --host 0.0.0.0 --port ${PORT}
CPUQuota=${CPU_QUOTA}
MemoryHigh=90%
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target"

if [ "$(id -u)" -eq 0 ]; then
    echo "${SERVICE_CONTENT}" > "${SERVICE_FILE}"
    systemctl daemon-reload
    systemctl enable driveconnector
    systemctl restart driveconnector
else
    echo "${SERVICE_CONTENT}" | sudo tee "${SERVICE_FILE}" >/dev/null
    sudo systemctl daemon-reload
    sudo systemctl enable driveconnector
    sudo systemctl restart driveconnector
fi

# 6. Fetch Public IP
SERVER_IP="$(curl -s --max-time 3 https://api.ipify.org || hostname -I | awk '{print $1}')"

echo ""
echo "=========================================================="
echo " driveConnector is ONLINE and running 24/7!"
echo "=========================================================="
echo " Access URL:      http://${SERVER_IP}:${PORT}"
echo " Login:           REMOVED (Direct instant access)"
echo " Service Status:  systemctl status driveconnector"
echo " View Logs:       journalctl -u driveconnector -f"
echo "=========================================================="
