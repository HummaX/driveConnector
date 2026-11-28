"""Automated verification for /api/sync routes and concurrency locking."""

import asyncio
import json
from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.auth import hash_password, rate_limiter
from backend.config import Settings
import backend.drive_catalog as drive_catalog
from tests.fixtures import get_test_client


class ApiSyncTests(unittest.TestCase):
    def setUp(self):
        drive_files = [
            {
                "id": "cloud-file-1",
                "name": "Cloud Documentary.mp4",
                "size": "52428800",
                "mimeType": "video/mp4",
                "thumbnailLink": "https://mock.drive.google.com/thumb/cloud-file-1=s220",
            },
            {
                "id": "cloud-file-2",
                "name": "Nature Wildlife.mkv",
                "size": "104857600",
                "mimeType": "video/x-matroska",
                "thumbnailLink": "https://mock.drive.google.com/thumb/cloud-file-2=s220",
            },
        ]
        self.client, self.repo, _, self.mock_drive = get_test_client(
            initial_drive_files=drive_files
        )
        asyncio.run(
            self.repo.save_user({
                "username": "admin",
                "password_hash": hash_password("admin_test_password"),
                "role": "admin",
                "created_at": "2026-11-22T10:00:00Z",
            })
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

    def test_get_sync_config_returns_masked_metadata(self):
        response = self.client.get("/api/sync/config")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertIn("configured", data)
        self.assertIn("auth_type", data)
        self.assertNotIn("service_account_json", data)

    def test_drive_info_returns_attached_account_and_storage(self):
        from unittest.mock import patch

        class _FakeAboutService:
            def about(self):
                class _Get:
                    def execute(self_inner):
                        return {
                            "user": {
                                "displayName": "Moeez Drive",
                                "emailAddress": "moeez@example.com",
                                "photoLink": "https://example.com/avatar.jpg",
                            },
                            "storageQuota": {
                                "limit": str(15 * 1024 * 1024 * 1024),
                                "usage": str(4 * 1024 * 1024 * 1024),
                                "usageInDrive": str(3 * 1024 * 1024 * 1024),
                                "usageInDriveTrash": "0",
                            },
                        }

                return type("_About", (), {"get": lambda *a, **kw: _Get()})()

            def files(self):
                class _FGet:
                    def execute(self_inner):
                        return {"id": "fld-xyz", "name": "Movies Vault"}

                return type("_Files", (), {"get": lambda *a, **kw: _FGet()})()

        self.client.post(
            "/api/sync/config",
            json={"auth_type": "rclone", "rclone_token": '{"refresh_token":"rt-info"}', "folder_id": "fld-xyz"},
        )
        orig_dc = getattr(self.client.app.state, "drive_client", None)
        self.client.app.state.drive_client = _FakeAboutService()
        try:
            info_res = self.client.get("/api/sync/drive-info")
        finally:
            self.client.app.state.drive_client = orig_dc
        self.assertEqual(info_res.status_code, 200)
        body = info_res.json()
        self.assertTrue(body["connected"])
        acct = body["drive_account"]
        self.assertEqual(acct["display_name"], "Moeez Drive")
        self.assertEqual(acct["email"], "moeez@example.com")
        self.assertEqual(acct["folder_name"], "Movies Vault")
        self.assertEqual(acct["storage_used_bytes"], 4 * 1024 * 1024 * 1024)
        self.assertEqual(acct["storage_free_bytes"], 11 * 1024 * 1024 * 1024)

    def test_update_sync_config_persists_settings(self):
        payload = {"auth_type": "api_key", "api_key": "AIzaSyTestKey123456789", "folder_id": "test_folder_id"}
        response = self.client.post("/api/sync/config", json=payload)
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertEqual(data.get("auth_type"), "api_key")
        self.assertEqual(data.get("folder_id"), "test_folder_id")
        self.assertTrue(data.get("has_api_key"))

    def test_trigger_sync_catalogs_remote_files(self):
        response = self.client.post("/api/sync/trigger", json={})
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertEqual(data.get("status"), "success")
        self.assertEqual(data.get("total_cataloged"), 2)

        # Verify items were upserted into repository
        media_res = self.client.get("/api/media")
        self.assertEqual(media_res.status_code, 200)
        items = media_res.json().get("items", [])
        self.assertEqual(len(items), 2)
        drive_ids = [i.get("drive_file_id") for i in items]
        self.assertIn("cloud-file-1", drive_ids)
        self.assertIn("cloud-file-2", drive_ids)

    def test_concurrency_lock_rejects_simultaneous_syncs(self):
        # Obtain app's drive_sync_service and manually engage is_syncing
        app = self.client.app
        from backend.drive_catalog import DriveCatalogService
        sync_service = DriveCatalogService(
            drive_service=self.mock_drive, repository=self.repo
        )
        sync_service._is_syncing = True
        app.state.drive_sync_service = sync_service

        # Triggering sync while already syncing should return 409 Conflict
        response = self.client.post("/api/sync/trigger", json={})
        self.assertEqual(response.status_code, 409)
        self.assertIn("already running", response.json().get("detail", ""))

    def test_get_sync_status(self):
        response = self.client.get("/api/sync/status")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIn("is_syncing", data)

    def test_oauth_config_saves_and_masks_secrets(self):
        import json

        fake_oauth = json.dumps({
            "token": "ya29.fake-access-token",
            "refresh_token": "1//fake-refresh-secret-token",
            "client_id": "12345.apps.googleusercontent.com",
            "client_secret": "GOCSPX-fake-client-secret",
        })
        res = self.client.post(
            "/api/sync/config",
            json={
                "auth_type": "oauth",
                "oauth_token": fake_oauth,
                "folder_id": "https://drive.google.com/drive/folders/1MyTestFolderID",
            },
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["auth_type"], "oauth")
        self.assertTrue(body["has_oauth_token"])
        self.assertEqual(body["folder_id"], "1MyTestFolderID")
        self.assertNotIn("fake-refresh-secret-token", res.text)
        self.assertNotIn("GOCSPX-fake-client-secret", res.text)

        get_res = self.client.get("/api/sync/config")
        self.assertEqual(get_res.status_code, 200)
        self.assertNotIn("fake-refresh-secret-token", get_res.text)
        self.assertNotIn("GOCSPX-fake-client-secret", get_res.text)

    def test_gdrive_provider_resumable_upload_and_quota_error(self):
        import asyncio
        from pathlib import Path
        import tempfile
        from backend.providers.gdrive import GoogleDriveProvider

        with tempfile.TemporaryDirectory() as tmp:
            vid_path = Path(tmp) / "movie.mp4"
            vid_path.write_bytes(b"A" * 100 + b"B" * 50)

            put_calls = []
            progress_updates = []

            class _FakeResp:
                def __init__(self, status_code, headers=None, text="", data=None):
                    self.status_code = status_code
                    self.headers = headers or {}
                    self.text = text
                    self._data = data or {}

                def json(self):
                    return self._data

            class _FakeClient:
                is_closed = False

                async def post(self, url, headers=None, json=None):
                    return _FakeResp(
                        200,
                        headers={"Location": "https://upload.example.test/session-1"},
                    )

                async def put(self, url, headers=None, content=b""):
                    put_calls.append((headers or {}, len(content)))
                    if len(put_calls) == 1:
                        return _FakeResp(308)
                    return _FakeResp(200, text='{"id":"drv-999"}', data={"id": "drv-999", "name": "movie.mp4"})

            prov = GoogleDriveProvider(oauth_token='{"refresh_token":"r1"}', httpx_client=_FakeClient())
            prov._access_token = "tok"
            prov._token_expiry = 9999999999.0

            out = asyncio.run(
                prov.upload_file(
                    vid_path,
                    folder_id="folder-123",
                    chunk_size=100,
                    progress_cb=lambda s, t: progress_updates.append((s, t)),
                )
            )
            self.assertEqual(out["id"], "drv-999")
            self.assertEqual(len(put_calls), 2)
            self.assertEqual(put_calls[0][0]["Content-Range"], "bytes 0-99/150")
            self.assertEqual(put_calls[1][0]["Content-Range"], "bytes 100-149/150")
            self.assertEqual(progress_updates, [(100, 150), (150, 150)])

            # Verify friendly 403 storageQuotaExceeded error
            class _QuotaClient:
                is_closed = False

                async def post(self, url, headers=None, json=None):
                    return _FakeResp(403, text='{"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}')

            prov2 = GoogleDriveProvider(oauth_token='{"refresh_token":"r1"}', httpx_client=_QuotaClient())
            prov2._access_token = "tok"
            prov2._token_expiry = 9999999999.0
            with self.assertRaises(RuntimeError) as ctx:
                asyncio.run(prov2.upload_file(vid_path))
            self.assertIn("Google Sign-In", str(ctx.exception))

    def test_gdrive_provider_retries_on_403_queries_rate_limit(self):
        import asyncio
        import inspect
        from pathlib import Path
        import tempfile
        from backend.providers.gdrive import GoogleDriveProvider

        self.assertEqual(
            inspect.signature(GoogleDriveProvider.upload_file).parameters["chunk_size"].default,
            64 * 1024 * 1024,
        )

        with tempfile.TemporaryDirectory() as tmp:
            vid_path = Path(tmp) / "rate_test.mp4"
            vid_path.write_bytes(b"Z" * 120)

            class _FakeResp:
                def __init__(self, status_code, headers=None, text="", data=None):
                    self.status_code = status_code
                    self.headers = headers or {}
                    self.text = text
                    self._data = data or {}

                def json(self):
                    return self._data

            rate_err_json = (
                '{"error":{"code":403,"message":"Quota exceeded for quota metric \'Queries\' '
                'and limit \'Previous quota: Requests per minute\' of service \'drive.googleapis.com\'."}}'
            )

            class _FlakyRateClient:
                is_closed = False

                def __init__(self):
                    self.put_attempts = 0

                async def post(self, url, headers=None, json=None):
                    return _FakeResp(200, headers={"Location": "https://upload.example.test/s2"})

                async def put(self, url, headers=None, content=b""):
                    self.put_attempts += 1
                    if self.put_attempts <= 2:
                        return _FakeResp(403, text=rate_err_json)
                    return _FakeResp(200, text='{"id":"drv-retry-ok"}', data={"id": "drv-retry-ok"})

            stages = []
            client = _FlakyRateClient()
            prov = GoogleDriveProvider(oauth_token='{"refresh_token":"r1"}', httpx_client=client)
            prov._access_token = "tok"
            prov._token_expiry = 9999999999.0

            res = asyncio.run(
                prov.upload_file(
                    vid_path,
                    chunk_size=120,
                    retry_base_delay=0.001,
                    status_cb=lambda s: stages.append(s),
                )
            )
            self.assertEqual(res["id"], "drv-retry-ok")
            self.assertEqual(client.put_attempts, 3)
            self.assertTrue(any("rate limit" in s.lower() for s in stages))

            class _AlwaysRateLimitedClient:
                is_closed = False

                async def post(self, url, headers=None, json=None):
                    return _FakeResp(200, headers={"Location": "https://upload.example.test/s3"})

                async def put(self, url, headers=None, content=b""):
                    return _FakeResp(403, text=rate_err_json)

            prov_fail = GoogleDriveProvider(
                oauth_token='{"refresh_token":"r1"}',
                httpx_client=_AlwaysRateLimitedClient(),
            )
            prov_fail._access_token = "tok"
            prov_fail._token_expiry = 9999999999.0
            with self.assertRaises(RuntimeError) as ctx:
                asyncio.run(prov_fail.upload_file(vid_path, chunk_size=120, max_retries=2, retry_base_delay=0.001))
            self.assertIn("Quota exceeded for quota metric 'Queries'", str(ctx.exception))
            self.assertNotIn('"error":', str(ctx.exception))

    def test_upload_local_video_to_drive_endpoint(self):
        import asyncio
        from pathlib import Path
        import tempfile
        import time
        from fastapi.testclient import TestClient
        from backend.app import create_app
        from backend.config import Settings
        from backend.database import InMemoryMediaRepository, VideoModel
        import backend.drive_catalog as drive_catalog

        with tempfile.TemporaryDirectory() as tmp:
            cfg = Settings(
                _env_file=None,
                STORAGE_DIR=str(Path(tmp) / "storage"),
                HLS_RAM_DIR=str(Path(tmp) / "ram"),
                SPRITES_DIR=str(Path(tmp) / "sprites"),
                DISABLE_AUTH=True,
            )
            vid_file = cfg.videos_dir / "local_vid_1.mp4"
            vid_file.write_bytes(b"VIDEO_DATA" * 30)

            repo = InMemoryMediaRepository()
            asyncio.run(
                repo.create_video(
                    VideoModel(
                        video_id="local_vid_1",
                        title="Local Clip",
                        source="LOCAL",
                        local_path=str(vid_file),
                        file_size_bytes=vid_file.stat().st_size,
                        status="LOCAL_READY",
                    ).model_dump()
                )
            )

            class _FakeProvider:
                async def upload_file(self, src_path, filename=None, folder_id=None, progress_cb=None):
                    if progress_cb:
                        progress_cb(src_path.stat().st_size, src_path.stat().st_size)
                    return {"id": "drive-uploaded-id-1", "name": filename}

            app = create_app(settings=cfg, db=repo, storage_provider=_FakeProvider(), testing=True)
            with TestClient(app) as client:
                # 1. API key only is rejected with 400
                asyncio.run(drive_catalog.save_drive_config({"clear_credentials": True}, username="admin"))
                asyncio.run(drive_catalog.save_drive_config({"auth_type": "api_key", "api_key": "AIzaSyFake"}, username="admin"))
                bad = client.post("/api/media/local_vid_1/upload-drive", json={})
                self.assertEqual(bad.status_code, 400)
                self.assertIn("read-only", bad.json()["detail"].lower())

                # 2. OAuth config succeeds and delete_local=True transitions to REMOTE_ONLY
                asyncio.run(
                    drive_catalog.save_drive_config({
                        "auth_type": "oauth",
                        "oauth_token": '{"refresh_token":"rt1"}',
                        "folder_id": "dest-folder-1",
                    }, username="admin")
                )
                ok = client.post("/api/media/local_vid_1/upload-drive", json={"delete_local": True})
                self.assertEqual(ok.status_code, 200)
                self.assertEqual(ok.json()["folder_id"], "dest-folder-1")

                for _ in range(40):
                    doc = client.get("/api/media/local_vid_1").json()
                    if doc.get("drive_file_id") == "drive-uploaded-id-1":
                        break
                    time.sleep(0.05)
                final_doc = client.get("/api/media/local_vid_1").json()
                self.assertEqual(final_doc["drive_file_id"], "drive-uploaded-id-1")
                self.assertEqual(final_doc["source"], "GDRIVE")
                self.assertEqual(final_doc["status"], "REMOTE_ONLY")
                self.assertFalse(vid_file.exists())

    def test_rclone_credentials_parse_and_refresh(self):
        from datetime import datetime
        import json
        from pathlib import Path
        import tempfile
        from unittest.mock import patch
        from backend.providers.rclone_gdrive import (
            RcloneGoogleCredentials,
            _parse_rclone_expiry,
            write_rclone_config,
        )

        # 9-digit Go nanosecond timestamp parses cleanly to naive UTC datetime
        dt = _parse_rclone_expiry("2026-11-28T23:45:12.123456789+02:00")
        self.assertIsInstance(dt, datetime)
        self.assertIsNone(dt.tzinfo)
        self.assertEqual(dt.hour, 21)
        self.assertEqual(dt.minute, 45)

        with tempfile.TemporaryDirectory() as tmp:
            cfg_path = Path(tmp) / "rclone.conf"
            refreshed_callbacks = []
            creds = RcloneGoogleCredentials(
                {"access_token": "old-tok", "refresh_token": "rclone-ref", "expiry": "2020-01-01T00:00:00Z"},
                config_path=cfg_path,
                rclone_bin="/usr/bin/rclone",
                on_token_refreshed=lambda s: refreshed_callbacks.append(s),
            )
            self.assertTrue(creds.expired)

            def _fake_run(cmd, capture_output=True, text=True, timeout=30):
                write_rclone_config(
                    cfg_path,
                    {
                        "access_token": "new-rclone-access",
                        "refresh_token": "rclone-ref",
                        "expiry": "2099-01-01T00:00:00Z",
                    },
                )

                class _Proc:
                    returncode = 0
                    stdout = "{}"
                    stderr = ""

                return _Proc()

            with patch("backend.providers.rclone_gdrive.subprocess.run", side_effect=_fake_run):
                creds.refresh(None)

            self.assertEqual(creds.token, "new-rclone-access")
            self.assertFalse(creds.expired)
            self.assertEqual(len(refreshed_callbacks), 1)
            self.assertIn("new-rclone-access", refreshed_callbacks[0])

    def test_rclone_auth_manager_and_sync_routes(self):
        import asyncio
        from http.server import BaseHTTPRequestHandler, HTTPServer
        import json
        import threading
        from backend.providers.rclone_gdrive import RcloneAuthManager

        received_requests = []

        class _LoopbackHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                received_requests.append(self.path)
                if self.path.startswith("/auth"):
                    self.send_response(302)
                    self.send_header(
                        "Location",
                        "https://accounts.google.com/o/oauth2/v2/auth?client_id=rclone&state=st123",
                    )
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"Success!")

            def log_message(self, format, *args):
                return

        server = HTTPServer(("127.0.0.1", 0), _LoopbackHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        try:
            class _FakeStdout:
                def __init__(self, lines):
                    self._lines = list(lines)

                async def readline(self):
                    if not self._lines:
                        await asyncio.sleep(0.02)
                        return b""
                    return self._lines.pop(0)

            class _FakeProc:
                def __init__(self, port_num):
                    self.returncode = None
                    self.stdout = _FakeStdout([
                        b"If your browser doesn't open automatically go to the following link: ",
                        f"http://127.0.0.1:{port_num}/auth?state=st123\n".encode("utf-8"),
                        b"Paste the following into your remote machine --->\n",
                        b'{"access_token":"rclone-tok-1","refresh_token":"rclone-secret-ref-999","expiry":"2099-01-01T00:00:00Z"}\n',
                        b"<---End paste\n",
                    ])

                async def wait(self):
                    self.returncode = 0
                    return 0

                def terminate(self):
                    self.returncode = 0

                def kill(self):
                    self.returncode = -9

            async def _fake_exec(*args, **kwargs):
                return _FakeProc(port)

            from unittest.mock import patch

            mgr = RcloneAuthManager(rclone_bin="rclone")
            self.client.app.state.rclone_auth_manager = mgr

            with patch("backend.providers.rclone_gdrive.asyncio.create_subprocess_exec", side_effect=_fake_exec):
                start_res = self.client.post("/api/sync/rclone/start")
                self.assertEqual(start_res.status_code, 200)
                start_data = start_res.json()
                self.assertTrue(start_data["auth_url"].startswith("https://accounts.google.com/"))
                sid = start_data["session_id"]

                status_active = self.client.get("/api/sync/rclone/status")
                self.assertEqual(status_active.status_code, 200)
                self.assertTrue(status_active.json()["active"])
                self.assertEqual(status_active.json()["session_id"], sid)
                self.assertEqual(status_active.json()["auth_url"], start_data["auth_url"])

                # Mismatched state is rejected
                bad_state = self.client.post(
                    "/api/sync/rclone/finish",
                    json={"callback_url": f"http://127.0.0.1:{port}/?state=wrong&code=abc", "session_id": sid},
                )
                self.assertEqual(bad_state.status_code, 400)

                # Denied access is rejected
                denied = self.client.post(
                    "/api/sync/rclone/finish",
                    json={"callback_url": f"http://127.0.0.1:{port}/?error=access_denied", "session_id": sid},
                )
                self.assertEqual(denied.status_code, 400)

                # Valid callback forwards strictly to loopback and saves masked rclone config
                ok_res = self.client.post(
                    "/api/sync/rclone/finish",
                    json={
                        "callback_url": f"http://evil.example/?state=st123&code=mycode&scope=drive",
                        "session_id": sid,
                        "folder_id": "https://drive.google.com/drive/folders/1RcloneFolder",
                    },
                )
                self.assertEqual(ok_res.status_code, 200, ok_res.text)
                self.assertNotIn("rclone-secret-ref-999", ok_res.text)
                cfg = ok_res.json()["config"]
                self.assertEqual(cfg["auth_type"], "rclone")
                self.assertTrue(cfg["has_rclone_token"])
                self.assertEqual(cfg["folder_id"], "1RcloneFolder")

                # Loopback server received the forwarded callback (evil.example was never contacted)
                self.assertTrue(any("code=mycode" in p and "state=st123" in p for p in received_requests))

                # /api/sync/config masks rclone_token
                get_cfg = self.client.get("/api/sync/config")
                self.assertEqual(get_cfg.status_code, 200)
                self.assertNotIn("rclone-secret-ref-999", get_cfg.text)
                self.assertTrue(get_cfg.json()["has_rclone_token"])

                status_done = self.client.get("/api/sync/rclone/status")
                self.assertEqual(status_done.status_code, 200)
                self.assertFalse(status_done.json()["active"])

                # Cancel endpoint works cleanly
                cancel_res = self.client.post("/api/sync/rclone/cancel")
                self.assertEqual(cancel_res.status_code, 200)
                self.assertTrue(cancel_res.json()["cancelled"])

                # Direct raw token JSON fallback also works
                raw_tok = json.dumps({"access_token": "direct-tok", "refresh_token": "direct-ref-secret"})
                raw_res = self.client.post("/api/sync/rclone/finish", json={"callback_url": raw_tok})
                self.assertEqual(raw_res.status_code, 200)
                self.assertNotIn("direct-ref-secret", raw_res.text)
        finally:
            server.shutdown()
            server.server_close()

    def test_upload_local_video_to_drive_with_rclone_auth(self):
        import asyncio
        from pathlib import Path
        import tempfile
        import time
        from fastapi.testclient import TestClient
        from backend.app import create_app
        from backend.config import Settings
        from backend.database import InMemoryMediaRepository, VideoModel
        import backend.drive_catalog as drive_catalog

        with tempfile.TemporaryDirectory() as tmp:
            cfg = Settings(
                _env_file=None,
                STORAGE_DIR=str(Path(tmp) / "storage"),
                HLS_RAM_DIR=str(Path(tmp) / "ram"),
                SPRITES_DIR=str(Path(tmp) / "sprites"),
                DISABLE_AUTH=True,
            )
            vid_file = cfg.videos_dir / "rclone_local_1.mp4"
            vid_file.write_bytes(b"RCLONE_VIDEO" * 20)

            repo = InMemoryMediaRepository()
            asyncio.run(
                repo.create_video(
                    VideoModel(
                        video_id="rclone_local_1",
                        title="Rclone Clip",
                        source="LOCAL",
                        local_path=str(vid_file),
                        file_size_bytes=vid_file.stat().st_size,
                        status="LOCAL_READY",
                    ).model_dump()
                )
            )

            class _FakeProvider:
                async def upload_file(self, src_path, filename=None, folder_id=None, progress_cb=None):
                    if progress_cb:
                        progress_cb(src_path.stat().st_size, src_path.stat().st_size)
                    return {"id": "rclone-drive-id-1", "name": filename}

            app = create_app(settings=cfg, db=repo, storage_provider=_FakeProvider(), testing=True)
            with TestClient(app) as client:
                asyncio.run(drive_catalog.save_drive_config({"clear_credentials": True}, username="admin"))
                asyncio.run(
                    drive_catalog.save_drive_config({
                        "auth_type": "rclone",
                        "rclone_token": '{"refresh_token":"rt-rclone"}',
                        "folder_id": "rclone-folder-1",
                    }, username="admin")
                )
                ok = client.post("/api/media/rclone_local_1/upload-drive", json={})
                self.assertEqual(ok.status_code, 200)
                for _ in range(40):
                    doc = client.get("/api/media/rclone_local_1").json()
                    if doc.get("drive_file_id") == "rclone-drive-id-1":
                        break
                    time.sleep(0.05)
                final_doc = client.get("/api/media/rclone_local_1").json()
                self.assertEqual(final_doc["drive_file_id"], "rclone-drive-id-1")
                self.assertEqual(final_doc["source"], "GDRIVE")

    def test_sync_retries_on_403_rate_limit_exceeded(self):
        """Transient Google Drive 403 rateLimitExceeded errors should retry and succeed."""
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, patch
        from googleapiclient.errors import HttpError

        with tempfile.TemporaryDirectory() as tmp:
            cfg = Settings(
                STORAGE_ROOT=tmp,
                JWT_SECRET="unit_secret",
                GOOGLE_DRIVE_FOLDER_ID="",
                DISABLE_AUTH=True,
            )
            calls = {"count": 0}

            class _FakeExec:
                def execute(self):
                    calls["count"] += 1
                    if calls["count"] <= 2:
                        resp = SimpleNamespace(status=403, reason="Forbidden")
                        body = json.dumps({
                            "error": {
                                "code": 403,
                                "message": "Quota exceeded for quota metric 'Queries' and limit 'Previous quota: Requests per minute'.",
                                "errors": [{"reason": "rateLimitExceeded"}],
                            }
                        }).encode("utf-8")
                        raise HttpError(resp, body)
                    return {
                        "files": [{
                            "id": "retry-vid-1",
                            "name": "Recovered Cloud Movie.mp4",
                            "size": "4096",
                            "mimeType": "video/mp4",
                        }],
                        "nextPageToken": None,
                    }

            class _FakeFiles:
                def list(self, **kwargs):
                    return _FakeExec()

            class _FakeDriveService:
                def files(self):
                    return _FakeFiles()

            app = create_app(settings=cfg, drive_client=_FakeDriveService(), testing=True)
            with patch("backend.drive_catalog.asyncio.sleep", new=AsyncMock()):
                with TestClient(app) as client:
                    asyncio.run(drive_catalog.save_drive_config({"clear_credentials": True}, username="admin"))
                    asyncio.run(drive_catalog.save_drive_config({
                        "auth_type": "rclone",
                        "rclone_token": '{"refresh_token":"rt-retry"}',
                    }, username="admin"))
                    res = client.post("/api/sync/trigger", json={})
                    self.assertEqual(res.status_code, 200, res.text)
                    self.assertEqual(res.json()["total_cataloged"], 1)
                    self.assertEqual(calls["count"], 3)

                    media_res = client.get("/api/media?page=1&limit=24")
                    self.assertEqual(media_res.status_code, 200)
                    items = media_res.json()["items"]
                    self.assertEqual(len(items), 1)
                    self.assertEqual(items[0]["drive_file_id"], "retry-vid-1")
                    self.assertEqual(items[0]["status"], "REMOTE_ONLY")
                    self.assertEqual(items[0]["source"], "GDRIVE")

    def test_sync_exhausted_403_rate_limit_returns_clean_error(self):
        """Exhausted 403 rateLimitExceeded retries should return HTTP 429 with clean message."""
        from types import SimpleNamespace
        from unittest.mock import AsyncMock, patch
        from googleapiclient.errors import HttpError

        with tempfile.TemporaryDirectory() as tmp:
            cfg = Settings(
                STORAGE_ROOT=tmp,
                JWT_SECRET="unit_secret",
                GOOGLE_DRIVE_FOLDER_ID="",
                DISABLE_AUTH=True,
            )

            class _AlwaysLimitedExec:
                def execute(self):
                    resp = SimpleNamespace(status=403, reason="Forbidden")
                    body = json.dumps({
                        "error": {
                            "code": 403,
                            "message": "Quota exceeded for quota metric 'Queries'.",
                            "errors": [{"reason": "rateLimitExceeded"}],
                        }
                    }).encode("utf-8")
                    raise HttpError(resp, body)

            class _FakeFiles:
                def list(self, **kwargs):
                    return _AlwaysLimitedExec()

            class _FakeDriveService:
                def files(self):
                    return _FakeFiles()

            app = create_app(settings=cfg, drive_client=_FakeDriveService(), testing=True)
            with patch("backend.drive_catalog.asyncio.sleep", new=AsyncMock()):
                with TestClient(app) as client:
                    asyncio.run(drive_catalog.save_drive_config({"clear_credentials": True}, username="admin"))
                    asyncio.run(drive_catalog.save_drive_config({
                        "auth_type": "rclone",
                        "rclone_token": '{"refresh_token":"rt-limit"}',
                    }, username="admin"))
                    res = client.post("/api/sync/trigger", json={})
                    self.assertEqual(res.status_code, 429, res.text)
                    detail = res.json()["detail"]
                    self.assertIn("rate limit", detail.lower())
                    self.assertNotIn("<HttpError", detail)
                    self.assertNotIn("drive.googleapis.com", detail)

    def test_sqlite_per_user_drive_sync_visibility_and_legacy_claim(self):
        """Admin should claim legacy unowned Drive videos and multi-user sync should isolate cleanly."""
        from backend.database import SQLiteMediaRepository

        async def _run():
            with tempfile.TemporaryDirectory() as tmp:
                repo = SQLiteMediaRepository(Path(tmp) / "test.db")
                # Legacy unowned Drive video (no owner_username)
                await repo.create_video({
                    "video_id": "legacy-vid-1",
                    "title": "Legacy Drive Video.mp4",
                    "source": "GDRIVE",
                    "drive_file_id": "shared-drive-file-1",
                    "file_size_bytes": 1024,
                    "status": "REMOTE_ONLY",
                })

                # Admin syncs same drive_file_id -> claims legacy video and sees it
                claimed = await repo.upsert_drive_video(
                    drive_file_id="shared-drive-file-1",
                    title="Legacy Drive Video.mp4",
                    file_size_bytes=2048,
                    owner_username="admin",
                )
                self.assertEqual(claimed["video_id"], "legacy-vid-1")
                self.assertEqual(claimed["owner_username"], "admin")

                # Second user 'alice' syncs the same drive_file_id -> gets her own isolated item
                alice_doc = await repo.upsert_drive_video(
                    drive_file_id="shared-drive-file-1",
                    title="Alice Drive Copy.mp4",
                    file_size_bytes=2048,
                    owner_username="alice",
                )
                self.assertNotEqual(alice_doc["video_id"], "legacy-vid-1")
                self.assertEqual(alice_doc["owner_username"], "alice")

                alice_items, alice_total = await repo.list_videos(owner_username="alice")
                self.assertEqual(alice_total, 1)
                self.assertEqual(alice_items[0]["drive_file_id"], "shared-drive-file-1")

                # Re-syncing for alice updates her existing item without creating a duplicate
                alice_doc2 = await repo.upsert_drive_video(
                    drive_file_id="shared-drive-file-1",
                    title="Alice Drive Copy Updated.mp4",
                    file_size_bytes=4096,
                    owner_username="alice",
                )
                self.assertEqual(alice_doc2["video_id"], alice_doc["video_id"])
                _, alice_total2 = await repo.list_videos(owner_username="alice")
                self.assertEqual(alice_total2, 1)

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main()
