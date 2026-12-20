<div align="center">

<img src="mobile/assets/icon.png" width="112" height="112" alt="Lumio" />

# Lumio

**Your personal cinema — stream, download, and browse ad-free anywhere.**

<p>
  <a href="https://github.com/HummaX/driveConnector/releases/download/android-latest/CloudCinema-Android.apk">
    <img src="https://img.shields.io/badge/Download_Lumio-Android_APK-8b5cf6?style=for-the-badge&logo=android&logoColor=white" alt="Download Lumio Android APK" />
  </a>
  <a href="https://github.com/HummaX/driveConnector/actions/workflows/build-android-apk.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/HummaX/driveConnector/build-android-apk.yml?style=for-the-badge&label=Build&logo=githubactions&logoColor=white" alt="Build Status" />
  </a>
</p>

</div>

---

### What Makes Lumio Special

- **Private Cinema & Vault** — Stream your Google Drive & server library with auto-matched posters, seasons, subtitles, and hidden vault controls.
- **Smooth Gesture Player** — Hold for **2× speed**, double-tap to skip, swipe for brightness & volume, auto-portrait for vertical clips, and cloud-synced **scene bookmarks**.
- **Ad-Free Browser** — Native ad & popup blocker (auto-updated weekly), one-tap popup **Block / Allow**, tab memory freeze, and smart video downloads.
- **Offline Ready & Private** — Resumable offline downloads with local thumbnails, PIN / biometric lock, recents blackout, and 1-tap in-app updates.

---

### Get Started in 2 Minutes

#### 1. Install on Android
Download **[Lumio for Android](https://github.com/HummaX/driveConnector/releases/download/android-latest/CloudCinema-Android.apk)**, open the file, and sign in. Future updates install right inside the app.

#### 2. Run Your Server
On any Ubuntu / Debian VPS with Docker:

```bash
git clone https://github.com/HummaX/driveConnector.git && cd driveConnector && bash start.sh
```

Open **`http://YOUR_SERVER_IP`** in your browser — you're live!

---

### Helpful Tips

<details>
<summary><strong>Update your server anytime</strong></summary>

```bash
cd ~/driveConnector && git pull origin main && docker compose up -d --build backend redis-worker
```

Your MongoDB users, Google Drive links, bookmarks, and blocked ad sites stay untouched.

</details>

<details>
<summary><strong>Use your own domain with free HTTPS</strong></summary>

Point your domain's `A` record to your server IP and run:

```bash
DOMAIN=app.yourdomain.com bash start.sh
```

</details>

<details>
<summary><strong>Connect Google Drive or WireGuard VPN</strong></summary>

- **Google Drive:** Open **Google Drive** in the web app → **Sign in with Google** → paste the redirected `127.0.0.1` link back in Lumio.
- **WireGuard VPN:** Open `/admin` → upload your `wg0.conf` under **WireGuard VPN & Engine** → click **Refresh**.

</details>

---

<div align="center">
  <sub>Made for fast, private, ad-free watching.</sub>
</div>
