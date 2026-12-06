"""Automated tests for Multi-Account Google Drive OAuth, Browsing, and Zero-Disk Transfer."""

import asyncio
import json
import time
import unittest
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import patch

import httpx

import backend.drive_accounts as drive_accounts
import backend.drive_catalog as drive_catalog
from backend.auth import hash_password, rate_limiter
from backend.drive_transfer import (
    DRIVE_FOLDER_MIME,
    DriveTransferManager,
    browse_drive_folder,
    stream_copy_file,
)
from tests.fixtures import get_test_client


class _FakeHTTPResponse:
    def __init__(self, status_code: int, json_data: Optional[Dict[str, Any]] = None, headers: Optional[Dict[str, str]] = None, text: str = ""):
        self.status_code = status_code
        self._json = json_data if json_data is not None else {}
        self.headers = headers or {}
        self.text = text or (json.dumps(self._json) if json_data is not None else "")

    def json(self) -> Dict[str, Any]:
        return self._json


class _FakeHTTPClient:
    """Minimal async HTTP client recording Drive API calls in memory."""

    def __init__(self, drive_state: Dict[str, Any], upload_hook=None):
        self.state = drive_state
        self.upload_hook = upload_hook

    async def request(self, method: str, url: str, params=None, json=None, headers=None):
        params = params or {}
        if method == "GET" and url.endswith("/files"):
            q = str(params.get("q") or "")
            items = list(self.state["items"])
            # Simple parent filter `'folderId' in parents`
            parent_match = None
            if "' in parents" in q:
                parent_match = q.split("'")[1]
            filtered = []
            for it in items:
                if it.get("trashed"):
                    continue
                if parent_match and parent_match not in (it.get("parents") or ["root"]):
                    continue
                filtered.append(dict(it))
            return _FakeHTTPResponse(200, {"files": filtered, "nextPageToken": ""})

        if method == "POST" and url.endswith("/files"):
            new_id = f"created_{len(self.state['items']) + 1}"
            created = {
                "id": new_id,
                "name": (json or {}).get("name", "Folder"),
                "mimeType": (json or {}).get("mimeType", DRIVE_FOLDER_MIME),
                "parents": (json or {}).get("parents", ["root"]),
                "size": "0",
            }
            self.state["items"].append(created)
            return _FakeHTTPResponse(200, created)

        if method == "PATCH" and "/files/" in url:
            fid = url.rsplit("/", 1)[-1].split("?")[0]
            for it in self.state["items"]:
                if it["id"] == fid:
                    if json:
                        it.update(json)
                    self.state["trashed_ids"].append(fid)
                    return _FakeHTTPResponse(200, it)
            return _FakeHTTPResponse(404, {"error": {"message": "Not found"}})

        return _FakeHTTPResponse(404, {"error": {"message": f"Unhandled {method} {url}"}})

    async def post(self, url: str, headers=None, json=None, data=None):
        if "uploadType=resumable" in url:
            upload_id = f"upload_{len(self.state['uploads']) + 1}"
            self.state["uploads"][upload_id] = {
                "meta": dict(json or {}),
                "buf": bytearray(),
                "ranges": [],
                "content_length": int((headers or {}).get("X-Upload-Content-Length", "0")),
            }
            return _FakeHTTPResponse(200, {}, headers={"Location": f"https://upload.example/{upload_id}"})
        return _FakeHTTPResponse(404, {"error": {"message": f"Unhandled POST {url}"}})

    async def put(self, url: str, headers=None, content: bytes = b""):
        headers = headers or {}
        upload_id = url.rsplit("/", 1)[-1]
        session = self.state["uploads"][upload_id]
        if self.upload_hook is not None:
            await self.upload_hook()
        session["buf"].extend(content)
        content_range = headers.get("Content-Range")
        if content_range:
            session["ranges"].append(content_range)
        expected = session["content_length"]
        if expected == 0 or len(session["buf"]) >= expected:
            created_id = f"dst_{upload_id}"
            file_rec = {
                "id": created_id,
                "name": session["meta"].get("name", "file.bin"),
                "mimeType": "video/mp4",
                "parents": session["meta"].get("parents", ["root"]),
                "size": str(len(session["buf"])),
            }
            self.state["items"].append(file_rec)
            self.state["blobs"][created_id] = bytes(session["buf"])
            return _FakeHTTPResponse(200, file_rec)
        last_byte = len(session["buf"]) - 1
        return _FakeHTTPResponse(308, {}, headers={"Range": f"bytes=0-{last_byte}"})


