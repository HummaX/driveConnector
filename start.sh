#!/usr/bin/env bash
# All-in-one setup & launch script for driveConnector (Linux VPS / Ubuntu / Debian)
set -euo pipefail

REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cd "${REPO_ROOT}"

SUDO=""
SUDO_ENV=""
if [ "$(id -u)" -ne 0 ]; then
  SUDO="sudo"
  SUDO_ENV="sudo -E"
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

# 2. Ensure .env exists and backfill any missing/blank Docker Compose required secrets
echo "[2/5] Reconciling .env configuration and missing secrets..."
if [ ! -f ".env" ]; then
  cp .env.example .env
fi
python3 - <<'PY'
import os, pathlib, secrets

env_path = pathlib.Path(".env")
example_path = pathlib.Path(".env.example")
secret_keys = {
    "MONGO_INITDB_ROOT_PASSWORD",
    "MONGO_EXPRESS_PASS",
    "REDIS_PASSWORD",
    "GLUETUN_API_KEY",
    "JWT_SECRET_KEY",
    "ADMIN_DEFAULT_PASSWORD",
    "JDOWNLOADER_PASSWORD",
}
cpu_count = os.cpu_count() or 1
proc_cpus = str(round(min(float(cpu_count), max(1.0, cpu_count * 0.60)), 2))
worker_cpus = str(round(min(float(cpu_count), max(1.0, cpu_count * 0.30)), 2))
total_ram_gb = 32.0
try:
    with open("/proc/meminfo", encoding="utf-8") as mf:
        for line in mf:
            if line.startswith("MemTotal:"):
                kb = int(line.split()[1])
                total_ram_gb = round(kb / (1024 * 1024), 2)
                break
except Exception:
    pass
proc_mem_limit = f"{max(1, int(total_ram_gb * 0.45))}g"
worker_mem_limit = f"{max(1, int(total_ram_gb * 0.25))}g"
hls_ram_size = "1G" if total_ram_gb <= 4.5 else ("2G" if total_ram_gb <= 9.5 else "4G")
mongo_cache_gb = "1" if total_ram_gb <= 9.5 else ("2" if total_ram_gb <= 18.0 else "4")

always_tune_keys = {
    "TOTAL_RAM_GB": str(total_ram_gb),
    "PROCESSING_CPUS": proc_cpus,
    "PROCESSING_MEM_LIMIT": proc_mem_limit,
    "WORKER_CPUS": worker_cpus,
    "WORKER_MEM_LIMIT": worker_mem_limit,
    "HLS_RAM_SIZE": hls_ram_size,
    "MONGO_CACHE_GB": mongo_cache_gb,
}

default_non_secrets = {
    "MONGO_INITDB_ROOT_USERNAME": "admin",
    "MONGO_INITDB_DATABASE": "media_db",
    "MONGO_EXPRESS_USER": "admin",
    "ADMIN_USERNAME": "admin",
    "TOTAL_RAM_GB": str(total_ram_gb),
    "PROCESSING_CPU_RATIO": "0.90",
    "PROCESSING_RAM_RATIO": "0.90",
    "PROCESSING_DISK_RATIO": "0.90",
    "RESERVED_DISK_RATIO": "0.10",
    "PROCESSING_CPUS": proc_cpus,
    "PROCESSING_MEM_LIMIT": proc_mem_limit,
    "WORKER_CPUS": worker_cpus,
    "WORKER_MEM_LIMIT": worker_mem_limit,
    "HLS_RAM_SIZE": hls_ram_size,
    "MONGO_CACHE_GB": mongo_cache_gb,
    "FIREWALL_INPUT_PORTS": "11470,8000,8080,8888",
    "FIREWALL_OUTBOUND_SUBNETS": "172.16.0.0/12,192.168.0.0/16,10.0.0.0/8",
    "QBITTORRENT_URL": "http://gluetun:8080",
    "QBITTORRENT_DOWNLOAD_DIR": "/downloads",
    "STREMIO_SERVER_URL": "http://gluetun:11470",
}
path_keys = {"STORAGE_DIR", "HLS_RAM_DIR", "SPRITES_DIR"}

def parse_kv(lines):
    vals = {}
    for raw in lines:
        s = raw.strip()
        if "=" in s and not s.startswith("#"):
            k, v = s.split("=", 1)
            vals[k.strip()] = v.strip()
    return vals

