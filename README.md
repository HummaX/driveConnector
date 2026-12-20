<div align="center">

<img src="mobile/assets/icon.png" width="108" height="108" alt="Cloud Cinema" style="border-radius: 24px;" />

# Cloud Cinema

**Self-hosted private streaming platform — Google Drive cinema, VPN-isolated discovery, gesture video player, and native ad-blocking Android browser.**

<p>
  <a href="https://github.com/HummaX/driveConnector/releases/download/android-latest/CloudCinema-Android.apk">
    <img src="https://img.shields.io/badge/Download-Android_APK-7c3aed?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK" />
  </a>
  <a href="https://github.com/HummaX/driveConnector/actions/workflows/build-android-apk.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/HummaX/driveConnector/build-android-apk.yml?style=for-the-badge&label=Android%20Build&logo=githubactions&logoColor=white" alt="Android Build Status" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/Go_Streamer-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go" />
  <img src="https://img.shields.io/badge/React_19-61DAFB?style=flat-square&logo=react&logoColor=09090b" alt="React" />
  <img src="https://img.shields.io/badge/Expo_Android-000020?style=flat-square&logo=expo&logoColor=white" alt="Expo" />
  <img src="https://img.shields.io/badge/MongoDB-47A248?style=flat-square&logo=mongodb&logoColor=white" alt="MongoDB" />
  <img src="https://img.shields.io/badge/WireGuard_VPN-88171A?style=flat-square&logo=wireguard&logoColor=white" alt="WireGuard" />
</p>

<p>
  <a href="#highlights">Highlights</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#android-app">Android App</a> &nbsp;·&nbsp;
  <a href="#server-setup">Server Setup</a> &nbsp;·&nbsp;
  <a href="#guides">Guides</a>
</p>

</div>

---

<a id="highlights"></a>

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Cinema &amp; Private Vault</h3>
      Stream movies and TV series from local storage or Google Drive with auto-matched posters, season grouping, scrub sprites, adaptive HLS, and 5-second next-episode auto-play. Google Drive files default to your hidden <strong>Private Vault</strong> until explicitly allowed on the main web view, with granular per-user role permissions.
    </td>
    <td width="50%" valign="top">
      <h3>Gesture Video Player</h3>
      Built on <code>expo-video</code> (ExoPlayer) with <strong>Hold-for-2× Speed</strong>, <strong>Cumulative Double-Tap Seek</strong> (<code>+10s / +20s / +30s</code>), swipe brightness/volume, automatic Portrait/Landscape detection via Android <code>MediaMetadataRetriever</code>, and MongoDB-synced <strong>Timestamp Bookmarks</strong>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Native Ad-Blocking Browser</h3>
      Multi-layer Android <code>CCAdBlockEngine</code> (45,000+ bundled domains + weekly auto-updating VPS blocklists returning HTTP <code>403</code>) paired with JS <code>fetch</code>/<code>XHR</code>/<code>sendBeacon</code> blocking, popup <strong>Block / Allow</strong> prompts saved in MongoDB, background tab hibernation (max 3 live WebViews), and a built-in video sniffer + <code>yt-dlp</code> cloud queue.
    </td>
    <td width="50%" valign="top">
      <h3>Offline Downloads &amp; Privacy</h3>
      Resumable HTTP Range downloads saved privately inside hidden app storage with instant native JPEG thumbnails and zero-data <strong>Play Offline</strong> auto-switching. Protected by PIN/Biometric App Lock, Android Recents Blackout (<code>FLAG_SECURE</code>), Quick Panic Gesture, and 1-tap in-app OTA APK updates.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Discover &amp; VPN Engine</h3>
      Browse trending movies &amp; shows and queue downloads straight to your VPS behind a Gluetun <strong>WireGuard VPN</strong> kill-switch with live SSE transfer progress and lifetime VPN bandwidth telemetry.
    </td>
    <td width="50%" valign="top">
      <h3>Zero-Lag RG Reels</h3>
      Vertical swipe viewer with TikTok-style 2-ahead video preloading, 4-ahead poster prefetching, instant local-cache switching, custom tag/creator search, and MongoDB-synced favorites &amp; follows.
    </td>
  </tr>
