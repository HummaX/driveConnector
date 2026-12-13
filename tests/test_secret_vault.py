"""Tests for hidden adult/vault isolation across API, SSE transfers, continue-watching, and secret route."""

import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from backend.auth import hash_password, rate_limiter
from backend.transfer_jobs import _sanitize_http_headers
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