example_lines = example_path.read_text(encoding="utf-8").splitlines() if example_path.is_file() else []
example_vals = parse_kv(example_lines)
existing_lines = env_path.read_text(encoding="utf-8").splitlines()
existing_vals = parse_kv(existing_lines)
wg_conf_path = pathlib.Path.cwd() / "gluetun" / "wireguard" / "wg0.conf"
has_vpn_configured = (wg_conf_path.is_file() and wg_conf_path.stat().st_size > 0) or bool(existing_vals.get("WIREGUARD_PRIVATE_KEY"))
default_non_secrets["VPN_HTTP_PROXY"] = "http://gluetun:8888" if has_vpn_configured else ""
env_domain = (os.environ.get("DOMAIN") or os.environ.get("SITE_DOMAIN") or "").strip()
if env_domain.startswith("http://"):
    env_domain = env_domain[7:]
elif env_domain.startswith("https://"):
    env_domain = env_domain[8:]
env_domain = env_domain.strip().strip("/")

out_lines = []
seen = set()
for raw in existing_lines:
    s = raw.strip()
    if "=" in s and not s.startswith("#"):
        k, v = s.split("=", 1)
        k = k.strip()
        v = v.strip()
        seen.add(k)
        if k == "STREMIO_SERVER_URL" and v in {"http://127.0.0.1:11470", "http://localhost:11470"}:
            v = "http://gluetun:11470"
        elif k == "FIREWALL_INPUT_PORTS" and v in {"11470,8000", "11470,8000,8080"}:
            v = "11470,8000,8080,8888"
        elif k == "VPN_HTTP_PROXY" and not v and has_vpn_configured:
            v = "http://gluetun:8888"
        elif k == "VPN_NO_PROXY" and v:
            parts = [p.strip() for p in v.split(",") if p.strip()]
            for req_host in (
                "go-streamer",
                "colab.research.google.com",
                ".colab.research.google.com",
                "colab.google",
                ".colab.google",
            ):
                if req_host not in parts:
                    parts.append(req_host)
            v = ",".join(parts)
        elif k == "FIREWALL_OUTBOUND_SUBNETS" and v == "172.16.0.0/12":
            v = "172.16.0.0/12,192.168.0.0/16,10.0.0.0/8"
        elif k == "DOMAIN" and env_domain:
            v = env_domain
        elif k in always_tune_keys:
            v = always_tune_keys[k]
        elif not v:
            if k in secret_keys:
                v = secrets.token_hex(24)
            elif k in default_non_secrets:
                v = default_non_secrets[k]
            elif k in example_vals and example_vals[k]:
                v = example_vals[k]
        if k in path_keys and v and not v.startswith("/"):
            v = str((pathlib.Path.cwd() / v).resolve())
        out_lines.append(f"{k}={v}")
    else:
        out_lines.append(raw.rstrip("\r"))

for k, ex_v in example_vals.items():
    if k not in seen:
        if k in always_tune_keys:
            ex_v = always_tune_keys[k]
        elif k in secret_keys and not ex_v:
            ex_v = secrets.token_hex(24)
        elif not ex_v and k in default_non_secrets:
            ex_v = default_non_secrets[k]
        if k in path_keys and ex_v and not ex_v.startswith("/"):
            ex_v = str((pathlib.Path.cwd() / ex_v).resolve())
        out_lines.append(f"{k}={ex_v}")
        seen.add(k)

for k in secret_keys:
    if k not in seen:
        out_lines.append(f"{k}={secrets.token_hex(24)}")
        seen.add(k)

for k, dv in default_non_secrets.items():
    if k not in seen:
        out_lines.append(f"{k}={dv}")
        seen.add(k)

if env_domain and "DOMAIN" not in seen:
    out_lines.append(f"DOMAIN={env_domain}")
    seen.add("DOMAIN")