</table>

---

<a id="architecture"></a>

## Architecture

```mermaid
flowchart LR
    Mobile["Android App<br/>(Expo · ExoPlayer · Native AdBlock)"] --> Proxy["Nginx / Caddy<br/>(HTTPS · Zero Access Logs)"]
    Web["Web App<br/>(React · Vite · HLS.js)"] --> Proxy
    Proxy --> API["FastAPI Backend<br/>(Auth · Catalog · SSE · Adblock Feed)"]
    Proxy --> Go["Go Streamer<br/>(High-Speed Range & HLS)"]
    API --> Mongo[("MongoDB<br/>(Users · Drive · Bookmarks · Ad Rules)")]
    API --> Redis[("Redis Queue & Worker")]
    Redis --> VPN["Gluetun WireGuard VPN<br/>(qBittorrent · yt-dlp)"]
    API --> Disk[("Local Media & RAM HLS")]
```

> [!NOTE]
> All persistent personal data — user accounts, permissions, Google Drive tokens, video timestamp bookmarks, RG favorites/follows, and custom blocked ad domains — lives in **MongoDB**. Moving to a fresh VPS automatically resets stale local catalog rows while preserving your users, Drive links, and preferences.

---

<a id="android-app"></a>

## 1. Install the Android App

1. Download **[CloudCinema-Android.apk](https://github.com/HummaX/driveConnector/releases/download/android-latest/CloudCinema-Android.apk)** on your Android device.
2. Open the APK and allow **Install unknown apps** if prompted.
3. Launch **Cloud Cinema** (tap the subtle `Server:` link on Login if pointing to a custom domain) and sign in.
4. Future releases notify you automatically inside the app with **1-tap OTA updates**.

---

<a id="server-setup"></a>

## 2. Deploy the Server

Works on any fresh Ubuntu / Debian VPS with Docker.

```bash
git clone https://github.com/HummaX/driveConnector.git && cd driveConnector && bash start.sh
```

Then open **`http://YOUR_SERVER_IP`** in a browser or point the Android app to your server.

> [!TIP]
> **Fast Server Update (Zero VPN / DB Restart):**
> ```bash
> cd ~/driveConnector && git pull origin main && docker compose up -d --build backend redis-worker
> ```

---

<a id="guides"></a>

## Guides & Configuration

<details>
<summary><strong>Connect Google Drive (3 steps)</strong></summary>

1. Open **Google Drive** in the web app and click **Sign in with Google**.
2. Choose your Google account and click **Allow**.
3. Copy the redirected `http://127.0.0.1:...` URL from your browser address bar, paste it back into Cloud Cinema, and click **Connect**.

</details>

<details>
<summary><strong>Enable Free Automatic HTTPS with Your Domain</strong></summary>

Point your domain's `A` record to your VPS IP, open ports `80` and `443`, and run:

```bash
DOMAIN=app.yourdomain.com bash start.sh
```

</details>

<details>
<summary><strong>Configure WireGuard VPN (Optional, for Discover)</strong></summary>

1. Open `/admin` in the web app.
2. Under **WireGuard VPN & Engine**, upload your WireGuard `.conf` file (e.g. `wg0.conf`).
3. Wait a few seconds and click **Refresh** to verify **VPN Connected** and live VPN IP/traffic stats.

</details>

<details>
<summary><strong>Local Development & Verification Commands</strong></summary>

```bash
# Backend unit & API tests
pytest tests/ -q

# Web frontend production build
cd frontend && npm install && npm run build

# Mobile TypeScript check & unit tests
cd mobile && npm install --legacy-peer-deps && npx tsc --noEmit && npm test
```

</details>

---

<div align="center">
  <sub>Built for private, fast, ad-free personal media streaming.</sub>
</div>
