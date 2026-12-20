"""Tests for hidden adult/vault isolation across API, SSE transfers, continue-watching, and secret route."""

import asyncio
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

from backend.auth import hash_password, rate_limiter
from backend.metadata import (
    compute_dhash_from_gray9x8,
    dhash_hamming_distance,
    visual_fingerprints_match,
)
from backend.transfer_jobs import (
    _build_ytdlp_ingest_command,
    _sanitize_http_headers,
    run_download_url_job,
)
from tests.fixtures import get_test_client


class SecretVaultTests(unittest.TestCase):
    def setUp(self):
        initial_videos = [
            {
                "video_id": "pub-vid-1",
                "title": "Public Documentary",
                "file_size_bytes": 1000000,
                "status": "LOCAL_READY",
                "folder_path": "Docs",
                "owner_username": "admin",
                "is_hidden": False,
            },
            {
                "video_id": "sec-vid-1",
                "title": "Secret Vault Clip",
                "file_size_bytes": 2000000,
                "status": "LOCAL_READY",
                "folder_path": "PrivateVault",
                "owner_username": "admin",
                "is_hidden": True,
            },
        ]
        self.client, self.repo, self.settings, _ = get_test_client(initial_videos=initial_videos)
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("admin_test_password"),
                    "role": "admin",
                    "created_at": "2026-12-13T10:00:00Z",
                }
            )
        )
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")
        token_resp = self.client.post(
            "/api/auth/token",
            json={"username": "admin", "password": "admin_test_password"},
        )
        self.assertEqual(token_resp.status_code, 200)
        self.client.headers["Authorization"] = f"Bearer {token_resp.json()['access_token']}"

    def tearDown(self):
        self.client.close()

    def test_hidden_videos_excluded_from_default_media_and_folders(self):
        # Default list hides is_hidden items (normal desktop Web UI)
        default_res = self.client.get("/api/media")
        self.assertEqual(default_res.status_code, 200)
        default_ids = [v["video_id"] for v in default_res.json().get("items", [])]
        self.assertEqual(default_ids, ["pub-vid-1"])

        # include_hidden=1 shows both (mobile app)
        all_res = self.client.get("/api/media?include_hidden=1")
        self.assertEqual(all_res.status_code, 200)
        all_ids = {v["video_id"] for v in all_res.json().get("items", [])}
        self.assertEqual(all_ids, {"pub-vid-1", "sec-vid-1"})

        # only_hidden=1 returns strictly vault items (secret Web UI route)
        vault_res = self.client.get("/api/media?only_hidden=1")
        self.assertEqual(vault_res.status_code, 200)
        vault_ids = [v["video_id"] for v in vault_res.json().get("items", [])]
        self.assertEqual(vault_ids, ["sec-vid-1"])

        # Folders omit PrivateVault by default unless include_hidden=1
        f_default = self.client.get("/api/media/folders")
        self.assertEqual(f_default.status_code, 200)
        self.assertEqual([f["path"] for f in f_default.json().get("folders", [])], ["Docs"])

        f_all = self.client.get("/api/media/folders?include_hidden=1")
        self.assertEqual(f_all.status_code, 200)
        self.assertEqual(
            {f["path"] for f in f_all.json().get("folders", [])},
            {"Docs", "PrivateVault"},
        )

    def test_ingest_url_hidden_isolates_media_transfers_and_continue_watching(self):
        with patch("backend.routes.media.validate_external_url", return_value="https://cdn.example.com/clip.m3u8"), \
             patch("backend.routes.media._ensure_ssd_reserve_available", return_value=None), \
             patch("backend.routes.media.run_download_url_job", new=AsyncMock(return_value=None)):
            resp = self.client.post(
                "/api/media/ingest-url",
                json={
                    "url": "https://cdn.example.com/clip.m3u8",
                    "title": "Hidden HLS Clip",
                    "headers": {"Cookie": "session=abc123", "Referer": "https://cdn.example.com/"},
                    "is_hidden": True,
                },
            )
        self.assertEqual(resp.status_code, 200)
        vid = resp.json()["video"]
        self.assertEqual(vid["is_hidden"], True)

        # Default transfers omit hidden transfer; include_hidden=1 shows it
        tr_default = self.client.get("/api/media/transfers/active")
        self.assertEqual(tr_default.status_code, 200)
        self.assertFalse(any(t.get("video_id") == vid["video_id"] for t in tr_default.json().get("transfers", [])))

        tr_hidden = self.client.get("/api/media/transfers/active?include_hidden=1")
        self.assertEqual(tr_hidden.status_code, 200)
        self.assertTrue(any(t.get("video_id") == vid["video_id"] for t in tr_hidden.json().get("transfers", [])))

        # Saving continue watching on a hidden item is skipped so it doesn't leak to /
        cw_save = self.client.post(
            "/api/client/continue-watching",
            json={
                "item_id": "sec-vid-1",
                "title": "Secret Vault Clip",
                "position_seconds": 45,
                "duration_seconds": 300,
            },
        )
        self.assertEqual(cw_save.status_code, 200)
        self.assertEqual(cw_save.json().get("status"), "skipped_hidden")

        cw_list = self.client.get("/api/client/continue-watching")
        self.assertEqual(cw_list.status_code, 200)
        self.assertEqual(cw_list.json().get("items"), [])

    def test_secret_vault_route_and_vault_info(self):
        info = self.client.get("/api/media/vault-info")
        self.assertEqual(info.status_code, 200)
        vault_path = info.json()["vault_path"]
        self.assertTrue(vault_path.startswith("/v/"))

        wrong = self.client.get("/v/not-the-right-slug")
        self.assertEqual(wrong.status_code, 404)

        valid = self.client.get(vault_path)
        self.assertEqual(valid.status_code, 200)
        self.assertIn("text/html", valid.headers.get("content-type", ""))

    def test_sanitize_http_headers_preserves_cookie_without_crlf(self):
        clean = _sanitize_http_headers(
            {
                "cookie": "cf_clearance=xyz;\r\n session=123",
                "referer": "https://site.example/watch",
                "x-evil": "nope",
            }
        )
        self.assertEqual(clean.get("Cookie"), "cf_clearance=xyz; session=123")
        self.assertEqual(clean.get("Referer"), "https://site.example/watch")
        self.assertNotIn("x-evil", clean)

    def test_privacy_prefs_rg_favorites_and_travel_pack_manifest(self):
        # Default privacy prefs
        pref_get = self.client.get("/api/media/privacy-prefs")
        self.assertEqual(pref_get.status_code, 200)
        self.assertEqual(pref_get.json()["lock_enabled"], False)

        # Save privacy prefs
        pref_put = self.client.put(
            "/api/media/privacy-prefs",
            json={
                "lock_enabled": True,
                "pin_hash": "v1$salt1234$deadbeef",
                "biometric_enabled": True,
                "recents_blackout": True,
                "panic_enabled": True,
            },
        )
        self.assertEqual(pref_put.status_code, 200)
        pref_get2 = self.client.get("/api/media/privacy-prefs")
        self.assertEqual(pref_get2.json()["lock_enabled"], True)
        self.assertEqual(pref_get2.json()["recents_blackout"], True)

        # Save RG favorites (with duplicate ID stripped cleanly)
        fav_put = self.client.put(
            "/api/media/rg-favorites",
            json={
                "items": [
                    {
                        "id": "rg-fav-1",
                        "hdUrl": "https://media.redgifs.com/Fav1.mp4",
                        "sdUrl": "https://media.redgifs.com/Fav1-mobile.mp4",
                        "userName": "alice",
                        "tags": ["trans"],
                        "duration": 12.5,
                    },
                    {
                        "id": "rg-fav-1",
                        "hdUrl": "https://media.redgifs.com/Fav1.mp4",
                        "sdUrl": "https://media.redgifs.com/Fav1-mobile.mp4",
                    },
                ]
            },
        )
        self.assertEqual(fav_put.status_code, 200)
        self.assertEqual(fav_put.json()["count"], 1)
        self.assertEqual(fav_put.json()["items"][0]["pageUrl"], "https://www.redgifs.com/watch/rg-fav-1")

        # Atomic POST preserves existing item and persists canonical pageUrl, width, height
        fav_add = self.client.post(
            "/api/media/rg-favorites/item",
            json={
                "item": {
                    "id": "rg-fav-2",
                    "hdUrl": "https://media.redgifs.com/Fav2.mp4",
                    "sdUrl": "https://media.redgifs.com/Fav2-mobile.mp4",
                    "width": 720,
                    "height": 1280,
                    "userName": "bob",
                }
            },
        )
        self.assertEqual(fav_add.status_code, 200)
        self.assertEqual(fav_add.json()["count"], 2)
        self.assertEqual(fav_add.json()["item"]["width"], 720)
        self.assertEqual(fav_add.json()["item"]["height"], 1280)
        self.assertEqual(fav_add.json()["item"]["pageUrl"], "https://www.redgifs.com/watch/rg-fav-2")

        # Atomic DELETE removes only targeted item
        fav_del = self.client.delete("/api/media/rg-favorites/rg-fav-2")
        self.assertEqual(fav_del.status_code, 200)
        self.assertEqual(fav_del.json()["count"], 1)
        fav_get_after = self.client.get("/api/media/rg-favorites")
        self.assertEqual([it["id"] for it in fav_get_after.json()["items"]], ["rg-fav-1"])

        # Travel pack manifest prioritizes saved RG favs + hidden ready vault clips
        manifest = self.client.get("/api/media/travel-pack-manifest?limit=40")
        self.assertEqual(manifest.status_code, 200)
        entries = manifest.json()["items"]
        self.assertEqual(len(entries), 2)
        self.assertEqual(entries[0]["id"], "rg-fav-1")
        self.assertEqual(entries[0]["source"], "rg")
        self.assertEqual(entries[1]["id"], "sec-vid-1")
        self.assertEqual(entries[1]["source"], "vault")
        self.assertEqual(entries[1]["needs_auth"], True)

    def test_visual_dhash_helpers_and_perceptual_deduplicate_vault(self):
        # Monotonically decreasing 9x8 horizontal gradient gives all-1 bits -> 0xffffffffffffffff
        decreasing_rows = bytes([90 - c * 10 for _ in range(8) for c in range(9)])
        h_dec = compute_dhash_from_gray9x8(decreasing_rows)
        self.assertEqual(len(h_dec), 16)
        self.assertEqual(h_dec, "ffffffffffffffff")

        increasing_rows = bytes([10 + c * 10 for _ in range(8) for c in range(9)])
        h_inc = compute_dhash_from_gray9x8(increasing_rows)
        self.assertEqual(h_inc, "0000000000000000")
        self.assertEqual(dhash_hamming_distance(h_dec, h_dec), 0)
        self.assertEqual(dhash_hamming_distance(h_dec, h_inc), 64)

        fp_a = ["a0b1c2d3e4f50617", "1122334455667788", "fedcba9876543210"]
        fp_near = ["a0b1c2d3e4f50616", "1122334455667788", "fedcba9876543210"]
        fp_far = ["0000000000000000", "ffffffffffffffff", "0000000000000000"]
        self.assertTrue(visual_fingerprints_match(fp_a, 120.0, fp_near, 121.0))
        self.assertFalse(visual_fingerprints_match(fp_a, 120.0, fp_far, 120.0))
        self.assertFalse(visual_fingerprints_match(fp_a, 120.0, fp_near, 300.0))

        # Insert two visually identical hidden clips under distinct titles; 1080p larger copy must win
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "dup-720p",
                    "title": "Upload Mirror Alpha",
                    "file_size_bytes": 15_000_000,
                    "width": 1280,
                    "height": 720,
                    "duration_seconds": 120.0,
                    "visual_dhash": fp_a,
                    "status": "LOCAL_READY",
                    "folder_path": "PrivateVault",
                    "owner_username": "admin",
                    "is_hidden": True,
                }
            )
        )
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "dup-1080p",
                    "title": "Reencoded Scene Beta",
                    "file_size_bytes": 45_000_000,
                    "width": 1920,
                    "height": 1080,
                    "duration_seconds": 121.0,
                    "visual_dhash": fp_near,
                    "status": "LOCAL_READY",
                    "folder_path": "PrivateVault",
                    "owner_username": "admin",
                    "is_hidden": True,
                }
            )
        )

        res = self.client.post("/api/media/deduplicate?include_hidden=1")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["removed_count"], 1)
        self.assertEqual(body["removed_ids"], ["dup-720p"])
        self.assertEqual(self.client.get("/api/media/dup-720p").status_code, 404)
        self.assertEqual(self.client.get("/api/media/dup-1080p").status_code, 200)

    def test_followed_creators_and_proxied_trans_adult_feeds(self):
        # Empty followed creators initially
        empty_res = self.client.get("/api/media/followed-creators")
        self.assertEqual(empty_res.status_code, 200)
        self.assertEqual(empty_res.json()["creators"], [])

        # Save strips leading @ and deduplicates case-insensitively by (source, handle)
        put_res = self.client.put(
            "/api/media/followed-creators",
            json={
                "creators": [
                    {"handle": "@AliceTS", "source": "rg", "added_at": 1000},
                    {"handle": "alicets", "source": "RG", "added_at": 2000},
                    {"handle": "LunaCreator", "source": "rg", "added_at": 3000},
                ]
            },
        )
        self.assertEqual(put_res.status_code, 200)
        self.assertEqual(put_res.json()["count"], 2)
        get_res = self.client.get("/api/media/followed-creators")
        self.assertEqual(
            [c["handle"] for c in get_res.json()["creators"]],
            ["AliceTS", "LunaCreator"],
        )

        # Invalid subreddit rejected with 400
        bad_sub = self.client.get("/api/media/adult-feeds/reddit?sub=invalidsub")
        self.assertEqual(bad_sub.status_code, 400)

        class _FakeResp:
            def __init__(self, status_code, payload):
                self.status_code = status_code
                self._payload = payload

            def json(self):
                return self._payload

        class _FakeAsyncClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def get(self, url, params=None, headers=None):
                if "eporner.com" in url:
                    return _FakeResp(
                        200,
                        {
                            "total_pages": 5,
                            "videos": [
                                {
                                    "id": "ep-1",
                                    "title": "Trans HD Feature",
                                    "length_sec": 620,
                                    "views": 12000,
                                    "rate": "4.8",
                                    "default_thumb": {"src": "https://cdn.eporner.com/thumb1.jpg"},
                                    "embed": "https://www.eporner.com/embed/ep-1/",
                                    "url": "https://www.eporner.com/hd-porn/ep-1/",
                                    "keywords": "trans, hd, solo",
                                }
                            ],
                        },
                    )
                return _FakeResp(
                    200,
                    {
                        "data": {
                            "children": [
                                {
                                    "data": {
                                        "id": "r1",
                                        "title": "RedGIFs post 1",
                                        "author": "alice",
                                        "score": 150,
                                        "permalink": "/r/Tgirls/comments/r1/",
                                        "url_overridden_by_dest": "https://www.redgifs.com/watch/TestClip123",
                                        "preview": {"images": [{"source": {"url": "https://img/p1.jpg"}}]},
                                    }
                                },
                                {
                                    "data": {
                                        "id": "r2",
                                        "title": "Duplicate RedGIFs thumb post",
                                        "author": "reposter",
                                        "score": 25,
                                        "permalink": "/r/Tgirls/comments/r2/",
                                        "url_overridden_by_dest": "https://thumbs2.redgifs.com/TestClip123-mobile.mp4",
                                    }
                                },
                                {
                                    "data": {
                                        "id": "r3",
                                        "title": "Native Reddit Video",
                                        "author": "bob",
                                        "score": 80,
                                        "permalink": "/r/Tgirls/comments/r3/",
                                        "url_overridden_by_dest": "https://v.redd.it/abc/DASH_720.mp4",
                                        "secure_media": {
                                            "reddit_video": {"fallback_url": "https://v.redd.it/abc/DASH_720.mp4?source=fallback"}
                                        },
                                    }
                                },
                            ]
                        }
                    },
                )

        with patch("backend.routes.media.httpx.AsyncClient", _FakeAsyncClient):
            ep_res = self.client.get("/api/media/adult-feeds/eporner?query=solo&page=1")
            self.assertEqual(ep_res.status_code, 200)
            ep_json = ep_res.json()
            self.assertEqual(ep_json["total_pages"], 5)
            self.assertEqual(len(ep_json["items"]), 1)
            self.assertEqual(ep_json["items"][0]["id"], "ep-1")
            self.assertEqual(ep_json["items"][0]["duration_sec"], 620)
            self.assertEqual(ep_json["items"][0]["tags"], ["trans", "hd", "solo"])

            rd_res = self.client.get("/api/media/adult-feeds/reddit?sub=tgirls&sort=hot")
            self.assertEqual(rd_res.status_code, 200)
            rd_json = rd_res.json()
            self.assertEqual(rd_json["subreddit"], "Tgirls")
            self.assertEqual(rd_json["count"], 2)
            self.assertEqual(rd_json["items"][0]["canonical_key"], "rg:testclip123")
            self.assertEqual(rd_json["items"][1]["id"], "r3")

    def test_ytdlp_fallback_and_core_adult_extractor_coverage(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_mp4 = Path(tmp) / "out.mp4"
            cmd = _build_ytdlp_ingest_command(
                "https://www.eporner.com/video-abc123/trans-hd/",
                out_mp4,
                headers={
                    "Referer": "https://www.eporner.com/\r\nX-Injected: evil",
                    "Cookie": "age=18",
                    "User-Agent": "Mozilla/5.0",
                },
                ytdlp_bin="yt-dlp",
            )
            self.assertIn("--merge-output-format", cmd)
            self.assertIn("mp4", cmd)
            self.assertIn("Referer:https://www.eporner.com/X-Injected: evil", cmd)
            self.assertIn("Cookie:age=18", cmd)

            # Verify HTML webpage response triggers yt-dlp extraction inside run_download_url_job
            class _HtmlStreamResp:
                status_code = 200
                headers = {"content-type": "text/html; charset=utf-8"}

                async def aclose(self):
                    return None

            class _HtmlAsyncClient:
                def __init__(self, *args, **kwargs):
                    pass

                async def __aenter__(self):
                    return self

                async def __aexit__(self, exc_type, exc, tb):
                    return False

                def build_request(self, method, url, headers=None):
                    return (method, url, headers)

                async def send(self, req, stream=False):
                    return _HtmlStreamResp()

            class _FakeBroker:
                def __init__(self):
                    self.snapshots = []

                async def get_transfer(self, vid):
                    return None

                def schedule_publish(self, vid, snap):
                    self.snapshots.append(snap)

            vid_id = "ytdlp-html-1"
            dest = Path(tmp) / f"{vid_id}.mp4"
            asyncio.run(
                self.repo.create_video(
                    {
                        "video_id": vid_id,
                        "title": "Trans Watch Page",
                        "status": "DOWNLOADING",
                        "source": "URL",
                        "owner_username": "admin",
                        "is_hidden": True,
                    }
                )
            )
            called_urls = []

            async def _fake_ytdlp(u, out_p, hdrs):
                called_urls.append(u)
                out_p.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"0" * 512)
                return out_p

            broker = _FakeBroker()
            with (
                patch("backend.transfer_jobs.httpx.AsyncClient", _HtmlAsyncClient),
                patch("backend.transfer_jobs.validate_external_url", return_value=None),
                patch("backend.transfer_jobs._download_via_ytdlp", side_effect=_fake_ytdlp),
                patch("backend.routes.media._extract_and_save_metadata", AsyncMock()),
            ):
                asyncio.run(
                    run_download_url_job(
                        self.repo,
                        self.settings,
                        broker,
                        {
                            "video_id": vid_id,
                            "url": "https://www.eporner.com/video-abc123/trans-hd/",
                            "dest_path": str(dest),
                            "title": "Trans Watch Page",
                            "owner_username": "admin",
                            "is_hidden": True,
                        },
                    )
                )

            self.assertEqual(called_urls, ["https://www.eporner.com/video-abc123/trans-hd/"])
            self.assertTrue(dest.is_file())
            self.assertEqual(broker.snapshots[-1]["status"], "LOCAL_READY")

        # Verify native yt_dlp extractors cover core adult/trans sites
        import yt_dlp

        ies = [ie for ie in yt_dlp.extractor.gen_extractors() if ie.IE_NAME != "generic"]
        sample_watch_urls = [
            "https://www.pornhub.com/view_video.php?viewkey=ph123456",
            "https://www.xvideos.com/video.abc123/trans_clip",
            "https://www.xnxx.com/video-abc123/trans_clip",
            "https://xhamster.com/videos/trans-test-123456",
            "https://spankbang.com/1a2b3/video/trans+clip",
            "https://www.eporner.com/video-abcdef12345/trans-hd/",
            "https://www.redtube.com/123456",
            "https://www.youporn.com/watch/123456/trans/",
            "https://www.tube8.com/shemale/trans/123456/",
            "https://www.txxx.com/videos/123456/trans/",
            "https://www.thisvid.com/videos/trans-test/",
            "https://www.redgifs.com/watch/testclip123",
        ]
        for watch_url in sample_watch_urls:
            matched = [ie.IE_NAME for ie in ies if ie.suitable(watch_url)]
            self.assertTrue(len(matched) >= 1, f"Missing native yt_dlp extractor for {watch_url}")

    def test_validate_subtitle_url_returns_url_string(self):
        import socket
        from backend.media_enrichment import validate_subtitle_url

        fake_addr = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))]
        with patch("backend.downloader.socket.getaddrinfo", return_value=fake_addr):
            resolved = validate_subtitle_url("  https://example.com/sub.vtt  ")
        self.assertEqual(resolved, "https://example.com/sub.vtt")

    def test_observability_normalizes_vault_slug_and_escapes_labels(self):
        from backend.observability import MetricsRegistry

        reg = MetricsRegistry()
        self.assertEqual(reg._normalize_path("/v/vault-9x7k"), "/v/:slug")
        self.assertEqual(reg._normalize_path("/v/my-secret-slug/extra"), "/v/:slug")
        reg.record_http_request("GET", '/api/bad\\path\n"quoted"', 200, 0.01)
        rendered = reg.render_prometheus()
        self.assertIn('path="/api/bad\\\\path\\n\\"quoted\\""', rendered)
        self.assertNotIn("vault-9x7k", rendered)

    def test_oauth_html_page_escapes_script_injection(self):
        from backend.routes.sync import _oauth_html_page

        resp = _oauth_html_page(
            "OAuth Failed",
            "Error occurred",
            False,
            {"type": "GDRIVE_OAUTH_ERROR", "error": "</script><script>alert(1)</script>"},
        )
        body = resp.body.decode("utf-8")
        self.assertNotIn("</script><script>alert(1)", body)
        self.assertIn("\\u003c/script\\u003e\\u003cscript\\u003ealert(1)", body)
        self.assertIn("content-security-policy", {k.lower(): v for k, v in resp.headers.items()})

    def test_scan_local_skips_existing_hidden_vault_video(self):
        app_settings = self.client.app.state.settings
        sec_path = app_settings.videos_dir / "sec-vid-1.mp4"
        sec_path.parent.mkdir(parents=True, exist_ok=True)
        sec_path.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"0" * 128)
        asyncio.run(self.repo.update_video("sec-vid-1", {"local_path": str(sec_path)}))

        with patch("backend.routes.media._extract_and_save_metadata", AsyncMock()):
            scan_res = self.client.post("/api/media/scan-local")
        self.assertEqual(scan_res.status_code, 200)
        self.assertEqual(scan_res.json().get("added"), 0)

        public_list = self.client.get("/api/media")
        self.assertEqual(public_list.status_code, 200)
        self.assertEqual([v["video_id"] for v in public_list.json().get("items", [])], ["pub-vid-1"])

    def test_user_prefs_browser_and_app_endpoints_merge_sanitize_and_isolate(self):
        # 1. Default browser prefs before any write
        b_get0 = self.client.get("/api/media/user-prefs/browser")
        self.assertEqual(b_get0.status_code, 200)
        self.assertEqual(b_get0.json(), {
            "has_saved": False,
            "bookmarks": [],
            "history": [],
            "speed_dials": None,
            "prefs": None,
            "lifetime_blocked": 0,
            "custom_ad_rules": {"domains": [], "cosmetic": {}},
        })

        # 2. Save bookmarks + blocked count, then partial-update history only without clobbering bookmarks
        b_put1 = self.client.put(
            "/api/media/user-prefs/browser",
            json={
                "bookmarks": [
                    {"id": "bm-1", "url": "https://example.com", "title": "Example", "addedAt": 123},
                    {"id": "bad", "url": "", "title": "Empty URL dropped"},
                ],
                "lifetime_blocked": -5,
            },
        )
        self.assertEqual(b_put1.status_code, 200)
        self.assertTrue(b_put1.json()["has_saved"])
        self.assertEqual(len(b_put1.json()["bookmarks"]), 1)
        self.assertEqual(b_put1.json()["lifetime_blocked"], 0)

        b_put2 = self.client.put(
            "/api/media/user-prefs/browser",
            json={
                "history": [{"id": "h-1", "url": "https://video.example/watch", "title": "Watch", "visitedAt": 456}],
                "lifetime_blocked": 42,
            },
        )
        self.assertEqual(b_put2.status_code, 200)
        self.assertEqual(len(b_put2.json()["bookmarks"]), 1)
        self.assertEqual(len(b_put2.json()["history"]), 1)
        self.assertEqual(b_put2.json()["lifetime_blocked"], 42)

        # 3. Default app prefs and partial updates across web + mobile fields
        a_get0 = self.client.get("/api/media/user-prefs/app")
        self.assertEqual(a_get0.status_code, 200)
        self.assertEqual(a_get0.json(), {
            "has_saved": False,
            "rg_trans_focus": True,
            "web_view_mode": "grid",
            "web_autoplay_next": True,
            "web_theme": "dark",
            "dismissed_update_commit": "",
        })

        a_put1 = self.client.put(
            "/api/media/user-prefs/app",
            json={"web_view_mode": "folders", "web_theme": "invalid-clamped", "rg_trans_focus": False},
        )
        self.assertEqual(a_put1.status_code, 200)
        self.assertEqual(a_put1.json()["has_saved"], True)
        self.assertEqual(a_put1.json()["web_view_mode"], "folders")
        self.assertEqual(a_put1.json()["web_theme"], "dark")
        self.assertEqual(a_put1.json()["rg_trans_focus"], False)

        # Partial update web_theme alone preserves rg_trans_focus and web_view_mode
        a_put2 = self.client.put("/api/media/user-prefs/app", json={"web_theme": "light"})
        self.assertEqual(a_put2.status_code, 200)
        self.assertEqual(a_put2.json()["web_theme"], "light")
        self.assertEqual(a_put2.json()["web_view_mode"], "folders")
        self.assertEqual(a_put2.json()["rg_trans_focus"], False)

        # 4. Per-user isolation: second user starts with fresh defaults
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "alice",
                    "password_hash": hash_password("alice_test_password"),
                    "role": "viewer",
                    "created_at": "2026-12-13T10:00:00Z",
                }
            )
        )
        alice_token = self.client.post(
            "/api/auth/token",
            json={"username": "alice", "password": "alice_test_password"},
        ).json()["access_token"]
        alice_headers = {"Authorization": f"Bearer {alice_token}"}
        alice_browser = self.client.get("/api/media/user-prefs/browser", headers=alice_headers).json()
        alice_app = self.client.get("/api/media/user-prefs/app", headers=alice_headers).json()
        self.assertFalse(alice_browser["has_saved"])
        self.assertEqual(alice_browser["bookmarks"], [])
        self.assertFalse(alice_app["has_saved"])
        self.assertEqual(alice_app["web_theme"], "dark")

    def test_embedded_title_replaces_internal_discover_id_during_probe(self):
        from backend.metadata import is_usable_embedded_title
        from backend.routes.media import _extract_and_save_metadata

        self.assertFalse(is_usable_embedded_title(""))
        self.assertFalse(is_usable_embedded_title("https://example.com/v"))
        self.assertFalse(is_usable_embedded_title("discover-abcdef1234567890-0"))
        self.assertFalse(is_usable_embedded_title("Lavf60.16.100"))
        self.assertTrue(is_usable_embedded_title("Game.of.Thrones.S01E01.1080p"))

        with tempfile.TemporaryDirectory() as tmp:
            app_settings = self.client.app.state.settings
            fpath = Path(tmp) / "discover-abcdef1234567890-0.mkv"
            fpath.write_bytes(b"FAKEVIDEO")

            asyncio.run(
                self.repo.create_video(
                    {
                        "video_id": "probe-disc-1",
                        "title": "discover-abcdef1234567890-0",
                        "source": "LOCAL",
                        "local_path": str(fpath),
                        "status": "LOCAL_READY",
                        "owner_username": "admin",
                    }
                )
            )
            fake_probe = {
                "duration": 3600.0,
                "width": 1920,
                "height": 1080,
                "resolution_tag": "1080p",
                "codec": "h264",
                "audio_codec": "aac",
                "embedded_title": "Andor S01E05 (2022)",
                "audio_tracks": [],
                "subtitle_tracks": [],
            }
            with (
                patch("backend.routes.media.probe_video", AsyncMock(return_value=fake_probe)),
                patch("backend.routes.media.generate_poster", AsyncMock(return_value=False)),
                patch("backend.routes.media.extract_tracks_single_pass", AsyncMock(return_value=([], []))),
                patch("backend.routes.media.generate_vtt_sprites", AsyncMock(return_value=(False, "", ""))),
                patch("backend.routes.media.compute_file_fingerprint", return_value="abc"),
                patch("backend.routes.media.extract_visual_fingerprint", AsyncMock(return_value=[])),
            ):
                tr_entry = {"title": "discover-abcdef1234567890-0"}
                asyncio.run(
                    _extract_and_save_metadata(
                        self.repo, app_settings, "probe-disc-1", fpath, transfer_entry=tr_entry
                    )
                )

            updated = asyncio.run(self.repo.get_by_id("probe-disc-1"))
            self.assertEqual(updated["title"], "Andor S01E05 (2022)")
            self.assertEqual(updated["media_type"], "series")
            self.assertEqual(updated["season_number"], 1)
            self.assertEqual(updated["episode_number"], 5)
            self.assertEqual(tr_entry["title"], "Andor S01E05 (2022)")

    def test_build_discover_dest_path_creates_readable_safe_filenames(self):
        from backend.routes.discover import _build_discover_dest_path

        with tempfile.TemporaryDirectory() as tmp:
            vdir = Path(tmp)
            p1 = _build_discover_dest_path(
                vdir,
                "discover-1111222233334444-0",
                'Spider-Man: Across the Spider-Verse? <4K>',
                ".mkv",
            )
            self.assertEqual(p1.name, "Spider-Man - Across the Spider-Verse 4K.mkv")

            # Collision disambiguation appends short video ID suffix instead of overwriting
            p1.write_bytes(b"existing")
            p2 = _build_discover_dest_path(
                vdir,
                "discover-9999aaaabbbbcccc-1",
                'Spider-Man: Across the Spider-Verse? <4K>',
                ".mkv",
            )
            self.assertNotEqual(p2, p1)
            self.assertTrue(p2.name.startswith("Spider-Man - Across the Spider-Verse 4K ["))
            self.assertTrue(p2.name.endswith(".mkv"))

            # When source_path already equals candidate path, no duplicate suffix is added
            p_same = _build_discover_dest_path(
                vdir,
                "discover-9999aaaabbbbcccc-1",
                'Spider-Man: Across the Spider-Verse? <4K>',
                ".mkv",
                source_path=p1,
            )
            self.assertEqual(p_same, p1)

    def test_vpn_traffic_tracker_accumulates_survives_reset_and_falls_back(self):
        import json
        import time
        from backend.config import Settings
        from backend.routes.discover import VPNTrafficTracker

        with tempfile.TemporaryDirectory() as tmp:
            wg_dir = Path(tmp) / "wireguard"
            wg_dir.mkdir(parents=True, exist_ok=True)
            cfg = Settings(_env_file=None, STORAGE_DIR=tmp, GLUETUN_WIREGUARD_DIR=str(wg_dir))
            traffic_file = wg_dir.parent / "vpn_traffic.json"
            tracker = VPNTrafficTracker()

            # 1. First interface sample (10 MB in, 2 MB out)
            traffic_file.write_text(
                json.dumps({"interface": "tun0", "rx_bytes": 10_000_000, "tx_bytes": 2_000_000, "updated_at": time.time()}),
                encoding="utf-8",
            )
            t1 = asyncio.run(tracker.get_traffic(self.repo, cfg))
            self.assertEqual(t1["source"], "vpn_interface")
            self.assertEqual(t1["interface"], "tun0")
            self.assertEqual(t1["rx_bytes"], 10_000_000)
            self.assertEqual(t1["tx_bytes"], 2_000_000)
            self.assertEqual(t1["total_bytes"], 12_000_000)

            # 2. Simulate container restart resetting kernel counters to 500 KB in, 100 KB out
            traffic_file.write_text(
                json.dumps({"interface": "tun0", "rx_bytes": 500_000, "tx_bytes": 100_000, "updated_at": time.time()}),
                encoding="utf-8",
            )
            tracker2 = VPNTrafficTracker()
            t2 = asyncio.run(tracker2.get_traffic(self.repo, cfg))
            self.assertEqual(t2["rx_bytes"], 10_500_000)
            self.assertEqual(t2["tx_bytes"], 2_100_000)
            self.assertEqual(t2["total_bytes"], 12_600_000)
            self.assertEqual(t2["session_rx_bytes"], 500_000)

            # 3. Missing/stale file falls back to torrent engine stats when available
            traffic_file.unlink()
            mock_torrent = {
                "alltime_dl": 25_000_000,
                "alltime_ul": 4_000_000,
                "dl_info_data": 3_000_000,
                "up_info_data": 500_000,
                "dl_info_speed": 1_500_000,
                "up_info_speed": 200_000,
            }
            with patch("backend.routes.discover.get_torrent_transfer_stats", AsyncMock(return_value=mock_torrent)):
                t3 = asyncio.run(tracker2.get_traffic(self.repo, cfg, torrent_url="http://gluetun:8080"))
            self.assertEqual(t3["source"], "torrent_engine")
            self.assertEqual(t3["rx_bytes"], 25_000_000)
            self.assertEqual(t3["tx_bytes"], 4_000_000)
            self.assertEqual(t3["total_bytes"], 29_000_000)
            self.assertEqual(t3["rx_rate_bps"], 1_500_000)

    def test_vpn_status_endpoint_returns_traffic_and_alias_fields(self):
        fake_snap = {
            "connected": True,
            "tunnel_verified": True,
            "status": "running",
            "ip": "86.104.22.147",
            "vpn_name": "NordVPN WireGuard",
            "country": "Netherlands",
            "country_code": "NL",
            "city": "Amsterdam",
            "connected_seconds": 120,
        }
        fake_traffic = {
            "source": "vpn_interface",
            "interface": "tun0",
            "rx_bytes": 52428800,
            "tx_bytes": 10485760,
            "total_bytes": 62914560,
            "session_rx_bytes": 52428800,
            "session_tx_bytes": 10485760,
            "session_total_bytes": 62914560,
            "rx_rate_bps": 1024000,
            "tx_rate_bps": 51200,
            "since": "2026-12-16T19:00:00Z",
        }
        with (
            patch("backend.routes.discover.VPNStatusTracker.get_status", AsyncMock(return_value=dict(fake_snap))),
            patch("backend.routes.discover.is_torrent_client_available", AsyncMock(return_value=True)),
            patch("backend.routes.discover.VPNTrafficTracker.get_traffic", AsyncMock(return_value=dict(fake_traffic))),
        ):
            res = self.client.get("/api/vpn/status?force=true")
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        self.assertEqual(data["public_ip"], "86.104.22.147")
        self.assertEqual(data["provider"], "NordVPN WireGuard")
        self.assertEqual(data["traffic"]["rx_bytes"], 52428800)
        self.assertEqual(data["traffic"]["tx_bytes"], 10485760)
        self.assertEqual(data["traffic"]["total_bytes"], 62914560)
