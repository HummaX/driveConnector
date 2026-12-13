"""Tests verifying Drive disconnect & orphan cleanup of REMOTE_ONLY catalog records."""

import asyncio
import copy
import json
import os
import tempfile
import unittest

import backend.drive_accounts as drive_accounts
import backend.drive_catalog as drive_catalog
from backend.auth import hash_password, rate_limiter
from backend.database import VideoModel
from tests.fixtures import get_test_client


class DriveDisconnectPurgeTests(unittest.TestCase):
    def setUp(self):
        self._orig_active_cfg = copy.deepcopy(drive_catalog._ACTIVE_DRIVE_CONFIG)
        self._orig_user_cfgs = copy.deepcopy(drive_catalog._USER_DRIVE_CONFIGS)
        self._orig_mem_accts = copy.deepcopy(drive_accounts._MEMORY_ACCOUNTS)

        drive_catalog._ACTIVE_DRIVE_CONFIG.clear()
        drive_catalog._ACTIVE_DRIVE_CONFIG.update(drive_catalog._blank_drive_config())
        drive_catalog._USER_DRIVE_CONFIGS.clear()
        drive_accounts._MEMORY_ACCOUNTS.clear()

        self.client, self.repo, _, _ = get_test_client()
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("admin_test_password"),
                    "role": "admin",
                    "created_at": "2026-12-13T00:00:00Z",
                }
            )
        )
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "alice",
                    "password_hash": hash_password("alice_test_password"),
                    "role": "user",
                    "created_at": "2026-12-13T00:00:00Z",
                }
            )
        )
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")

        self.admin_hdrs = self._login("admin", "admin_test_password")
        self.alice_hdrs = self._login("alice", "alice_test_password")

        tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".mp4")
        tmp.write(b"local video bytes")
        tmp.close()
        self.local_file_path = tmp.name

    def tearDown(self):
        self.client.close()
        if os.path.exists(self.local_file_path):
            os.remove(self.local_file_path)
        drive_catalog._ACTIVE_DRIVE_CONFIG.clear()
        drive_catalog._ACTIVE_DRIVE_CONFIG.update(self._orig_active_cfg)
        drive_catalog._USER_DRIVE_CONFIGS.clear()
        drive_catalog._USER_DRIVE_CONFIGS.update(self._orig_user_cfgs)
        drive_accounts._MEMORY_ACCOUNTS.clear()
        drive_accounts._MEMORY_ACCOUNTS.update(self._orig_mem_accts)

    def _login(self, username: str, password: str) -> dict:
        resp = self.client.post("/api/auth/token", json={"username": username, "password": password})
        self.assertEqual(resp.status_code, 200)
        return {"Authorization": f"Bearer {resp.json()['access_token']}"}

    def _seed_primary(self, username: str, email: str) -> None:
        oauth_tok = json.dumps({"token": f"tok-{username}", "refresh_token": f"ref-{username}"})
        asyncio.run(
            drive_catalog.save_drive_config(
                {
                    "auth_type": "oauth",
                    "oauth_token": oauth_tok,
                    "drive_account": {"email": email, "display_name": f"{username} Primary"},
                },
                username=username,
            )
        )

    def _seed_secondary(self, username: str, email: str) -> str:
        oauth_tok = json.dumps({"token": f"sec-tok-{email}", "refresh_token": f"sec-ref-{email}"})
        acct = asyncio.run(
            drive_accounts.upsert_drive_account(
                self.repo,
                username,
                {
                    "auth_type": "oauth",
                    "oauth_token": oauth_tok,
                    "drive_account": {"email": email, "display_name": "Secondary Drive"},
                },
            )
        )
        return acct["account_id"]

    def _create_video(self, **kwargs) -> None:
        asyncio.run(self.repo.create_video(VideoModel(**kwargs).model_dump()))

    def _remaining_ids(self) -> set:
        items, _ = asyncio.run(self.repo.list_videos(skip=0, limit=100))
        return {item["video_id"] for item in items}

    def test_primary_disconnect_purges_primary_cloud_keeps_local_and_secondary(self):
        self._seed_primary("admin", "primary@example.com")
        sec_id = self._seed_secondary("admin", "second@example.com")

        self._create_video(
            video_id="pri-cloud-1",
            title="Primary Cloud Video",
            source="GDRIVE",
            drive_file_id="gd-pri-1",
            drive_account_id="primary",
            drive_account_email="primary@example.com",
            owner_username="admin",
            status="REMOTE_ONLY",
        )
        self._create_video(
            video_id="pri-local-drive",
            title="Cached Primary Drive Video",
            source="GDRIVE",
            drive_file_id="gd-pri-local",
            drive_account_id="primary",
            drive_account_email="primary@example.com",
            owner_username="admin",
            status="LOCAL_READY",
            local_path=self.local_file_path,
        )
        self._create_video(
            video_id="pure-local",
            title="Local Movie",
            source="LOCAL",
            owner_username="admin",
            status="LOCAL_READY",
            local_path=self.local_file_path,
        )
        self._create_video(
            video_id="sec-cloud-1",
            title="Secondary Cloud Video",
            source="GDRIVE",
            drive_file_id="gd-sec-1",
            drive_account_id=sec_id,
            drive_account_email="second@example.com",
            owner_username="admin",
            status="REMOTE_ONLY",
        )

        resp = self.client.post(
            "/api/sync/config",
            json={"clear_credentials": True},
            headers=self.admin_hdrs,
        )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertFalse(body["configured"])
        self.assertEqual(body["removed_cloud_videos"], 1)

        remaining = self._remaining_ids()
        self.assertNotIn("pri-cloud-1", remaining)
        self.assertIn("pri-local-drive", remaining)
        self.assertIn("pure-local", remaining)
        self.assertIn("sec-cloud-1", remaining)

    def test_secondary_disconnect_purges_only_secondary_cloud_videos(self):
        self._seed_primary("admin", "primary@example.com")
        sec_id = self._seed_secondary("admin", "second@example.com")

        self._create_video(
            video_id="pri-cloud-1",
            title="Primary Cloud Video",
            source="GDRIVE",
            drive_file_id="gd-pri-1",
            drive_account_id="primary",
            drive_account_email="primary@example.com",
            owner_username="admin",
            status="REMOTE_ONLY",
        )
        self._create_video(
            video_id="sec-cloud-1",
            title="Secondary Cloud Video",
            source="GDRIVE",
            drive_file_id="gd-sec-1",
            drive_account_id=sec_id,
            drive_account_email="second@example.com",
            owner_username="admin",
            status="REMOTE_ONLY",
        )
        self._create_video(
            video_id="sec-local-drive",
            title="Cached Secondary Drive Video",
            source="GDRIVE",
            drive_file_id="gd-sec-local",
            drive_account_id=sec_id,
            drive_account_email="second@example.com",
            owner_username="admin",
            status="LOCAL_READY",
            local_path=self.local_file_path,
        )

        resp = self.client.delete(f"/api/sync/accounts/{sec_id}", headers=self.admin_hdrs)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body["deleted"])
        self.assertEqual(body["removed_cloud_videos"], 1)

        remaining = self._remaining_ids()
        self.assertIn("pri-cloud-1", remaining)
        self.assertIn("sec-local-drive", remaining)
        self.assertNotIn("sec-cloud-1", remaining)

    def test_purge_disconnected_handles_orphans_admin_all_and_non_admin_limits(self):
        # Connect Alice's primary drive, leave admin disconnected
        self._seed_primary("alice", "alice@example.com")

        # Orphaned cloud records under disconnected admin and unowned legacy record
        self._create_video(
            video_id="orphan-admin",
            title="Orphan Admin Cloud",
            source="GDRIVE",
            drive_file_id="gd-orphan-admin",
            drive_account_id="primary",
            drive_account_email="old-admin@example.com",
            owner_username="admin",
            status="REMOTE_ONLY",
        )
        self._create_video(
            video_id="orphan-unowned",
            title="Orphan Unowned Cloud",
            source="GDRIVE",
            drive_file_id="gd-orphan-unowned",
            drive_account_id="primary",
            drive_account_email="legacy@example.com",
            owner_username="",
            status="REMOTE_ONLY",
        )
        # Connected Alice cloud record + Alice orphaned record
        self._create_video(
            video_id="alice-connected",
            title="Alice Connected Cloud",
            source="GDRIVE",
            drive_file_id="gd-alice-conn",
            drive_account_id="primary",
            drive_account_email="alice@example.com",
            owner_username="alice",
            status="REMOTE_ONLY",
        )
        self._create_video(
            video_id="alice-orphan",
            title="Alice Orphan Cloud",
            source="GDRIVE",
            drive_file_id="gd-alice-orphan",
            drive_account_id="acct_gone",
            drive_account_email="gone@example.com",
            owner_username="alice",
            status="REMOTE_ONLY",
        )
        # Local file should never be removed even if status were REMOTE_ONLY with real disk file
        self._create_video(
            video_id="disk-protected",
            title="Protected Local Disk Video",
            source="GDRIVE",
            drive_file_id="gd-disk-prot",
            drive_account_id="primary",
            drive_account_email="old-admin@example.com",
            owner_username="admin",
            status="REMOTE_ONLY",
            local_path=self.local_file_path,
        )

        # Non-admin Alice passing include_all_cloud=True cannot wipe her connected Drive or admin's items
        alice_resp = self.client.post(
            "/api/sync/purge-disconnected",
            json={"include_all_cloud": True},
            headers=self.alice_hdrs,
        )
        self.assertEqual(alice_resp.status_code, 200)
        alice_body = alice_resp.json()
        self.assertEqual(alice_body["removed_count"], 1)
        self.assertEqual(alice_body["remaining_cloud_count"], 1)

        remaining = self._remaining_ids()
        self.assertNotIn("alice-orphan", remaining)
        self.assertIn("alice-connected", remaining)
        self.assertIn("orphan-admin", remaining)
        self.assertIn("orphan-unowned", remaining)

        # Admin purge-disconnected without include_all_cloud removes orphaned admin/unowned but keeps Alice's connected item
        admin_orphan_resp = self.client.post(
            "/api/sync/purge-disconnected",
            json={"include_all_cloud": False},
            headers=self.admin_hdrs,
        )
        self.assertEqual(admin_orphan_resp.status_code, 200)
        admin_orphan_body = admin_orphan_resp.json()
        self.assertEqual(admin_orphan_body["removed_count"], 2)
        self.assertEqual(admin_orphan_body["remaining_cloud_count"], 1)

        remaining = self._remaining_ids()
        self.assertNotIn("orphan-admin", remaining)
        self.assertNotIn("orphan-unowned", remaining)
        self.assertIn("alice-connected", remaining)
        self.assertIn("disk-protected", remaining)

        # Admin purge-disconnected with include_all_cloud=True clears remaining REMOTE_ONLY entries while keeping local file
        admin_all_resp = self.client.post(
            "/api/sync/purge-disconnected",
            json={"include_all_cloud": True},
            headers=self.admin_hdrs,
        )
        self.assertEqual(admin_all_resp.status_code, 200)
        admin_all_body = admin_all_resp.json()
        self.assertEqual(admin_all_body["removed_count"], 1)
        self.assertEqual(admin_all_body["remaining_cloud_count"], 0)

        remaining = self._remaining_ids()
        self.assertNotIn("alice-connected", remaining)
        self.assertIn("disk-protected", remaining)

    def test_purge_removes_non_remote_statuses_without_disk_file(self):
        self._create_video(
            video_id="pri-failed",
            title="Failed Drive Pull",
            source="GDRIVE",
            drive_file_id="gd-failed",
            drive_account_id="primary",
            owner_username="admin",
            status="FAILED",
        )
        self._create_video(
            video_id="pri-downloading",
            title="Stuck Drive Download",
            source="GDRIVE",
            drive_file_id="gd-dl",
            drive_account_id="primary",
            owner_username="admin",
            status="DOWNLOADING",
        )
        self._create_video(
            video_id="pri-missing-disk",
            title="Missing Cached File",
            source="GDRIVE",
            drive_file_id="gd-missing",
            drive_account_id="primary",
            owner_username="admin",
            status="LOCAL_READY",
            local_path="/nonexistent/path/missing.mp4",
        )
        self._create_video(
            video_id="pri-valid-disk",
            title="Cached Valid File",
            source="GDRIVE",
            drive_file_id="gd-valid",
            drive_account_id="primary",
            owner_username="admin",
            status="LOCAL_READY",
            local_path=self.local_file_path,
        )

        resp = self.client.post(
            "/api/sync/purge-disconnected",
            json={"include_all_cloud": False},
            headers=self.admin_hdrs,
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["removed_count"], 3)

        remaining = self._remaining_ids()
        self.assertNotIn("pri-failed", remaining)
        self.assertNotIn("pri-downloading", remaining)
        self.assertNotIn("pri-missing-disk", remaining)
        self.assertIn("pri-valid-disk", remaining)

    def test_admin_disconnect_clears_legacy_unscoped_drive_config(self):
        legacy_oauth = json.dumps({"token": "legacy-tok", "refresh_token": "legacy-ref"})
        asyncio.run(self.repo.save_setting("drive_config", {"auth_type": "oauth", "oauth_token": legacy_oauth}))
        self._seed_primary("admin", "admin@example.com")

        resp = self.client.post(
            "/api/sync/config",
            json={"clear_credentials": True},
            headers=self.admin_hdrs,
        )
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.json()["configured"])

        unscoped = asyncio.run(self.repo.get_setting("drive_config")) or {}
        self.assertEqual(unscoped.get("oauth_token", ""), "")
        self.assertEqual(unscoped.get("auth_type"), "none")

    def test_continue_watching_prunes_deleted_drive_videos(self):
        self._create_video(
            video_id="keep-local",
            title="Local Film",
            source="LOCAL",
            owner_username="admin",
            status="LOCAL_READY",
            local_path=self.local_file_path,
        )
        self._create_video(
            video_id="gone-drive",
            title="Removed Drive Clip",
            source="GDRIVE",
            drive_file_id="gd-gone",
            drive_account_id="primary",
            owner_username="admin",
            status="REMOTE_ONLY",
        )

        client_id = "test_client_1234"
        for vid, title in (("keep-local", "Local Film"), ("gone-drive", "Removed Drive Clip")):
            save_resp = self.client.post(
                "/api/client/continue-watching",
                json={
                    "client_id": client_id,
                    "item_id": vid,
                    "title": title,
                    "position_seconds": 120,
                    "duration_seconds": 600,
                    "source_type": "library",
                },
                headers=self.admin_hdrs,
            )
            self.assertEqual(save_resp.status_code, 200)

        # Disconnect primary drive -> removes gone-drive from repo
        disc = self.client.post(
            "/api/sync/config",
            json={"clear_credentials": True},
            headers=self.admin_hdrs,
        )
        self.assertEqual(disc.status_code, 200)

        cw_resp = self.client.get(
            f"/api/client/continue-watching?client_id={client_id}",
            headers=self.admin_hdrs,
        )
        self.assertEqual(cw_resp.status_code, 200)
        cw_ids = [item["item_id"] for item in cw_resp.json()["items"]]
        self.assertEqual(cw_ids, ["keep-local"])


if __name__ == "__main__":
    unittest.main()
