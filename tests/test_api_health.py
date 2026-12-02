"""Automated contract verification for /api/health endpoint."""

import unittest

from tests.fixtures import get_test_client


class ApiHealthTests(unittest.TestCase):
    def setUp(self):
        self.client, self.repo, _, _ = get_test_client()

    def tearDown(self):
        self.client.close()

    def test_health_check_returns_ok_and_metadata(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertEqual(data.get("status"), "healthy")
        self.assertEqual(data.get("version"), "2.1.0")
        self.assertIn("uptime_seconds", data)
        self.assertGreaterEqual(data["uptime_seconds"], 0.0)
        self.assertEqual(data.get("database"), "connected")

        # Storage capacity verification
        self.assertIn("storage", data)
        storage = data["storage"]
        self.assertIn("total_bytes", storage)
        self.assertIn("free_bytes", storage)
        self.assertIn("percent_free", storage)

        # Build / GitHub metadata verification
        self.assertIn("build", data)
        build = data["build"]
        self.assertEqual(build.get("repo_name"), "HummaX/driveConnector")
        self.assertIn("github.com/HummaX/driveConnector", build.get("repo_url", ""))
        self.assertTrue(build.get("git_commit"))
        self.assertTrue(build.get("last_updated"))

    def test_health_check_allows_head_method(self):
        response = self.client.head("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b"")

    def test_mongo_storage_breakdown_and_repo_backed_session_stores(self):
        import asyncio
        import tempfile
        from pathlib import Path
        from fastapi.testclient import TestClient

        from backend.app import create_app
        from backend.auth import DeviceSessionStore, RefreshTokenStore
        from backend.config import Settings
        from backend.database import InMemoryMediaRepository

        class _FakeMongoDB:
            async def command(self, cmd):
                if cmd == "dbStats":
                    return {"storageSize": 409600, "indexSize": 114688}
                return {}

        repo = InMemoryMediaRepository()
        repo.db = _FakeMongoDB()
        with tempfile.TemporaryDirectory() as tmpdir:
            cfg = Settings(
                _env_file=None,
                STORAGE_DIR=str(Path(tmpdir) / "s"),
                HLS_RAM_DIR=str(Path(tmpdir) / "r"),
                SPRITES_DIR=str(Path(tmpdir) / "sp"),
                DISABLE_AUTH=True,
            )
            app = create_app(settings=cfg, db=repo, testing=True)
            with TestClient(app) as client:
                brk = client.get("/api/health/storage-breakdown").json()
                self.assertEqual(brk["db_bytes"], 409600 + 114688)

        async def _verify_stores():
            s1 = DeviceSessionStore()
            r1 = RefreshTokenStore()
            s1.attach_repository(repo)
            r1.attach_repository(repo)
            await r1.issue("jti-persist-1", "alice", 3600)
            await s1.register(
                session_id="sess-persist-1",
                username="alice",
                role="member",
                device_label="Chrome · Windows",
                platform="web",
                ip="127.0.0.1",
                refresh_jti="jti-persist-1",
                ttl_seconds=3600,
            )

            # Simulate restart with fresh instances reading from same repo
            s2 = DeviceSessionStore()
            r2 = RefreshTokenStore()
            s2.attach_repository(repo)
            r2.attach_repository(repo)
            all_s = await s2.list_for_user("alice")
            self.assertEqual(len(all_s), 1)
            self.assertEqual(all_s[0]["session_id"], "sess-persist-1")
            self.assertTrue(await r2.consume("jti-persist-1"))
            self.assertFalse(await r2.consume("jti-persist-1"))
            await s2.revoke("sess-persist-1")
            s3 = DeviceSessionStore()
            s3.attach_repository(repo)
            self.assertTrue(await s3.is_revoked("sess-persist-1"))

        asyncio.run(_verify_stores())


if __name__ == "__main__":
    unittest.main()