class _FakeDriveProvider:
    DRIVE_API_BASE = "https://www.googleapis.com/drive/v3"
    DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3"

    def __init__(self, state: Dict[str, Any], read_delay: float = 0.0, upload_hook=None):
        self.state = state
        self.read_delay = read_delay
        self._access_token = "fake-token"
        self._client = _FakeHTTPClient(state, upload_hook=upload_hook)
        self.closed = False

    async def _ensure_access_token(self) -> str:
        return self._access_token

    async def _get_client(self) -> _FakeHTTPClient:
        return self._client

    async def read_range(self, file_id: str, start: int, end: int):
        if self.read_delay > 0:
            await asyncio.sleep(self.read_delay)
        data = self.state["blobs"][file_id][start : end + 1]
        # Yield in two sub-slices to verify streaming accumulation per range
        mid = max(1, len(data) // 2)
        if data[:mid]:
            yield data[:mid]
        if data[mid:]:
            yield data[mid:]

    async def close(self) -> None:
        self.closed = True


class DriveTransferTests(unittest.TestCase):
    def setUp(self):
        drive_accounts._MEMORY_ACCOUNTS.clear()
        self.client, self.repo, _, _ = get_test_client()
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("admin_test_password"),
                    "role": "admin",
                    "created_at": "2026-12-03T00:00:00Z",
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
        drive_accounts._MEMORY_ACCOUNTS.clear()
        self.client.close()

    def test_multi_account_oauth_add_list_and_delete(self):
        async def _seed_primary_and_oauth():
            await self.repo.save_setting(
                "google_oauth_client",
                {
                    "client_id": "test-client-id.apps.googleusercontent.com",
                    "client_secret": "test-placeholder-secret",
                    "redirect_uri": "https://app.driveconnector.site/api/sync/oauth/callback",
                },
            )
            await drive_catalog.save_drive_config(
                {
                    "auth_type": "oauth",
                    "oauth_token": json.dumps({"token": "pri-tok", "refresh_token": "pri-ref"}),
                    "drive_account": {
                        "email": "primary@example.com",
                        "display_name": "Primary User",
                    },
                },
                username="admin",
            )

        asyncio.run(_seed_primary_and_oauth())

        start_resp = self.client.post("/api/sync/oauth/start", json={"target_slot": "additional"})
        self.assertEqual(start_resp.status_code, 200)
        start_data = start_resp.json()
        self.assertIn("select_account", start_data["auth_url"])
        self.assertIn("code_challenge_method=S256", start_data["auth_url"])
        state = start_data["state"]

        class _MockTokenAsyncClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def post(self, url, data=None):
                return _FakeHTTPResponse(
                    200,
                    {"access_token": "sec-access-token", "refresh_token": "sec-refresh-token"},
                )

        async def _fake_fetch_details(*args, **kwargs):
            return {
                "email": "second@example.com",
                "display_name": "Second User",
                "quota": {"limit": 15000000000, "usage": 1000000},
            }

        with (
            patch("backend.routes.sync.httpx.AsyncClient", _MockTokenAsyncClient),
            patch("backend.routes.sync.drive_catalog.fetch_drive_account_details", _fake_fetch_details),
        ):
            cb_resp = self.client.get(f"/api/sync/oauth/callback?code=fake_code&state={state}")

        self.assertEqual(cb_resp.status_code, 200)
        self.assertIn('"target_slot": "additional"', cb_resp.text)
        self.assertIn("GDRIVE_OAUTH_SUCCESS", cb_resp.text)

        # Verify primary drive config remained intact
        primary_cfg = asyncio.run(drive_catalog.get_drive_config(username="admin"))
        self.assertEqual(primary_cfg["drive_account"]["email"], "primary@example.com")

        # Verify /api/sync/accounts returns both accounts with zero leaked secrets
        list_resp = self.client.get("/api/sync/accounts")
        self.assertEqual(list_resp.status_code, 200)
        accounts = list_resp.json()["accounts"]
        self.assertEqual(len(accounts), 2)
        emails = {a["email"]: a for a in accounts}
        self.assertIn("primary@example.com", emails)
        self.assertIn("second@example.com", emails)
        for a in accounts:
            self.assertNotIn("oauth_token", a)
            self.assertNotIn("service_account_json", a)

        # Primary cannot be removed via /accounts/primary
        del_pri = self.client.delete("/api/sync/accounts/primary")
        self.assertEqual(del_pri.status_code, 400)

        # Secondary can be removed cleanly
        sec_id = emails["second@example.com"]["account_id"]
        del_sec = self.client.delete(f"/api/sync/accounts/{sec_id}")
        self.assertEqual(del_sec.status_code, 200)
        self.assertEqual(len(self.client.get("/api/sync/accounts").json()["accounts"]), 1)

    def test_stream_copy_file_chunked_and_zero_byte(self):
        payload = bytes((i % 251 for i in range(150_000)))
        src_state = {
            "items": [{"id": "f1", "name": "clip.mp4", "mimeType": "video/mp4", "size": str(len(payload)), "parents": ["root"]}],
            "blobs": {"f1": payload, "empty": b""},
            "uploads": {},
            "trashed_ids": [],
        }
        dst_state = {"items": [], "blobs": {}, "uploads": {}, "trashed_ids": []}
        src = _FakeDriveProvider(src_state)
        dst = _FakeDriveProvider(dst_state)

        seen_progress: List[Tuple[int, int]] = []
        created = asyncio.run(
            stream_copy_file(
                src,
                dst,
                "f1",
                "clip.mp4",
                "video/mp4",
                len(payload),
                "dest-dir-1",
                chunk_size=65536,
                progress_cb=lambda done, total: seen_progress.append((done, total)),
            )
        )
        uploaded_id = created["id"]
        self.assertEqual(dst_state["blobs"][uploaded_id], payload)
        first_upload = next(iter(dst_state["uploads"].values()))
        self.assertEqual(
            first_upload["ranges"],
            [
                "bytes 0-65535/150000",
                "bytes 65536-131071/150000",
                "bytes 131072-149999/150000",
            ],
        )
        self.assertEqual(seen_progress[-1], (150_000, 150_000))

        # 0-byte edge case
        zero_created = asyncio.run(
            stream_copy_file(src, dst, "empty", "empty.txt", "text/plain", 0, "root")
        )
        self.assertEqual(dst_state["blobs"][zero_created["id"]], b"")

    def test_transfer_api_recursive_folder_move_and_cancel(self):
        async def _seed_two_accounts():
            await drive_catalog.save_drive_config(
                {
                    "auth_type": "oauth",
                    "oauth_token": json.dumps({"token": "tok-a"}),
                    "drive_account": {"email": "acct-a@example.com", "display_name": "Drive A"},
                },
                username="admin",
            )
            return await drive_accounts.upsert_drive_account(
                self.repo,
                "admin",
                {
                    "auth_type": "oauth",
                    "oauth_token": json.dumps({"token": "tok-b"}),
                    "drive_account": {"email": "acct-b@example.com", "display_name": "Drive B"},
                },
            )

        sec = asyncio.run(_seed_two_accounts())
        sec_id = sec["account_id"]

        video_bytes = b"STREAMED-VIDEO-CONTENT-" * 2000
        notes_bytes = b"README-NOTES"
        src_state = {
            "items": [
                {"id": "dir_movies", "name": "Movies", "mimeType": DRIVE_FOLDER_MIME, "parents": ["root"], "size": "0"},
                {"id": "dir_sub", "name": "SciFi", "mimeType": DRIVE_FOLDER_MIME, "parents": ["dir_movies"], "size": "0"},
                {"id": "vid_1", "name": "dune.mp4", "mimeType": "video/mp4", "parents": ["dir_sub"], "size": str(len(video_bytes))},
                {"id": "gdoc_1", "name": "Watchlist", "mimeType": "application/vnd.google-apps.document", "parents": ["dir_movies"], "size": "0"},
                {"id": "txt_1", "name": "readme.txt", "mimeType": "text/plain", "parents": ["root"], "size": str(len(notes_bytes))},
            ],
            "blobs": {"vid_1": video_bytes, "txt_1": notes_bytes},
            "uploads": {},
            "trashed_ids": [],
        }
        dst_state = {"items": [], "blobs": {}, "uploads": {}, "trashed_ids": []}

        def _build_fake(acct):
            email = (acct.get("email") or (acct.get("drive_account") or {}).get("email") or "").lower()
            if "acct-a" in email:
                return _FakeDriveProvider(src_state)
            return _FakeDriveProvider(dst_state)

        with patch("backend.routes.sync.drive_accounts.build_provider_for_account", side_effect=_build_fake):
            # Browse source folder
            browse_resp = self.client.get("/api/sync/accounts/primary/browse?folder_id=root")
            self.assertEqual(browse_resp.status_code, 200)
            names = [it["name"] for it in browse_resp.json()["items"]]
            self.assertIn("Movies", names)
            self.assertIn("readme.txt", names)

            # Create target folder on destination
            mkdir_resp = self.client.post(f"/api/sync/accounts/{sec_id}/folders", json={"name": "Backups", "parent_id": "root"})
            self.assertEqual(mkdir_resp.status_code, 200)
            dest_parent_id = mkdir_resp.json()["id"]

            # Start recursive transfer of Movies folder + readme.txt in move mode
            start_resp = self.client.post(
                "/api/sync/transfer/start",
                json={
                    "source_account_id": "primary",
                    "dest_account_id": sec_id,
                    "dest_folder_id": dest_parent_id,
                    "mode": "move",
                    "items": [
                        {"id": "dir_movies", "name": "Movies", "mime_type": DRIVE_FOLDER_MIME, "is_folder": True, "size": 0},
                        {"id": "txt_1", "name": "readme.txt", "mime_type": "text/plain", "is_folder": False, "size": len(notes_bytes)},
                    ],
                },
            )
            self.assertEqual(start_resp.status_code, 200)
            transfer_id = start_resp.json()["transfer"]["transfer_id"]

            # Poll background job until finished
            final_job = None
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline:
                jobs = self.client.get("/api/sync/transfer/jobs").json()["jobs"]
                match = next((j for j in jobs if j["transfer_id"] == transfer_id), None)
                if match and match["status"] in ("LOCAL_READY", "FAILED", "CANCELLED"):
                    final_job = match
                    break
                time.sleep(0.05)

        self.assertIsNotNone(final_job)
        self.assertEqual(final_job["status"], "LOCAL_READY")
        self.assertEqual(final_job["files_completed"], 2)
        self.assertEqual(final_job["skipped_docs"], 1)
        self.assertEqual(final_job["percentage"], 100.0)

        # Destination contains recreated folder hierarchy + exact streamed file contents
        dst_by_name = {it["name"]: it for it in dst_state["items"]}
        self.assertIn("Movies", dst_by_name)
        self.assertIn("SciFi", dst_by_name)
        self.assertEqual(dst_by_name["SciFi"]["parents"], [dst_by_name["Movies"]["id"]])
        self.assertEqual(dst_state["blobs"][dst_by_name["dune.mp4"]["id"]], video_bytes)
        self.assertEqual(dst_state["blobs"][dst_by_name["readme.txt"]["id"]], notes_bytes)

        # Source binary files were trashed; dir_movies was preserved because Watchlist Google Doc was skipped
        self.assertIn("vid_1", src_state["trashed_ids"])
        self.assertIn("txt_1", src_state["trashed_ids"])
        self.assertNotIn("dir_movies", src_state["trashed_ids"])

        # Same-account transfer is rejected cleanly
        same_resp = self.client.post(
            "/api/sync/transfer/start",
            json={
                "source_account_id": "primary",
                "dest_account_id": "primary",
                "items": [{"id": "txt_1", "name": "readme.txt", "size": 10}],
            },
        )
        self.assertEqual(same_resp.status_code, 400)

        # Cancellation test on slow stream
        slow_src = _FakeDriveProvider(
            {
                "items": [{"id": "big", "name": "big.bin", "mimeType": "application/octet-stream", "size": "200000", "parents": ["root"]}],
                "blobs": {"big": b"X" * 200_000},
                "uploads": {},
                "trashed_ids": [],
            },
            read_delay=0.35,
        )
        slow_dst = _FakeDriveProvider({"items": [], "blobs": {}, "uploads": {}, "trashed_ids": []})
        with patch("backend.routes.sync.drive_accounts.build_provider_for_account", side_effect=[slow_src, slow_dst]):
            c_start = self.client.post(
                "/api/sync/transfer/start",
                json={
                    "source_account_id": "primary",
                    "dest_account_id": sec_id,
                    "mode": "copy",
                    "items": [{"id": "big", "name": "big.bin", "size": 200000, "is_folder": False}],
                },
            )
            self.assertEqual(c_start.status_code, 200)
            c_id = c_start.json()["transfer"]["transfer_id"]
            c_cancel = self.client.post(f"/api/sync/transfer/{c_id}/cancel")
            self.assertEqual(c_cancel.status_code, 200)
            self.assertEqual(c_cancel.json()["transfer"]["status"], "CANCELLED")

    def test_browse_drive_folder_fetch_all_pagination_and_dedupe(self):
        pages = {
            "": {
                "files": [
                    {"id": "v3", "name": "z_video.mp4", "mimeType": "video/mp4", "size": "300"},
                    {"id": "f1", "name": "Albums", "mimeType": DRIVE_FOLDER_MIME, "size": "0"},
                ],
                "nextPageToken": "tok_page_2",
            },
            "tok_page_2": {
                "files": [
                    {"id": "v1", "name": "a_video.mp4", "mimeType": "video/mp4", "size": "100"},
                    {"id": "v3", "name": "z_video.mp4", "mimeType": "video/mp4", "size": "300"},  # duplicate id across pages
                ],
                "nextPageToken": "tok_page_3",
            },
            "tok_page_3": {
                "files": [
                    {"id": "v2", "name": "m_video.mp4", "mimeType": "video/mp4", "size": "200"},
                ],
                "nextPageToken": "",
            },
        }

        class _PagedHTTPClient:
            async def request(self, method: str, url: str, params=None, json=None, headers=None):
                tok = str((params or {}).get("pageToken") or "")
                return _FakeHTTPResponse(200, pages[tok])

        class _PagedProvider(_FakeDriveProvider):
            def __init__(self):
                super().__init__({"items": [], "blobs": {}, "uploads": {}, "trashed_ids": []})
                self._client = _PagedHTTPClient()

        # fetch_all=False stops on page 1 and preserves next_page_token
        one_page = asyncio.run(browse_drive_folder(_PagedProvider(), folder_id="root", fetch_all=False))
        self.assertEqual(len(one_page["items"]), 2)
        self.assertEqual(one_page["next_page_token"], "tok_page_2")

        # fetch_all=True aggregates all 3 pages, deduplicates v3, sorts folders-first then name
        all_pages = asyncio.run(browse_drive_folder(_PagedProvider(), folder_id="root", fetch_all=True))
        self.assertIsNone(all_pages["next_page_token"])
        self.assertEqual(all_pages["total_count"], 4)
        self.assertEqual(
            [it["name"] for it in all_pages["items"]],
            ["Albums", "a_video.mp4", "m_video.mp4", "z_video.mp4"],
        )

        # HTTP endpoint defaults fetch_all=True when page_token is omitted
        asyncio.run(
            drive_catalog.save_drive_config(
                {
                    "auth_type": "oauth",
                    "oauth_token": json.dumps({"token": "tok-paged"}),
                    "drive_account": {"email": "paged@example.com", "display_name": "Paged Drive"},
                },
                username="admin",
            )
        )
        with patch("backend.routes.sync.drive_accounts.build_provider_for_account", return_value=_PagedProvider()):
            api_res = self.client.get("/api/sync/accounts/primary/browse?folder_id=root")
        self.assertEqual(api_res.status_code, 200)
        body = api_res.json()
        self.assertEqual(body["total_count"], 4)
        self.assertEqual(len(body["items"]), 4)
        self.assertIsNone(body["next_page_token"])

    def test_sync_tags_videos_by_drive_email_and_streams_matching_account(self):
        async def _seed():
            await drive_catalog.save_drive_config(
                {
                    "auth_type": "oauth",
                    "oauth_token": json.dumps({"token": "pri-tok"}),
                    "drive_account": {"email": "alpha@example.com", "display_name": "Alpha Drive"},
                },
                username="admin",
            )
            return await drive_accounts.upsert_drive_account(
                self.repo,
                "admin",
                {
                    "auth_type": "oauth",
                    "oauth_token": json.dumps({"token": "sec-tok"}),
                    "drive_account": {"email": "beta@example.com", "display_name": "Beta Drive"},
                },
            )

        sec = asyncio.run(_seed())
        sec_id = sec["account_id"]

        class _FakeExec:
            def __init__(self, payload):
                self._payload = payload

            def execute(self):
                return self._payload

        class _FakeDriveService:
            def __init__(self, files):
                self._files = files

            def files(self):
                files = self._files

                class _F:
                    def list(self, **kwargs):
                        return _FakeExec({"files": files, "nextPageToken": None})

                return _F()

        pri_svc = _FakeDriveService([{"id": "df-alpha-1", "name": "Alpha Movie.mp4", "size": "1024", "mimeType": "video/mp4"}])
        sec_svc = _FakeDriveService([{"id": "df-beta-1", "name": "Beta Movie.mp4", "size": "2048", "mimeType": "video/mp4"}])

        asyncio.run(
            drive_catalog.sync_drive_catalog(
                service_override=pri_svc,
                repo_override=self.repo,
                username="admin",
                drive_account_email="alpha@example.com",
                drive_account_id="primary",
            )
        )
        with patch("backend.drive_catalog.get_drive_service", return_value=sec_svc), patch(
            "backend.drive_catalog.get_auth_headers", return_value={}
        ):
            trig = self.client.post("/api/sync/trigger", json={"account_id": sec_id})
        self.assertEqual(trig.status_code, 200, trig.text)
        self.assertEqual(trig.json()["total_cataloged"], 1)

        media_items = self.client.get("/api/media?limit=50").json()["items"]
        by_dfid = {it["drive_file_id"]: it for it in media_items}
        self.assertEqual(by_dfid["df-alpha-1"]["drive_account_email"], "alpha@example.com")
        self.assertEqual(by_dfid["df-alpha-1"]["drive_account_id"], "primary")
        self.assertEqual(by_dfid["df-beta-1"]["drive_account_email"], "beta@example.com")
        self.assertEqual(by_dfid["df-beta-1"]["drive_account_id"], sec_id)

        # Streaming the secondary-account video resolves the secondary account provider
        from types import SimpleNamespace

        class _StreamProv:
            async def get_metadata(self, fid):
                return SimpleNamespace(size=10, mime_type="video/mp4")

            async def read_range(self, fid, start, end):
                yield b"0123456789"[start : end + 1]

        seen_acct_ids: List[str] = []

        def _fake_build(acct):
            seen_acct_ids.append(acct["account_id"])
            return _StreamProv()

        orig_sp = getattr(self.client.app.state, "storage_provider", None)
        self.client.app.state.storage_provider = None
        try:
            with patch("backend.routes.media.drive_accounts.build_provider_for_account", side_effect=_fake_build):
                stream_res = self.client.get(
                    f"/api/media/{by_dfid['df-beta-1']['video_id']}/stream",
                    headers={"Range": "bytes=0-4"},
                )
        finally:
            self.client.app.state.storage_provider = orig_sp
        self.assertEqual(stream_res.status_code, 206)
        self.assertEqual(stream_res.content, b"01234")
        self.assertEqual(seen_acct_ids, [sec_id])

    def test_parallel_drive_download_and_concurrent_transfer_manager(self):
        from pathlib import Path
        import tempfile
        from types import SimpleNamespace
        from backend.providers.gdrive import GoogleDriveProvider

        payload = bytes(((i * 7 + 13) % 253 for i in range(300_000)))
        prov = GoogleDriveProvider(oauth_token='{"token":"tok","refresh_token":"rt"}')
        prov._access_token = "tok"
        prov._token_expiry = 9999999999.0

        seen_ranges: List[Tuple[int, int]] = []
        in_flight = 0
        max_in_flight = 0

        async def _fake_get_metadata(file_id: str):
            return SimpleNamespace(size=len(payload), mime_type="video/mp4")

        async def _fake_read_range(file_id: str, start: int, end: int):
            nonlocal in_flight, max_in_flight
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)
            seen_ranges.append((start, end))
            await asyncio.sleep(0.02)
            in_flight -= 1
            yield payload[start : end + 1]

        prov.get_metadata = _fake_get_metadata  # type: ignore[method-assign]
        prov.read_range = _fake_read_range  # type: ignore[method-assign]

        progress_events: List[Tuple[int, int]] = []
        with tempfile.TemporaryDirectory() as tmp:
            dest = Path(tmp) / "parallel_movie.mp4"
            written = asyncio.run(
                prov.download_file(
                    "drv-parallel-1",
                    dest,
                    progress_cb=lambda d, t: progress_events.append((d, t)),
                    max_concurrency=4,
                    part_size=65536,
                )
            )
            self.assertEqual(written, len(payload))
            self.assertEqual(dest.read_bytes(), payload)

        self.assertEqual(
            sorted(seen_ranges),
            [
                (0, 65535),
                (65536, 131071),
                (131072, 196607),
                (196608, 262143),
                (262144, 299999),
            ],
        )
        self.assertGreaterEqual(max_in_flight, 2)
        self.assertEqual(progress_events[-1], (len(payload), len(payload)))

        # Verify concurrent multi-file DriveTransferManager (max_concurrent_files=3)
        multi_items = []
        multi_blobs: Dict[str, bytes] = {}
        for idx in range(4):
            fid = f"mfile_{idx}"
            blob = bytes(((idx + j) % 241 for j in range(12_000)))
            multi_blobs[fid] = blob
            multi_items.append(
                {
                    "id": fid,
                    "name": f"ep_{idx}.mp4",
                    "mime_type": "video/mp4",
                    "size": len(blob),
                    "is_folder": False,
                }
            )

        class _ConcurrentSrc(_FakeDriveProvider):
            def __init__(self, state):
                super().__init__(state, read_delay=0.04)
                self.active = 0
                self.peak = 0

            async def read_range(self, file_id: str, start: int, end: int):
                self.active += 1
                self.peak = max(self.peak, self.active)
                try:
                    async for ch in super().read_range(file_id, start, end):
                        yield ch
                finally:
                    self.active -= 1

        c_src = _ConcurrentSrc({"items": [], "blobs": multi_blobs, "uploads": {}, "trashed_ids": []})
        c_dst_state = {"items": [], "blobs": {}, "uploads": {}, "trashed_ids": []}
        c_dst = _FakeDriveProvider(c_dst_state)

        mgr = DriveTransferManager(max_concurrent_files=3)

        async def _run_concurrent_job():
            fake_app = SimpleNamespace(state=SimpleNamespace(transfers={}, transfer_broker=None))
            job = await mgr.start_transfer(
                app=fake_app,
                username="admin",
                src_provider=c_src,
                dst_provider=c_dst,
                src_label="src@example.com",
                dst_label="dst@example.com",
                items=multi_items,
                dest_folder_id="root",
                mode="copy",
            )
            tid = job["transfer_id"]
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline:
                cur = next((j for j in mgr.list_jobs("admin") if j["transfer_id"] == tid), None)
                if cur and cur["status"] in ("LOCAL_READY", "FAILED", "CANCELLED"):
                    return cur
                await asyncio.sleep(0.02)
            return None

        finished = asyncio.run(_run_concurrent_job())
        self.assertIsNotNone(finished)
        self.assertEqual(finished["status"], "LOCAL_READY")
        self.assertEqual(finished["files_completed"], 4)
        self.assertEqual(finished["percentage"], 100.0)
        self.assertGreaterEqual(c_src.peak, 2)
        dst_by_name = {it["name"]: it for it in c_dst_state["items"]}
        for idx in range(4):
            self.assertEqual(c_dst_state["blobs"][dst_by_name[f"ep_{idx}.mp4"]["id"]], multi_blobs[f"mfile_{idx}"])


if __name__ == "__main__":
    unittest.main()
