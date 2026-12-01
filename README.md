<div align="center">

# Cloud Cinema (`driveConnector`)

**Your own private Netflix — stream movies & TV shows from Google Drive or your server on any phone, laptop, or TV.**

![FastAPI](https://img.shields.io/badge/Backend-FastAPI-09090b?style=flat-square)
![React + TypeScript](https://img.shields.io/badge/Frontend-React_%2B_TypeScript-09090b?style=flat-square)
![MongoDB](https://img.shields.io/badge/Database-MongoDB-09090b?style=flat-square)
![Redis](https://img.shields.io/badge/Queue-Redis_%2B_SSE-09090b?style=flat-square)
![Docker](https://img.shields.io/badge/Deploy-Docker_Compose-09090b?style=flat-square)
![Theme](https://img.shields.io/badge/UI-Dark_%26_Light_Mode-09090b?style=flat-square)

</div>

---

## What Is Cloud Cinema?

Instead of storing huge movie files on your phone or paying for complicated cloud streaming apps, **Cloud Cinema** gives you a clean, fast, private movie website on your own server:

- **Stream Anywhere (Phone, Laptop, TV)** — Responsive mobile & desktop player with **Dark & Light Mode**, Picture-in-Picture, Cast / AirPlay, **double-tap left/right** on phones to skip ±10s, and auto-hiding controls.
- **Google Drive Sync & Streaming** — Connect your Google Drive once, browse your videos immediately, stream straight from Google Drive without filling your server's disk, or upload local files to Drive.
- **Save Videos to Your Phone or PC** — Click the **Download** button on any local or Google Drive video card (or inside the player) to download the file straight to your device.
- **"It Just Plays" Auto-Transcoding** — `.mkv`, HEVC/H.265, AC3, and DTS videos are detected automatically and converted smoothly on the fly so you only ever press **Play**.
- **Auto-Match Posters & TV Seasons** — Cleans up messy filenames like `Breaking.Bad.S01E03.1080p.BluRay.mkv`, fetches movie/TV posters, years, and ratings, and groups TV episodes neatly by **Season 1, Season 2, ...**.
- **1-Click Subtitles** — Search and load subtitles right inside the video player (**Find Subs**), or upload your own `.srt` / `.vtt` file.
- **Built-In Admin Dashboard (`/admin`)** — Check CPU, RAM, and disk usage, connect a WireGuard VPN, view all users' movies and live downloads, and clear cached files in one click.

---

## 5-Minute Setup (Copy & Paste Only)

All you need is a Linux server (Ubuntu or Debian) with **Docker** installed.

<details>
<summary><strong>Don't have Docker installed yet? Click here for the 1-line install command</strong></summary>

```bash
curl -fsSL https://get.docker.com | sh
```

</details>

### Step 1 — Install & Start Everything

SSH into your server and paste this single command:

```bash
git clone https://github.com/HummaX/driveConnector.git && cd driveConnector && bash start.sh
```

> **What does `start.sh` do automatically?**
> It creates your `.env` secret keys, tunes CPU & RAM settings for your server, sets up a fast `4 GB` RAM buffer for smooth seeking, starts all background workers and MongoDB, and opens the web app on port `80`.

### Step 2 — Open Your Website

Open any browser on your phone or computer and go to:

```text
http://YOUR_SERVER_IP/
```

*(Login is turned off by default so you can jump straight in. See [Turning Account Login On](#optional-settings) whenever you're ready to invite friends or family.)*

### Step 3 — Add Your First Videos

Choose whichever way is easiest for you:

| Method | How to do it |
|---|---|
| **Google Drive** | Click **Google Drive** in the top bar (or bottom bar on mobile) to sync your Gmail Drive library. |
| **Drag & Drop Upload** | Drag `.mp4`, `.mkv`, `.webm`, `.mov`, or `.avi` files anywhere onto the page (or click **Upload**). |
| **Video Link or Discover** | Click **Link** to paste a direct video URL, or scroll down to **Discover Movies & Shows**. |

---

## How to Connect Google Drive (3 Simple Steps)

1. Click **Google Drive** in Cloud Cinema and press **Sign in with Google**.
2. Click **Open Google Sign-In**, choose your Gmail account, and click **Allow**.
3. Copy the `http://127.0.0.1:...` link from the redirected browser address bar, paste it back into Cloud Cinema, and click **Connect & Sync Drive**.

Once connected, your Drive videos appear with a **Cloud** badge. You can stream them directly, **Auto-Match** posters & TV seasons, save a copy to your server, or download them straight to your phone/laptop.

---

## How to Connect a VPN (Optional)

If you use the **Discover** catalog to download releases to your server, connect a WireGuard VPN so downloads stay private inside the isolated VPN container:

1. Open `/admin` (click the **Admin** slider icon in the top bar).
2. Under **WireGuard VPN & Engine**, click **Upload `.conf`** and choose your WireGuard config file (e.g., NordVPN `wg0.conf`).
3. Click **Refresh** after a few seconds to confirm **VPN Connected**.

<details>
<summary><strong>Optional CLI command to check your VPN IP from the terminal</strong></summary>

```bash
docker exec media_gluetun wget -qO- https://ipinfo.io/ip; echo
```

</details>

---

## How to Update Later

Whenever a new update is released, run this command on your server:

```bash
cd ~/driveConnector && git pull && bash start.sh
```

Your MongoDB database, synced movies, playlists, watch history, `.env` keys, and downloaded files are safely preserved across updates.

---

## Optional Settings

You can customize optional features anytime in `.env` inside `~/driveConnector`, then re-run `bash start.sh`:

| Setting in `.env` | What it does | Example |
|---|---|---|
| `DISABLE_AUTH=false` | Turns on user accounts & login screen (separate Drive & library per user, with full visibility in `/admin`) | `DISABLE_AUTH=false` |
| `TMDB_API_KEY` | Uses official TMDB posters, release years, and ratings for **Auto-Match** *(optional — works without a key via Cinemeta fallback)* | `TMDB_API_KEY=your_key` |
| `OPENSUBTITLES_API_KEY` | Enhances **Find Subs** subtitle search inside the video player *(optional — works without a key via OpenSubtitles v3)* | `OPENSUBTITLES_API_KEY=your_key` |

<details>
<summary><strong>Want HTTPS on your own domain (<code>https://cinema.yourdomain.com</code>)? Click here</strong></summary>

A ready-to-use `Caddyfile` with automatic Let's Encrypt SSL is included in the repository root. Set your domain in `.env` (`SITE_DOMAIN=cinema.yourdomain.com`), point your DNS A-record to your server IP, stop the `nginx` container or use the `caddy` profile:

```bash
docker compose stop nginx
docker compose --profile caddy up -d
```

</details>

---

## Under the Hood (For Developers & Power Users)

<details>
<summary><strong>Click to expand Docker services, backup script, frontend build & test suite commands</strong></summary>

### Docker Services (`docker-compose.yml`)

| Service | Purpose |
|---|---|
| **`nginx`** | Public reverse proxy (`:80`) with zero-buffering streaming for HTTP Range, HLS, and live SSE |
| **`backend`** | FastAPI server (media catalog, range/proxy streaming, signed URLs, HLS manager, TMDB/subtitle lookup, serves Vite React SPA for `/` & `/admin`) |
| **`redis`** | Persistent transfer state & background job queue + live SSE event pub/sub |
| **`redis-worker`** | Dedicated background worker executing Drive downloads, uploads, URL downloads, and FFmpeg metadata jobs |
| **`media-worker`** | Dedicated FFmpeg processing worker |
| **`mongodb`** | Persistent storage for videos, user accounts, playlists, browser sessions, and Drive settings |
| **`gluetun`** | WireGuard VPN kill-switch container |
| **`qbittorrent`** | Torrent download engine routed strictly through `gluetun` (`network_mode: "service:gluetun"`) |

Optional profiles:
- `caddy` — Automatic HTTPS reverse proxy (`Caddyfile`)
- `backup` — Nightly encrypted MongoDB backup runner (`scripts/backup_mongo.sh`)
- `optional` — `mongo-express`, `stremio`, `jdownloader` (`docker compose --profile optional up -d`)

### Build Frontend Manually (Local Dev)

```bash
cd frontend
npm install
npm run build
```

### Run Automated Test Suite

```bash
python run_tests.py
```

</details>

---

## Quick Troubleshooting FAQ

<details>
<summary><strong>Click to expand common questions & quick fixes</strong></summary>

- **The page won't load after starting**
  - Wait ~20 seconds on first boot while Docker finishes building and MongoDB initializes. Check container status with `docker compose ps`.
- **A video uploaded in `.mkv` or HEVC had no sound before**
  - Cloud Cinema now automatically detects incompatible video/audio codecs and launches background HLS transcoding as soon as you open the player. You can also click **Scan Tracks** inside the player to inspect embedded audio and subtitle tracks.
- **How do I check server logs if something gets stuck?**
  - Run `docker compose logs -f --tail=100 backend redis-worker`.
- **How do I restart everything cleanly?**
  - Run `cd ~/driveConnector && bash start.sh`.

</details>
