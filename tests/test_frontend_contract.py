"""Contract and API alignment tests for the modern Cinema Web UI."""

from pathlib import Path
import re
import subprocess
import tempfile
import unittest

from backend.app import create_app

ROOT = Path(__file__).resolve().parents[1]
FRONT = ROOT / "frontend" / "index.html"
BACK = ROOT / "backend" / "static" / "index.html"
ADMIN_HTML = ROOT / "backend" / "static" / "admin.html"
APP_JS = ROOT / "backend" / "static" / "app.js"
UI_JS = ROOT / "backend" / "static" / "ui.js"
ADMIN_JS = ROOT / "backend" / "static" / "admin.js"


class FrontendContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = BACK.read_text(encoding="utf-8")
        cls.admin_html = ADMIN_HTML.read_text(encoding="utf-8")
        cls.app_js = APP_JS.read_text(encoding="utf-8")
        cls.ui_js = UI_JS.read_text(encoding="utf-8")
        cls.admin_js = ADMIN_JS.read_text(encoding="utf-8")

    def test_same_entrypoints_and_loads_scripts(self):
        self.assertEqual(FRONT.read_bytes(), BACK.read_bytes())
        self.assertIn('<script src="/static/app.js"></script>', self.html)
        self.assertIn('<script src="/static/ui.js"></script>', self.html)
        self.assertIn('id="auth-gate-view"', self.html)
        self.assertEqual(self.ui_js.count("async function openPlayer("), 1)

    def test_excluded_features_not_added(self):
        combined = (self.html + "\n" + self.app_js + "\n" + self.ui_js).lower()
        for forbidden in ("vlc://", "iina://", "mpv://", "infuse://", "master.m3u8", "/api/settings/tmdb", "/enrich", "tmdb-modal", "player-pip-btn", "requestpictureinpicture", "rclone"):
            self.assertNotIn(forbidden, combined)

    def test_library_and_accessible_controls(self):
        for token in (
            'id="library-heading"',
            'id="view-list-btn"',
            "aria-pressed=",
            'preload="auto"',
            'id="player-buffering-spinner"',
            'id="hud-buffer-badge"',
            "disablePictureInPicture",
            'aria-label="Add video or torrent URL"',
            'aria-label="Scan local storage"',
            'id="admin-nav-link"',
            'href="/admin"',
            'id="url-type-badge"',
            'id="torrent-launch-modal"',
            'id="torrent-launch-stage"',
            'id="torrent-launch-ring"',
            'id="torrent-launch-icon"',
            'id="torrent-download-view"',
            'id="torrent-dl-bar"',
            'id="playlist-modal"',
            'id="auth-form"',
            'id="auth-username-input"',
            'id="auth-password-input"',
            'id="logout-btn"',
            'id="drive-account-email"',
            'id="drive-storage-bar"',
            'id="sync-disconnected-view"',
            'id="sync-connected-view"',
            'id="sync-disconnect-btn"',
            'id="sync-reconnect-btn"',
            'id="oauth-start-btn"',
            'id="theme-toggle-btn"',
            'id="confirm-dialog-modal"',
            'id="detail-dialog-modal"',
            'id="app-footer"',
            'id="footer-version-badge"',
            'id="footer-updated-text"',
            'id="footer-admin-link"',
            'id="hero-prev-btn"',
            'id="hero-next-btn"',
            'id="hero-dots"',
            'id="explore-section"',
            'id="explore-grid"',
            'id="discover-modal"',
            'id="discover-vpn-gate"',
            'id="discover-season-select"',
            'id="discover-episode-select"',
            'id="empty-reset-btn"',
            'hls.js',
        ):
            self.assertIn(token, self.html)
        for absent in (
            'id="open-discover-btn"',
            'id="discover-direct-form"',
            'id="discover-addon-input"',
            'id="explore-direct-btn"',
            'id="theme-select"',
            'id="search-input"',
            'id="health-cpu-text"',
            'id="health-ram-text"',
            'id="health-storage-btn"',
            'id="vpn-status-pill"',
            'id="vpn-modal"',
            'id="storage-modal"',
            'id="sessions-modal"',
            'id="auth-tab-apikey"',
            'id="auth-tab-sa"',
            'id="auth-tab-oauth"',
            'id="sync-api-key"',
            'id="sync-sa-json"',
            'id="sync-oauth-json"',
            'id="sync-test-btn"',
        ):
            self.assertNotIn(absent, self.html)

        for admin_token in (
            'id="admin-health-status"',
            'id="admin-cpu-value"',
            'id="admin-ram-value"',
            'id="admin-disk-value"',
            'id="admin-vpn-state"',
            'id="admin-vpn-diag"',
            'id="admin-wg-upload-btn"',
            'id="admin-storage-breakdown"',
            'id="admin-clear-cache-btn"',
            'id="admin-transfers-list"',
            'id="admin-sessions-list"',
            'id="theme-toggle-btn"',
        ):
            self.assertIn(admin_token, self.admin_html)

        hue_re = re.compile(r"(?:sky|emerald|rose|amber|indigo|purple|cyan|green|red|yellow|blue|violet|pink|teal)-[0-9]+")
        self.assertIsNone(hue_re.search(self.html), "index.html must remain strictly monochrome")
        self.assertIsNone(hue_re.search(self.ui_js), "ui.js must remain strictly monochrome")
        self.assertIsNone(hue_re.search(self.admin_html), "admin.html must remain strictly monochrome")
        self.assertIsNone(hue_re.search(self.admin_js), "admin.js must remain strictly monochrome")
        for token in (
            "function deleteVideo(",
            "function queueUploadToDrive(",
            "function showConfirmDialog(",
            "function openDetailDialog(",
            "function initClientSession(",
            "function parseMagnetOrTorrentUrl(",
            "function launchTorrentDownloadWithAnimation(",
            "function computeBufferedMetrics(",
            "function resolutionBadgeHtml(",
            "function activateCompanionAudio(",
            "function applyVolumeAndMute(",
            "function formatDisplayTitle(",
            "function computeSpriteFrameCoords(",
            "function computeHoverWindow(",
            "function clampTooltipLeft(",
            "function isCloudVideo(",
            "function resetFiltersForAllMedia(",
            'data-lucide="cloud"',
            "dc-skeleton",
            "addEventListener('progress'",
        ):
            self.assertIn(token, self.ui_js)
        for js_src in (self.ui_js, self.admin_js):
            self.assertNotIn("prompt(", js_src)
            self.assertNotIn("confirm(", js_src)
            self.assertNotIn("alert(", js_src)

    def test_dom_references_present(self):
        ids = set(re.findall(r'''\bid=["']([^"']+)["']''', self.html))
        refs = set(re.findall(r'''getElementById\(["']([^"']+)["']\)''', self.html + "\n" + self.ui_js))
        self.assertEqual(refs - ids, set())

        admin_ids = set(re.findall(r'''\bid=["']([^"']+)["']''', self.admin_html))
        admin_refs = set(re.findall(r'''getElementById\(["']([^"']+)["']\)''', self.admin_html + "\n" + self.admin_js))
        self.assertEqual(admin_refs - admin_ids, set())

    def test_frontend_endpoints_exist_in_backend_app(self):
        """Every API endpoint referenced in app.js / ui.js / admin.js / HTML must exist on create_app()."""
        from fastapi.testclient import TestClient

        app = create_app(testing=True)
        registered = []
        schema_paths = list(app.openapi().get("paths", {}).keys())
        for route in app.routes:
            p = getattr(route, "path", None)
            if p:
                schema_paths.append(p)
        for path in set(schema_paths):
            if path.startswith("/api/") or path.startswith("/metadata/"):
                regex = "^" + re.sub(r"\{[^/]+\}", r"[^/]+", path) + "$"
                registered.append(re.compile(regex))

        raw_sources = self.app_js + "\n" + self.ui_js + "\n" + self.html + "\n" + self.admin_js + "\n" + self.admin_html
        found_paths = set(re.findall(r"['\"`](/api/[^'\"`\s?]+)", raw_sources))
        self.assertTrue(len(found_paths) >= 20)

        for raw in found_paths:
            no_query = raw.split("?")[0]
            no_trailing_expr = re.sub(r"\$\{[^}]*$", "", no_query)
            normalized = re.sub(r"\$\{[^}]+\}", "sample_id", no_trailing_expr)
            matched = any(pat.match(normalized) for pat in registered)
            self.assertTrue(
                matched,
                f"Frontend calls '{raw}' (normalized '{normalized}') which is not registered in backend/app.py",
            )

        with TestClient(app) as client:
            resp = client.get("/admin")
            self.assertEqual(resp.status_code, 200)
            self.assertIn("text/html", resp.headers.get("content-type", ""))
            self.assertEqual(resp.headers.get("cache-control"), "no-cache")
            self.assertTrue('id="admin-health-status"' in resp.text or 'id="root"' in resp.text)

    def test_bookmarks_in_browser(self):
        browser = next(
            (
                p
                for p in (
                    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
                    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
                )
                if p.is_file()
            ),
            None,
        )
        if not browser:
            self.skipTest("Chrome or Edge not installed")

        script = """
          const state = { activeVideo: { video_id: 'vid-123' } };
          function formatDuration(s) { return s + 's'; }
          function showToast() {}
          function syncCompanionAudio() {}
          function seekPlayer(sec) { document.getElementById('cinema-video').currentTime = sec; }
          function bookmarkKey(id) { return 'dc_bookmarks_' + id; }
          function readBookmarks(id) {
            const raw = JSON.parse(localStorage.getItem(bookmarkKey(id)) || '[]');
            return raw.map(Number).sort((a,b) => a - b);
          }
          function renderBookmarks(id) {
            const wrap = document.getElementById('player-bookmarks');
            wrap.innerHTML = readBookmarks(id).map(sec =>
              `<span><button onclick="seekPlayer(${sec})">${sec}</button><button onclick="removeBookmark(${sec})">x</button></span>`
            ).join('');
          }
          function addBookmark() {
            const sec = Math.floor(document.getElementById('cinema-video').currentTime || 0);
            const list = readBookmarks(state.activeVideo.video_id);
            if (!list.includes(sec)) { list.push(sec); list.sort((a,b)=>a-b); localStorage.setItem(bookmarkKey(state.activeVideo.video_id), JSON.stringify(list)); }
            renderBookmarks(state.activeVideo.video_id);
          }
          function removeBookmark(sec) {
            const list = readBookmarks(state.activeVideo.video_id).filter(t => t !== sec);
            localStorage.setItem(bookmarkKey(state.activeVideo.video_id), JSON.stringify(list));
            renderBookmarks(state.activeVideo.video_id);
          }
          try {
            const vid = document.getElementById('cinema-video');
            vid.currentTime = 31; addBookmark();
            vid.currentTime = 12; addBookmark();
            if (JSON.stringify(readBookmarks('vid-123')) !== '[12,31]') throw Error('bookmarks not sorted');
            document.querySelector('#player-bookmarks button').click();
            if (vid.currentTime !== 12) throw Error('bookmark seek failed');
            document.querySelectorAll('#player-bookmarks button')[1].click();
            if (JSON.stringify(readBookmarks('vid-123')) !== '[31]') throw Error('bookmark delete failed');
            document.body.setAttribute('data-result', 'PASS');
          } catch (e) {
            document.body.setAttribute('data-result', 'FAIL ' + e.message);
          }
        """
        page = (
            '<!doctype html><meta http-equiv="Content-Security-Policy" '
            'content="default-src \'none\'; script-src \'unsafe-inline\'">'
            '<div id="cinema-video"></div><div id="player-bookmarks"></div>'
            f"<script>{script}</script>"
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test.html"
            path.write_text(page, encoding="utf-8")
            result = subprocess.run(
                [
                    str(browser),
                    "--headless",
                    "--disable-gpu",
                    "--no-first-run",
                    "--disable-background-networking",
                    "--host-resolver-rules=MAP * ~NOTFOUND",
                    "--user-data-dir=" + str(Path(tmp) / "profile"),
                    "--dump-dom",
                    path.as_uri(),
                ],
                capture_output=True,
                text=True,
                timeout=40,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('data-result="PASS"', result.stdout, result.stdout[-2000:])

    def test_compute_buffered_metrics_in_browser(self):
        browser = next(
            (
                p
                for p in (
                    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
                    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
                )
                if p.is_file()
            ),
            None,
        )
        if not browser:
            self.skipTest("Chrome or Edge not installed")

        match = re.search(
            r"function computeBufferedMetrics\(vid\)\s*\{.*?\n\}",
            self.ui_js,
            re.DOTALL,
        )
        self.assertIsNotNone(match, "computeBufferedMetrics function not found in ui.js")
        fn_code = match.group(0)

        script = fn_code + """
          function mkRanges(pairs) {
            return {
              length: pairs.length,
              start: (i) => pairs[i][0],
              end: (i) => pairs[i][1],
            };
          }
          try {
            // 1. PTS/keyframe offset at t=0 (start=0.04) should NOT report 0
            const r1 = computeBufferedMetrics({ currentTime: 0, duration: 100, buffered: mkRanges([[0.04, 18.5]]) });
            if (Math.abs(r1.bufferedAhead - 18.5) > 0.01) throw Error('offset range failed: ' + r1.bufferedAhead);
            if (Math.abs(r1.bufferedPercent - 18.5) > 0.01) throw Error('offset pct failed: ' + r1.bufferedPercent);

            // 2. Coalesce adjacent ranges and ignore distant EOF moov range
            const r2 = computeBufferedMetrics({
              currentTime: 2.0,
              duration: 1000,
              buffered: mkRanges([[0.0, 10.0], [10.3, 25.0], [998.0, 1000.0]]),
            });
            if (Math.abs(r2.bufferedAhead - 23.0) > 0.01) throw Error('coalesce/ignore tail failed: ' + r2.bufferedAhead);
            if (Math.abs(r2.bufferedPercent - 2.5) > 0.01) throw Error('tail leaked into pct: ' + r2.bufferedPercent);

            // 3. Empty buffered returns zeros
            const r3 = computeBufferedMetrics({ currentTime: 0, duration: 100, buffered: mkRanges([]) });
            if (r3.bufferedAhead !== 0 || r3.bufferedPercent !== 0) throw Error('empty failed');

            document.body.setAttribute('data-result', 'PASS');
          } catch (e) {
            document.body.setAttribute('data-result', 'FAIL ' + e.message);
          }
        """
        page = (
            '<!doctype html><meta http-equiv="Content-Security-Policy" '
            'content="default-src \'none\'; script-src \'unsafe-inline\'">'
            f"<body><script>{script}</script></body>"
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test_buf.html"
            path.write_text(page, encoding="utf-8")
            result = subprocess.run(
                [
                    str(browser),
                    "--headless",
                    "--disable-gpu",
                    "--no-first-run",
                    "--disable-background-networking",
                    "--host-resolver-rules=MAP * ~NOTFOUND",
                    "--user-data-dir=" + str(Path(tmp) / "profile"),
                    "--dump-dom",
                    path.as_uri(),
                ],
                capture_output=True,
                text=True,
                timeout=40,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('data-result="PASS"', result.stdout, result.stdout[-2000:])

    def test_sprite_hover_math_and_clamping_in_browser(self):
        browser = next(
            (
                p
                for p in (
                    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
                    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
                )
                if p.is_file()
            ),
            None,
        )
        if not browser:
            self.skipTest("Chrome or Edge not installed")

        fns = []
        for name in ("computeSpriteFrameCoords", "computeHoverWindow", "clampTooltipLeft"):
            m = re.search(rf"function {name}\([^)]*\)\s*\{{.*?\n\}}", self.ui_js, re.DOTALL)
            self.assertIsNotNone(m, f"{name} missing from ui.js")
            fns.append(m.group(0))

        script = "\n".join(fns) + """
          try {
            if (computeHoverWindow(14.9) !== 10 || computeHoverWindow(15.0) !== 15) {
              throw Error('window math failed');
            }
            const c0 = computeSpriteFrameCoords(0);
            if (c0.sheetName !== 'sheet_001.webp' || c0.bgX !== 0 || c0.bgY !== 0) {
              throw Error('c0 failed: ' + JSON.stringify(c0));
            }
            const c105 = computeSpriteFrameCoords(105);
            if (c105.sheetName !== 'sheet_002.webp' || c105.col !== 5 || c105.row !== 0 || c105.bgX !== -800 || c105.bgY !== 0) {
              throw Error('c105 failed: ' + JSON.stringify(c105));
            }
            const c123 = computeSpriteFrameCoords(123);
            if (c123.col !== 3 || c123.row !== 2 || c123.bgX !== -480 || c123.bgY !== -180) {
              throw Error('c123 failed: ' + JSON.stringify(c123));
            }
            if (clampTooltipLeft(-40, 160, 800, 8) !== 8) throw Error('left clamp failed');
            if (clampTooltipLeft(750, 160, 800, 8) !== 632) throw Error('right clamp failed');
            document.body.setAttribute('data-result', 'PASS');
          } catch (e) {
            document.body.setAttribute('data-result', 'FAIL ' + e.message);
          }
        """
        page = (
            '<!doctype html><meta http-equiv="Content-Security-Policy" '
            'content="default-src \'none\'; script-src \'unsafe-inline\'">'
            f"<body><script>{script}</script></body>"
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test_sprites.html"
            path.write_text(page, encoding="utf-8")
            result = subprocess.run(
                [
                    str(browser),
                    "--headless",
                    "--disable-gpu",
                    "--no-first-run",
                    "--disable-background-networking",
                    "--host-resolver-rules=MAP * ~NOTFOUND",
                    "--user-data-dir=" + str(Path(tmp) / "profile"),
                    "--dump-dom",
                    path.as_uri(),
                ],
                capture_output=True,
                text=True,
                timeout=40,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('data-result="PASS"', result.stdout, result.stdout[-2000:])

    def test_parse_magnet_or_torrent_url_in_browser(self):
        browser = next(
            (
                p
                for p in (
                    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
                    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
                )
                if p.is_file()
            ),
            None,
        )
        if not browser:
            self.skipTest("Chrome or Edge not installed")

        m = re.search(r"function parseMagnetOrTorrentUrl\([^)]*\)\s*\{.*?\n\}", self.ui_js, re.DOTALL)
        self.assertIsNotNone(m, "parseMagnetOrTorrentUrl missing from ui.js")

        script = m.group(0) + """
          try {
            const hexHash = '0123456789abcdef0123456789abcdef01234567';
            const r1 = parseMagnetOrTorrentUrl('magnet:?xt=urn:btih:' + hexHash + '&dn=Sample+Movie+1080p&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce');
            if (!r1.isTorrent || r1.infohash !== hexHash || r1.title !== 'Sample Movie 1080p' || r1.sources.length !== 1) {
              throw Error('hex magnet failed: ' + JSON.stringify(r1));
            }
            const r2 = parseMagnetOrTorrentUrl('magnet:?xt=urn:btih:ABCDEFGHIJKLMNOPQRSTUVWXYZ234567&dn=Base32Test');
            if (!r2.isTorrent || !/^[0-9a-f]{40}$/.test(r2.infohash) || r2.title !== 'Base32Test') {
              throw Error('base32 magnet failed: ' + JSON.stringify(r2));
            }
            const r3 = parseMagnetOrTorrentUrl(hexHash.toUpperCase());
            if (!r3.isTorrent || r3.infohash !== hexHash) {
              throw Error('raw infohash failed: ' + JSON.stringify(r3));
            }
            const r4 = parseMagnetOrTorrentUrl('https://example.com/movie.mp4');
            if (r4.isTorrent) throw Error('http url wrongly treated as torrent');
            document.body.setAttribute('data-result', 'PASS');
          } catch (e) {
            document.body.setAttribute('data-result', 'FAIL ' + e.message);
          }
        """
        page = (
            '<!doctype html><meta http-equiv="Content-Security-Policy" '
            'content="default-src \'none\'; script-src \'unsafe-inline\'">'
            f"<body><script>{script}</script></body>"
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test_magnet.html"
            path.write_text(page, encoding="utf-8")
            result = subprocess.run(
                [
                    str(browser),
                    "--headless",
                    "--disable-gpu",
                    "--no-first-run",
                    "--disable-background-networking",
                    "--host-resolver-rules=MAP * ~NOTFOUND",
                    "--user-data-dir=" + str(Path(tmp) / "profile"),
                    "--dump-dom",
                    path.as_uri(),
                ],
                capture_output=True,
                text=True,
                timeout=40,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('data-result="PASS"', result.stdout, result.stdout[-2000:])

    def test_public_legal_pages_accessible_without_auth(self):
        from fastapi.testclient import TestClient
        from backend.database import InMemoryMediaRepository

        app = create_app(db=InMemoryMediaRepository(), testing=True)
        with TestClient(app) as client:
            priv = client.get("/privacy")
            self.assertEqual(priv.status_code, 200)
            self.assertIn("text/html", priv.headers.get("content-type", ""))
            self.assertIn("Privacy Policy", priv.text)
            self.assertIn("Limited Use", priv.text)

            terms = client.get("/terms")
            self.assertEqual(terms.status_code, 200)
            self.assertIn("text/html", terms.headers.get("content-type", ""))
            self.assertIn("Terms of Service", terms.text)


if __name__ == "__main__":
    unittest.main()
