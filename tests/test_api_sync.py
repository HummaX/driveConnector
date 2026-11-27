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


if __name__ == "__main__":
    unittest.main()
