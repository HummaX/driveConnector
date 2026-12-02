<div align="center">

<img src="mobile/assets/icon.png" width="88" height="88" alt="Cloud Cinema" />

# Cloud Cinema

**Your private Netflix — stream movies & TV shows from Google Drive or your server on any Android phone, laptop, or TV.**

<p>
  <a href="#android-app">Android App</a> •
  <a href="#what-is-cloud-cinema">Features</a> •
  <a href="#5-minute-setup">5-Minute Setup</a> •
  <a href="#how-to-connect-google-drive">Google Drive</a> •
  <a href="#how-to-connect-a-vpn-optional">VPN</a> •
  <a href="#under-the-hood">Developers</a>
</p>

<p>
  <a href="https://github.com/HummaX/driveConnector/releases/latest/download/CloudCinema-Android.apk">
    <img src="https://img.shields.io/badge/Download-Android_APK-22c55e?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK" />
  </a>
  <a href="https://github.com/HummaX/driveConnector/actions/workflows/build-android-apk.yml">
    <img src="https://github.com/HummaX/driveConnector/actions/workflows/build-android-apk.yml/badge.svg" alt="Android APK Build" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/Backend-FastAPI-09090b?style=flat-square" alt="FastAPI" />
  <img src="https://img.shields.io/badge/Frontend-React_%2B_TypeScript-09090b?style=flat-square" alt="React + TypeScript" />
  <img src="https://img.shields.io/badge/Mobile-React_Native_%2B_Expo-09090b?style=flat-square" alt="React Native + Expo" />
  <img src="https://img.shields.io/badge/Database-MongoDB-09090b?style=flat-square" alt="MongoDB" />
  <img src="https://img.shields.io/badge/Queue-Redis_%2B_SSE-09090b?style=flat-square" alt="Redis + SSE" />
  <img src="https://img.shields.io/badge/Deploy-Docker_Compose-09090b?style=flat-square" alt="Docker Compose" />
</p>

</div>

---

<a id="android-app"></a>

## Cloud Cinema Android App

Take your library everywhere with the native **Cloud Cinema** Android companion app — complete with a full-screen gesture video player, resumable download manager, built-in ad-blocking browser with stream detection, and instant account syncing.