fd = os.open(str(env_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
    fh.write("\n".join(out_lines) + "\n")
os.chmod(env_path, 0o600)
PY

# Read configured STORAGE_DIR / HLS_RAM_DIR / DOMAIN safely
STORAGE_DIR="$(grep -E '^STORAGE_DIR=' .env 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d '\r' || true)"
HLS_RAM_DIR="$(grep -E '^HLS_RAM_DIR=' .env 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d '\r' || true)"
HLS_RAM_SIZE="$(grep -E '^HLS_RAM_SIZE=' .env 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d '\r' || true)"
DOMAIN="$(grep -E '^DOMAIN=' .env 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d '\r' || true)"
if [ -z "${DOMAIN}" ]; then
  DOMAIN="$(grep -E '^SITE_DOMAIN=' .env 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d '\r' || true)"
fi
STORAGE_DIR="${STORAGE_DIR:-/mnt/storage}"
HLS_RAM_DIR="${HLS_RAM_DIR:-/mnt/hls-ram}"
HLS_RAM_SIZE="${HLS_RAM_SIZE:-4G}"

# 3. Prepare runtime folders & mount 4 GB tmpfs RAM disk for HLS chunks
echo "[3/5] Preparing storage, WireGuard, qBittorrent, Stremio cache, and ${HLS_RAM_SIZE} tmpfs RAM disk..."
mkdir -p "${REPO_ROOT}/gluetun/wireguard" "${REPO_ROOT}/stremio-cache" "${REPO_ROOT}/qbittorrent/qBittorrent"
$SUDO python3 - "${REPO_ROOT}/qbittorrent/qBittorrent/qBittorrent.conf" <<'PY'
import configparser, pathlib, sys
conf_path = pathlib.Path(sys.argv[1])
conf_path.parent.mkdir(parents=True, exist_ok=True)
cfg = configparser.ConfigParser()
cfg.optionxform = str
if conf_path.is_file():
    try:
        cfg.read(conf_path, encoding="utf-8")
    except Exception:
        pass
if not cfg.has_section("Preferences"):
    cfg.add_section("Preferences")
cfg.set("Preferences", r"WebUI\AuthSubnetWhitelistEnabled", "true")
cfg.set("Preferences", r"WebUI\AuthSubnetWhitelist", "172.16.0.0/12, 192.168.0.0/16, 10.0.0.0/8")
cfg.set("Preferences", r"WebUI\LocalHostAuth", "true")
cfg.set("Preferences", r"WebUI\CSRFProtection", "true")
cfg.set("Preferences", r"Downloads\SavePath", "/downloads/")
cfg.set("Preferences", r"Downloads\PreAllocation", "false")
cfg.set("Preferences", r"Connection\ResolvePeerCountries", "false")
if not cfg.has_section("BitTorrent"):
    cfg.add_section("BitTorrent")
cfg.set("BitTorrent", r"Session\BTProtocol", "TCP")
cfg.set("BitTorrent", r"Session\AnnounceToAllTrackers", "true")
cfg.set("BitTorrent", r"Session\AnnounceToAllTiers", "true")
cfg.set("BitTorrent", r"Session\MaxConnections", "1000")
cfg.set("BitTorrent", r"Session\MaxConnectionsPerTorrent", "300")
cfg.set("BitTorrent", r"Session\MaxUploads", "50")
cfg.set("BitTorrent", r"Session\MaxUploadsPerTorrent", "15")
cfg.set("BitTorrent", r"Session\GlobalUPSpeedLimit", "4096")
cfg.set("BitTorrent", r"Session\GlobalDLSpeedLimit", "0")
cfg.set("BitTorrent", r"Session\MaxActiveDownloads", "4")
cfg.set("BitTorrent", r"Session\AsyncIOThreadsCount", "8")
cfg.set("BitTorrent", r"Session\HashingThreadsCount", "4")
cfg.set("BitTorrent", r"Session\FilePoolSize", "500")
cfg.set("BitTorrent", r"Session\MaxConcurrentHTTPAnnounces", "100")
cfg.set("BitTorrent", r"Session\DiskIOReadMode", "EnableOSCache")
cfg.set("BitTorrent", r"Session\DiskIOWriteMode", "EnableOSCache")
cfg.set("BitTorrent", r"Session\CoalesceReadsAndWrites", "true")
with conf_path.open("w", encoding="utf-8") as fh:
    cfg.write(fh, space_around_delimiters=False)
PY
$SUDO python3 - "${REPO_ROOT}/stremio-cache/server-settings.json" <<'PY'
import json, pathlib, sys
cfg_path = pathlib.Path(sys.argv[1])
data = {}
if cfg_path.is_file():
    try:
        loaded = json.loads(cfg_path.read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            data = loaded
    except Exception:
        pass
data.update({
    "cacheSize": 10 * 1024 * 1024 * 1024,
    "btMaxConnections": 400,
    "btHandshakeTimeout": 20000,
    "btRequestTimeout": 4000,
    "btDownloadSpeedSoftLimit": 50 * 1024 * 1024,
    "btDownloadSpeedHardLimit": 200 * 1024 * 1024,
    "btMinPeersForStable": 25,
})
cfg_path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
PY
$SUDO mkdir -p "${STORAGE_DIR}" "${STORAGE_DIR}/videos" "${STORAGE_DIR}/metadata" "${STORAGE_DIR}/config" "${STORAGE_DIR}/sprites" "${STORAGE_DIR}/subtitles/drive" "${STORAGE_DIR}/subtitles/vault" "${STORAGE_DIR}/subtitles/local" "${STORAGE_DIR}/colab_profiles"
HLS_RAM_DIR="${HLS_RAM_DIR}" HLS_RAM_SIZE="${HLS_RAM_SIZE}" bash "${REPO_ROOT}/scripts/setup-ramdisk.sh"
FSTAB_LINE="tmpfs ${HLS_RAM_DIR} tmpfs defaults,noatime,size=${HLS_RAM_SIZE},mode=0775,uid=10001,gid=10001 0 0"
if ! grep -Fq "${HLS_RAM_DIR} " /etc/fstab 2>/dev/null; then
  echo "${FSTAB_LINE}" | $SUDO tee -a /etc/fstab >/dev/null
fi
$SUDO chown 10001:10001 "${STORAGE_DIR}"
$SUDO chown -R 10001:10001 "${REPO_ROOT}/gluetun" "${REPO_ROOT}/qbittorrent" "${STORAGE_DIR}/videos" "${STORAGE_DIR}/metadata" "${STORAGE_DIR}/config" "${STORAGE_DIR}/sprites" "${STORAGE_DIR}/subtitles" "${STORAGE_DIR}/colab_profiles" "${HLS_RAM_DIR}"
$SUDO chmod 700 "${STORAGE_DIR}/colab_profiles"

# 4. Export git build metadata, build & start the lean Docker Compose stack
echo "[4/5] Building and starting containers..."
export APP_GIT_COMMIT="${APP_GIT_COMMIT:-$(git rev-parse --short HEAD 2>/dev/null || echo 'main')}"
export APP_LAST_UPDATED="${APP_LAST_UPDATED:-$(git log -1 --format=%cI 2>/dev/null || date -u +%Y-%m-%dT%H:%M:%SZ)}"
# Start Gluetun BEFORE backend/workers when WireGuard config is present so the internal HTTP proxy (gluetun:8888) is ready
if [ -s "${REPO_ROOT}/gluetun/wireguard/wg0.conf" ] || grep -qE '^WIREGUARD_PRIVATE_KEY=.+' "${REPO_ROOT}/.env" 2>/dev/null; then
  $SUDO_ENV docker compose up -d gluetun || true
  sleep 2
fi
if [ -n "${DOMAIN}" ] && [ "${DOMAIN}" != ":80" ]; then
  echo "  Enabling automatic HTTPS via Caddy for: ${DOMAIN}"
  $SUDO mkdir -p "${STORAGE_DIR}/caddy/data" "${STORAGE_DIR}/caddy/config"
  $SUDO docker compose stop nginx >/dev/null 2>&1 || true
  $SUDO docker compose rm -f nginx >/dev/null 2>&1 || true
  export DOMAIN="${DOMAIN}"
  $SUDO_ENV docker compose --profile caddy up -d --build mongodb redis backend redis-worker go-streamer caddy
else
  $SUDO docker compose --profile caddy stop caddy >/dev/null 2>&1 || true
  $SUDO docker compose --profile caddy rm -f caddy >/dev/null 2>&1 || true
  $SUDO_ENV docker compose up -d --build mongodb redis backend redis-worker go-streamer nginx
fi
# Remove legacy standalone containers unless optional/legacy profile is explicitly active
$SUDO docker compose rm -sf stremio media-worker >/dev/null 2>&1 || true
if [ -s "${REPO_ROOT}/gluetun/wireguard/wg0.conf" ] || grep -qE '^WIREGUARD_PRIVATE_KEY=.+' "${REPO_ROOT}/.env" 2>/dev/null; then
  # Ensure qbittorrent & vpn-stats re-attach to gluetun's network namespace whenever gluetun is updated
  $SUDO docker compose up -d --force-recreate qbittorrent vpn-stats >/dev/null 2>&1 || true
else
  $SUDO docker compose stop qbittorrent vpn-stats gluetun >/dev/null 2>&1 || true
  echo "  Note: WireGuard wg0.conf not uploaded yet — VPN & qBittorrent paused. Upload your .conf in Admin -> VPN, then re-run 'bash start.sh'."
fi
if [ -n "${DOMAIN}" ] && [ "${DOMAIN}" != ":80" ]; then
  $SUDO_ENV docker compose --profile caddy restart caddy >/dev/null 2>&1 || true
else
  $SUDO docker compose restart nginx >/dev/null 2>&1 || true
fi

# 5. Print URL and quick instructions
HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"
echo ""
echo "[5/5] driveConnector is running!"
if [ -n "${DOMAIN}" ] && [ "${DOMAIN}" != ":80" ]; then
  echo "  Web UI:     https://${DOMAIN}"
else
  echo "  Web UI:     http://${HOST_IP}"
fi
echo "  API Direct: http://${HOST_IP}:8000"
echo "  Tip: Click the VPN pill in the top bar -> 'Upload .conf' to connect WireGuard right from your browser."
