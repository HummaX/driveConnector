<div align="center">

<img src="mobile/assets/icon.png" width="96" height="96" alt="Cloud Cinema" />

# Cloud Cinema

**Your private Netflix — stream Google Drive videos, discover movies & shows, and browse ad-free on Android.**

<p>
  <a href="https://github.com/HummaX/driveConnector/releases/download/android-latest/CloudCinema-Android.apk">
    <img src="https://img.shields.io/badge/Download-Android_APK-7c3aed?style=for-the-badge&logo=android&logoColor=white" alt="Download Android APK" />
  </a>
  <a href="https://github.com/HummaX/driveConnector/actions/workflows/build-android-apk.yml">
    <img src="https://github.com/HummaX/driveConnector/actions/workflows/build-android-apk.yml/badge.svg" alt="Build Status" />
  </a>
</p>

<p>
  <a href="#install-android-app">Android App</a> ·
  <a href="#server-setup">Server Setup</a> ·
  <a href="#connect-google-drive">Google Drive</a> ·
  <a href="#quick-guides">Guides</a>
</p>

</div>

---

## What You Get

| Feature | What It Does |
|---|---|
| **Home & Google Drive** | Plays movies & TV shows with auto-matched posters, seasons, subtitles, and 5-second next-episode auto-play. Drive videos download to your server at full speed first for zero buffering. |
| **Built-In Browser** | Blocks ads, popups, and trackers at the network level, detects videos cleanly, and saves downloads privately inside the app (never leaking to Photos). |
| **Discover Catalog** | Browse trending movies & shows and send downloads straight to your server in one tap. |
| **RG Feed** | Fast explore grid & vertical swipe viewer that starts muted with live interactive progress bars, favorites, offline saves, and a stealth toggle in Settings. |
| **Offline Downloads & 1-Tap Updates** | Pause/resume phone downloads anywhere and install new app updates right from inside the app. |

---

<a id="install-android-app"></a>

## 1. Install the Android App (30 Seconds)

1. Download **[CloudCinema-Android.apk](https://github.com/HummaX/driveConnector/releases/download/android-latest/CloudCinema-Android.apk)** on your Android phone.
2. Open the file and allow **Install unknown apps** if Android asks.
3. Open **Cloud Cinema** and sign in. New updates notify you automatically inside the app.

---

<a id="server-setup"></a>

## 2. Set Up Your Server (1 Command)

Use any fresh Ubuntu/Debian VPS.

<details>
<summary><strong>Need Docker first? Click to copy the 1-line install</strong></summary>

```bash
curl -fsSL https://get.docker.com | sh
```

</details>

Run this on your server:

```bash
git clone https://github.com/HummaX/driveConnector.git && cd driveConnector && bash start.sh
```

Then open **`http://YOUR_SERVER_IP`** in any browser or connect your Android app to it.

---

<a id="connect-google-drive"></a>

## 3. Connect Google Drive (3 Steps)

1. Open **Google Drive** in the web app and click **Sign in with Google**.
2. Choose your Gmail account and click **Allow**.
3. Copy the redirected `http://127.0.0.1:...` link from your browser address bar, paste it back in Cloud Cinema, and click **Connect**.

---

<a id="quick-guides"></a>

## Quick Guides

<details>
<summary><strong>Use your own domain with free HTTPS (SSL)</strong></summary>

Point your domain's `A` record to your server IP, open ports `80` and `443`, and run:

```bash
DOMAIN=app.yourdomain.com bash start.sh
```

</details>

<details>
<summary><strong>Update your server later</strong></summary>

Your database, library, watch progress, and `.env` keys stay safe across updates:

```bash
cd ~/driveConnector && git pull && bash start.sh
```

</details>

<details>
<summary><strong>Connect a WireGuard VPN (Optional, for Discover)</strong></summary>

1. Open `/admin` in your browser.
2. Under **WireGuard VPN & Engine**, upload your `.conf` file (for example `wg0.conf`).
3. Wait a few seconds and click **Refresh** to confirm **VPN Connected**.

</details>

<details>
<summary><strong>Developer Commands (Web, Mobile & Backend Tests)</strong></summary>

```bash
# Backend tests
python run_tests.py

# Web frontend build
cd frontend && npm install && npm run build

# Mobile typecheck & tests
cd mobile && npm install --legacy-peer-deps && npx tsc --noEmit && npm test
```

</details>
