# driveConnector

Self-hosted media cinema and streaming server for **Google Drive**, **local files**, and **VPN-isolated Stremio HLS playback** — engineered for fast zero-video-transcode 4K playback and animated WebP previews.

---

## Features

- **Custom Cinema Player**: `hls.js` fMP4 playback with live **RAM-backed (`tmpfs`) 5-second HLS** seeking (`-c:v copy`), zero 4K video transcoding, multi-audio switching, and `.vtt`/`.srt` subtitles.
- **Animated Hover Previews**: Background worker queue (max 2 concurrent jobs) builds lightweight `10x10` 1 fps WebP sprite sheets with 5-frame hover scrubbing on the timeline.
- **VPN-Isolated Stremio**: Runs Stremio inside `gluetun` (`127.0.0.1:11470` loopback only — never exposed publicly).
- **Live VPN Monitor & Browser Upload**: Top bar displays live **VPN Connected/Disconnected status**, **public VPN IP**, and **connection timer** — plus one-click `.conf` / `.wireguard` upload right inside the UI.

---

## 1-Line Quick Start (Fresh Linux Server)

```bash
git clone https://github.com/HummaX/driveConnector.git && cd driveConnector && sudo bash start.sh
```

Already cloned? Update and run everything with:

```bash
sudo bash start.sh
```

`start.sh` installs Docker (if needed), generates `.env` secrets automatically, mounts a 12 GB RAM disk (`/mnt/hls-ram`), and starts MongoDB, Gluetun VPN, Stremio, Nginx, Worker, and FastAPI.

---

## Connect Your WireGuard VPN in the Browser

1. Open the dashboard (`http://<SERVER_IP>` or `http://<SERVER_IP>:8000`).
2. Click the **VPN Status pill** in the top telemetry bar (or click **Stremio**).
3. Click **Upload .conf**, select your WireGuard `.conf` / `.wireguard` file, and wait a few seconds for the live IP and timer to turn green.

> Optional: Set `STREMIO_ADDON_URL` (e.g., Torrentio manifest URL) in `.env` or paste an addon URL directly in the Stremio modal.

---

## Ports & Security

| Service | Exposure | Purpose |
|---|---|---|
| **Nginx** | Public `:80` | HTTP reverse proxy (`proxy_buffering off` for range & HLS) |
| **FastAPI Backend** | `127.0.0.1:8000` | Media catalog, `/api/hls/*`, `/api/sprites/*`, `/api/vpn/*` |
| **Stremio** | `127.0.0.1:11470` (via `gluetun`) | Torrent HTTP stream source routed strictly through VPN |
| **Gluetun Control** | `127.0.0.1:8001` | Local-only VPN status, public IP, and live reload API |
| **MongoDB** | `127.0.0.1:27017` | Catalog & job database |

Verify your VPN IP inside Stremio anytime:

```bash
docker exec media_stremio wget -qO- https://api.ipify.org; echo
```

---

## Run Tests Locally

```bash
python run_tests.py
```
