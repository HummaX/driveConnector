# driveConnector v2.1.0

Self-hosted cinema streaming & media server combining **Google Drive sync**, **local library range streaming**, and **WireGuard-isolated qBittorrent downloads** behind a sleek monochrome Dark/Light web UI.

---

## Core Architecture (6 Containers)

| Service | Exposure | Purpose |
|---|---|---|
| **Nginx** (`nginx:alpine`) | Public `:80` | Reverse proxy with dynamic Docker DNS (`resolver 127.0.0.11`) and zero buffering for Range/HLS/uploads |
| **Backend** (`FastAPI`) | `127.0.0.1:8000` | Media catalog CRUD, Cinemeta/TorrentsDB/Peerflix search, regex release parser, qBittorrent & VPN control, Range streaming |
| **Media Worker** (`Python/FFmpeg`) | Internal | Poster generation, audio/subtitle demuxing, WebP sprite sheets |
| **MongoDB** (`mongo:7.0`) | `127.0.0.1:27017` | Persistent catalog, playlists, progress & browser session history |
| **Gluetun** (`qmcgaw/gluetun`) | `127.0.0.1:8001`, `127.0.0.1:8080` | WireGuard kill-switch firewall + HTTP control & IP verification |
| **qBittorrent** (`linuxserver/qbittorrent`) | Via `service:gluetun` | Multi-peer rarest-first torrent engine writing directly to `${STORAGE_DIR}/videos` |

*(Optional containers `stremio`, `jdownloader`, and `mongo-express` are disabled by default under `profiles: ["optional"]` — run `docker compose --profile optional up -d` if ever needed.)*

---

## Key Features

- **VPN-Isolated Torrent Engine (`Gluetun + qBittorrent`)**: Searches public addon JSON APIs (`TorrentsDB`, `Peerflix`, `Torrentio`) directly from FastAPI, cleans release names and codec/audio badges with regex, downloads directly through WireGuard into `/mnt/storage/videos`, and resumes in-flight jobs automatically across container restarts.
- **Full Transfer Controls**: Live Active Transfers drawer with **Pause**, **Resume**, **Cancel / Dismiss**, **Retry**, and **Clear Finished**.
- **In-UI WireGuard Manager & Diagnostics**: Upload a `.conf` / `.wireguard` profile right from the top VPN pill (with automatic NordVPN server-specific IP resolution), view country flag, city, live connection timer, tunnel verification, and qBittorrent readiness.
- **Monochrome Cinema Player & Spotlight**: Dark/Light theme, multi-audio track switching, `.vtt`/`.srt` subtitles, WebP timeline scrubbing previews, and Hero Spotlight slideshow.
- **Per-Browser Sessions & Continue Watching**: Tracks per-browser IP change logs and keeps Continue Watching isolated per browser.

---

## 1-Line Quick Start & Update (Linux Server)

Fresh install:

```bash
git clone https://github.com/HummaX/driveConnector.git && cd driveConnector && bash start.sh
```

Update to latest release:

```bash
cd ~/driveConnector
git pull
bash start.sh
```

`start.sh` generates `.env` secrets, balances CPU/RAM limits, configures qBittorrent + a `4 GB` `/mnt/hls-ram` tmpfs RAM disk, removes legacy optional `stremio` containers, and brings up all 6 core services.

---

## Connect Your WireGuard VPN

1. Open `http://<SERVER_IP>/` in your browser.
2. Click the **VPN** pill in the top telemetry bar.
3. Click **Upload .conf**, select your WireGuard config (for example `nl1289-nordvpn.conf`), then click **Refresh** after a few seconds to verify **Tunnel Verified · qBittorrent Ready**.

Verify the VPN tunnel from CLI anytime:

```bash
docker exec media_gluetun wget -qO- https://ipinfo.io/ip; echo
```

---

## Run Tests

```bash
python run_tests.py
```
