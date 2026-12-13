"""Tests for hidden adult/vault isolation across API, SSE transfers, continue-watching, and secret route."""

import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from backend.auth import hash_password, rate_limiter
from backend.metadata import (
    compute_dhash_from_gray9x8,
    dhash_hamming_distance,
    visual_fingerprints_match,
)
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