| Link | Destination |
|---|---|
| **Direct APK Download** | [CloudCinema-Android.apk (Latest Release)](https://github.com/HummaX/driveConnector/releases/latest/download/CloudCinema-Android.apk) |
| **Release Notes & Versions** | [GitHub Releases](https://github.com/HummaX/driveConnector/releases/latest) |
| **CI Builds & Artifacts** | [Build Cloud Cinema Android APK Workflow](https://github.com/HummaX/driveConnector/actions/workflows/build-android-apk.yml) |

### Mobile Features

| Module | What You Get |
|---|---|
| **Gesture Video Player** | Quality selector (`Auto`, `Original`, `1080p`, `720p`, `480p`), `-10s`/`+10s` skip buttons, left-swipe brightness, right-swipe volume, horizontal seek swipe, double-tap ±10s, long-press `2x` boost, screen lock, aspect ratio modes, PiP, and auto-landscape lock. |
| **Offline Download Manager** | Resumable phone downloads (`Pause`, `Resume`, `Retry`, `Cancel`) with live speed & ETA, offline playback, file sharing, plus live Cloud Cinema server downloads. |
| **Ad-Blocking Browser + Sniffer** | Multi-tab built-in browser with tracker/popup/miner/hijack blocking and automatic `.mp4` / `.m3u8` / `.mpd` stream detection — play immediately, save offline, or send to your cloud library. |
| **Domain & Monthly VM Switching** | Configured to load from your custom domain or VM IP (`http://51.195.233.244` default) — change your server URL anytime inside the app without reinstalling when you rotate VMs. |

### How to Install on Android

1. Tap **[Download Android APK](https://github.com/HummaX/driveConnector/releases/latest/download/CloudCinema-Android.apk)** on your Android phone.
2. Open the downloaded `CloudCinema-Android.apk` file and allow **Install unknown apps** if prompted.
3. Launch **Cloud Cinema**, enter your domain (e.g. `https://cinema.yourdomain.com`) or server IP, and start streaming.

> [!NOTE]
> If you just pushed a mobile update and the release link is still updating while CI compiles the new binary, grab the `CloudCinema-Android-APK` artifact directly from the latest run in **[GitHub Actions](https://github.com/HummaX/driveConnector/actions/workflows/build-android-apk.yml)**.

---

<a id="what-is-cloud-cinema"></a>

## What Is Cloud Cinema?

Instead of filling up your phone storage or paying for complicated streaming platforms, **Cloud Cinema** (`driveConnector`) turns any Linux server into a fast, private media hub:

| Capability | Details |
|---|---|
| **Stream Anywhere (Phone, Laptop, TV)** | Responsive mobile & desktop player with **Dark & Light Mode**, Picture-in-Picture, Cast / AirPlay, **double-tap left/right** on phones to skip ±10s, and auto-hiding controls. |
| **Google Drive Sync & Streaming** | Connect Google Drive once, browse your videos immediately, stream directly from Drive without filling server disk, or upload local files back to Drive. |
| **Save Videos to Phone or PC** | Click **Download** on any local or Google Drive video card (or inside the player) to save directly to your device. |
| **"It Just Plays" Auto-Transcoding** | `.mkv`, HEVC/H.265, AC3, and DTS videos are detected automatically and transcoded smoothly to HLS on the fly so you only ever press **Play**. |
| **Auto-Match Posters & TV Seasons** | Cleans messy filenames like `Breaking.Bad.S01E03.1080p.BluRay.mkv`, fetches movie/TV posters, years, and ratings, and organizes episodes by **Season 1, Season 2, ...**. |
| **1-Click Subtitles** | Search and load subtitles right inside the video player (**Find Subs**), scan embedded tracks, or upload custom `.srt` / `.vtt` files. |
| **Built-In Admin Dashboard (`/admin`)** | Monitor CPU, RAM, and disk usage, manage a WireGuard VPN, inspect all users' libraries and live transfers, and clear cached files in one click. |

---

<a id="5-minute-setup"></a>

## 5-Minute Server Setup (Copy & Paste Only)

All you need is a Linux server (Ubuntu or Debian) with **Docker** installed.

<details>
<summary><strong>Don't have Docker installed yet? Click here for the 1-line install command</strong></summary>

```bash
curl -fsSL https://get.docker.com | sh
```

</details>

### Step 1 — Install & Start Everything

SSH into your server and run:

```bash
git clone https://github.com/HummaX/driveConnector.git && cd driveConnector && bash start.sh
```

> [!TIP]
> **What does `start.sh` do automatically?**
> It generates `.env` secret keys, tunes CPU & RAM settings for your server, configures a fast `4 GB` RAM buffer for smooth seeking, starts MongoDB, Redis, and all workers, and serves Cloud Cinema on port `80`.

### Step 2 — Open Your Website

Open any browser on your phone or computer (or enter the address in the Android app) and go to:

```text
http://YOUR_SERVER_IP/
```

*(Login is turned off by default so you can jump straight in. See [Optional Settings](#optional-settings) whenever you want user accounts enabled.)*

### Step 3 — Add Your First Videos

| Method | How to Do It |
|---|---|
| **Google Drive** | Click **Google Drive** in the top bar (or bottom bar on mobile) to sync your Gmail Drive library. |
| **Drag & Drop Upload** | Drag `.mp4`, `.mkv`, `.webm`, `.mov`, or `.avi` files anywhere onto the page (or click **Upload**). |
| **Video Link or Discover** | Click **Link** to paste a direct video URL, or open **Discover** to browse releases and queue server downloads with live seeder/leecher counts. |

---

<a id="how-to-connect-google-drive"></a>

## How to Connect Google Drive (3 Simple Steps)

1. Click **Google Drive** in Cloud Cinema and press **Sign in with Google**.
2. Click **Open Google Sign-In**, choose your Gmail account, and click **Allow**.
3. Copy the `http://127.0.0.1:...` URL from the redirected browser address bar, paste it back into Cloud Cinema, and click **Connect & Sync Drive**.

Once connected, your Drive videos show a **Cloud** badge — stream them directly, **Auto-Match** posters & seasons, cache copies to your server, or download them straight to your device.

---

<a id="how-to-connect-a-vpn-optional"></a>

## How to Connect a VPN (Optional)

If you use the **Discover** catalog to download releases onto your server, connect a WireGuard VPN so torrent traffic stays strictly inside the isolated VPN container:

1. Open `/admin` (click the **Admin** slider icon in the top bar).
2. Under **WireGuard VPN & Engine**, click **Upload `.conf`** and select your WireGuard config file (e.g., NordVPN `wg0.conf`).
3. Wait a few seconds and click **Refresh** to verify **VPN Connected**.

<details>
<summary><strong>Optional CLI command to check your VPN exit IP</strong></summary>

```bash
docker exec media_gluetun wget -qO- https://ipinfo.io/ip; echo
```

</details>

---

## How to Update Later

Whenever a new server update is released, run:

```bash
cd ~/driveConnector && git pull && bash start.sh
```

> [!NOTE]
> Your MongoDB database, synced movies, playlists, watch history, `.env` keys, and downloaded files are safely preserved across updates.

---

<a id="optional-settings"></a>

## Optional Settings

Customize optional settings anytime in `.env` inside `~/driveConnector`, then re-run `bash start.sh`:

| Setting in `.env` | What It Does | Example |
|---|---|---|
| `DISABLE_AUTH=false` | Enables user accounts & login (separate Drive & library per user, with full visibility in `/admin`) | `DISABLE_AUTH=false` |
| `TMDB_API_KEY` | Uses official TMDB posters, release years, and ratings for **Auto-Match** *(optional — works without a key via catalog fallback)* | `TMDB_API_KEY=your_key` |
| `OPENSUBTITLES_API_KEY` | Enhances **Find Subs** subtitle search inside the player *(optional — works without a key via OpenSubtitles v3)* | `OPENSUBTITLES_API_KEY=your_key` |

<details>
<summary><strong>Want HTTPS on your own domain (<code>https://www.driveconnector.site</code>)? Click here</strong></summary>

A ready-to-use `Caddyfile` with automatic Let's Encrypt SSL is included in the repository root. Point your domain's DNS `A` record to your server IP (use **DNS Only** if using Cloudflare), then run `start.sh` with `DOMAIN=` set (it automatically switches from `nginx` to `caddy` and persists `DOMAIN` in `.env`):

```bash
DOMAIN=www.driveconnector.site bash start.sh
```

*(Make sure ports `80` and `443` are open in your firewall so Let's Encrypt can issue and renew certificates automatically.)*

</details>

---

<a id="under-the-hood"></a>

## Under the Hood (For Developers & Power Users)

<details>
<summary><strong>Click to expand Docker architecture, web/mobile dev commands & test suites</strong></summary>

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

### Build Web Frontend (Local Dev)

```bash
cd frontend
npm install
npm run build
```

### Mobile App (Local Dev & Tests)

```bash
cd mobile
npm install --legacy-peer-deps
npx tsc --noEmit
npm test
npx expo start
```

### Run Backend Automated Test Suite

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
  - Cloud Cinema automatically detects incompatible video/audio codecs and launches background HLS transcoding as soon as you open the player. You can also click **Scan Tracks** inside the player to inspect embedded audio and subtitle tracks.
- **How do I point the Android app to a new VM IP or domain?**
  - Tap the server pill / setup button in the Android app and enter your new URL — you never need to rebuild the APK when migrating servers.
- **How do I check server logs if something gets stuck?**
  - Run `docker compose logs -f --tail=100 backend redis-worker`.
- **How do I restart everything cleanly?**
  - Run `cd ~/driveConnector && bash start.sh`.

</details>
