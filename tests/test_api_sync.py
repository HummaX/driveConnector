"""Automated verification for /api/sync routes and concurrency locking."""

import asyncio
import unittest

from backend.auth import hash_password, rate_limiter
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
            self.assertIn("Gmail OAuth", str(ctx.exception))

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
                asyncio.run(drive_catalog.save_drive_config({"clear_credentials": True}))
                asyncio.run(drive_catalog.save_drive_config({"auth_type": "api_key", "api_key": "AIzaSyFake"}))
                bad = client.post("/api/media/local_vid_1/upload-drive", json={})
                self.assertEqual(bad.status_code, 400)
                self.assertIn("read-only", bad.json()["detail"].lower())

                # 2. OAuth config succeeds and delete_local=True transitions to REMOTE_ONLY
                asyncio.run(
                    drive_catalog.save_drive_config({
                        "auth_type": "oauth",
                        "oauth_token": '{"refresh_token":"rt1"}',
                        "folder_id": "dest-folder-1",
                    })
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


if __name__ == "__main__":
    unittest.main()
