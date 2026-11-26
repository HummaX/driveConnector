"""End-to-end integration tests for SQLite persistence, live app routes, streaming, and security."""

import asyncio
from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import Settings
from backend.database import SQLiteMediaRepository
from backend.providers.local import LocalFileSystemProvider
from backend.providers.mock import MockStorageProvider


class SQLitePersistenceTests(unittest.IsolatedAsyncioTestCase):
    async def test_sqlite_persists_across_repository_restarts(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "driveconnector.db"
            repo1 = SQLiteMediaRepository(db_path)

            await repo1.upsert_drive_video(
                drive_file_id="drive-abc",
                title="Persist Movie.mp4",
                file_size_bytes=987654,
                poster_url="/metadata/v1/poster.jpg",
                assigned_video_id="vid-persist-1",
            )
            await repo1.update_video(
                "vid-persist-1", {"last_position_seconds": 42.5, "watched": False}
            )
            await repo1.save_setting(
                "drive_config", {"auth_type": "api_key", "api_key": "secret-key", "folder_id": "fld-1"}
            )

            # Re-open a fresh instance pointing at the same SQLite file
            repo2 = SQLiteMediaRepository(db_path)
            vid = await repo2.get_by_id("vid-persist-1")
            self.assertIsNotNone(vid)
            self.assertEqual(vid["title"], "Persist Movie.mp4")
            self.assertEqual(vid["last_position_seconds"], 42.5)

            items, total = await repo2.list_videos(search="Persist")
            self.assertEqual(total, 1)
            self.assertEqual(items[0]["video_id"], "vid-persist-1")

            cfg = await repo2.get_setting("drive_config")
            self.assertIsNotNone(cfg)
            self.assertEqual(cfg["folder_id"], "fld-1")


class EndToEndAppIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="dc-e2e-")
        self.storage = Path(self.tmp.name) / "storage"
        self.videos_dir = self.storage / "videos"
        self.metadata_dir = self.storage / "metadata"
        self.videos_dir.mkdir(parents=True, exist_ok=True)
        self.metadata_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.storage / "driveconnector.db"
        self.repo = SQLiteMediaRepository(self.db_path)
        self.settings = Settings(
            STORAGE_DIR=str(self.storage),
            JWT_SECRET_KEY="e2e-test-secret-key-at-least-32-characters",
            DISABLE_AUTH=True,
        )

    def tearDown(self):
        self.tmp.cleanup()

    def test_full_local_scan_stream_progress_and_metadata_flow(self):
        sample_file = self.videos_dir / "Sample Cinema.mp4"
        payload = b"0123456789ABCDEF" * 1024  # 16 KB
        sample_file.write_bytes(payload)

        poster_dir = self.metadata_dir / "vid-meta-1"
        poster_dir.mkdir(parents=True, exist_ok=True)
        (poster_dir / "poster.jpg").write_bytes(b"\xff\xd8\xff\xe0FAKEJPEG")
        (poster_dir / "audio_track_0.m4a").write_bytes(b"FAKEAUDIO0123456")
        (poster_dir / "sub_track_0.vtt").write_text("WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello world\n", encoding="utf-8")

        app = create_app(
            settings=self.settings,
            db=self.repo,
            storage_provider=LocalFileSystemProvider(self.videos_dir),
            testing=True,
        )

        with TestClient(app) as client:
            # 1. Root UI and static JS load
            self.assertEqual(client.get("/").status_code, 200)
            self.assertEqual(client.get("/static/app.js").status_code, 200)

            # 2. Health endpoint reports sqlite & storage
            health = client.get("/api/health").json()
            self.assertEqual(health["status"], "healthy")
            self.assertEqual(health["db_backend"], "sqlite")

            # 3. Scan local directory
            scan_res = client.post("/api/media/scan-local")
            self.assertEqual(scan_res.status_code, 200)
            scan_data = scan_res.json()
            self.assertEqual(scan_data["scanned"], 1)
            self.assertEqual(scan_data["added"], 1)
            video_id = scan_data["items"][0]["video_id"]

            # 4. Stream local file (200 full, 206 partial, 416 bad range, HEAD)
            full_res = client.get(f"/api/media/{video_id}/stream")
            self.assertEqual(full_res.status_code, 200)
            self.assertEqual(full_res.content, payload)

            part_res = client.get(f"/api/media/{video_id}/stream", headers={"Range": "bytes=10-29"})
            self.assertEqual(part_res.status_code, 206)
            self.assertEqual(part_res.content, payload[10:30])
            self.assertEqual(part_res.headers["content-range"], f"bytes 10-29/{len(payload)}")

            bad_res = client.get(f"/api/media/{video_id}/stream", headers={"Range": "bytes=999999-"})
            self.assertEqual(bad_res.status_code, 416)

            head_res = client.head(f"/api/media/{video_id}/stream")
            self.assertEqual(head_res.status_code, 200)
            self.assertEqual(int(head_res.headers["content-length"]), len(payload))

            # 5. Save & persist watch progress
            prog_res = client.post(
                f"/api/media/{video_id}/progress",
                json={"position_seconds": 125.5, "duration_seconds": 200.0},
            )
            self.assertEqual(prog_res.status_code, 200)
            self.assertEqual(prog_res.json()["last_position_seconds"], 125.5)
            self.assertFalse(prog_res.json()["watched"])

            detail = client.get(f"/api/media/{video_id}").json()
            self.assertEqual(detail["last_position_seconds"], 125.5)

            # 6. Metadata serving & audio HEAD support
            poster_res = client.get("/metadata/vid-meta-1/poster.jpg")
            self.assertEqual(poster_res.status_code, 200)
            self.assertTrue(poster_res.content.startswith(b"\xff\xd8\xff"))

            audio_head = client.head("/api/media/vid-meta-1/audio/0")
            self.assertEqual(audio_head.status_code, 200)
            self.assertEqual(int(audio_head.headers["content-length"]), 16)

            sub_get = client.get("/api/media/vid-meta-1/subtitles/0")
            self.assertEqual(sub_get.status_code, 200)
            self.assertIn("Hello world", sub_get.text)
            self.assertEqual(client.head("/api/media/vid-meta-1/subtitles/0").status_code, 200)
            self.assertEqual(client.get("/api/media/vid-meta-1/subtitles/9").status_code, 404)

            probe_res = client.post(f"/api/media/{video_id}/probe")
            self.assertEqual(probe_res.status_code, 200)
            self.assertIn("audio_tracks", probe_res.json())
            self.assertIn("subtitle_tracks", probe_res.json())

            # 7. Active transfers & Drive test endpoint exist
            self.assertEqual(client.get("/api/media/transfers/active").status_code, 200)
            self.assertEqual(client.post("/api/sync/test", json={}).status_code, 200)

            # 8. SSRF URL ingestion rejection
            ssrf_res = client.post(
                "/api/media/ingest-url",
                json={"url": "http://127.0.0.1:8000/secret.mp4"},
            )
            self.assertEqual(ssrf_res.status_code, 400)

    def test_cloud_non_range_stream_returns_full_payload_without_16mb_truncation(self):
        # Create payload larger than 16 MB burst cap (17 MB)
        total_size = 17 * 1024 * 1024
        big_payload = b"ABCD" * (total_size // 4)
        mock_provider = MockStorageProvider({"big-drive-id": big_payload})

        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "big-cloud-vid",
                    "title": "Big Cloud Video.mp4",
                    "source": "GDRIVE",
                    "drive_file_id": "big-drive-id",
                    "file_size_bytes": total_size,
                    "status": "REMOTE_ONLY",
                }
            )
        )

        app = create_app(
            settings=self.settings,
            db=self.repo,
            storage_provider=mock_provider,
            testing=True,
        )

        with TestClient(app) as client:
            res = client.get("/api/media/big-cloud-vid/stream")
            self.assertEqual(res.status_code, 200)
            self.assertEqual(int(res.headers["content-length"]), total_size)
            self.assertEqual(len(res.content), total_size)

    def test_local_provider_blocks_sibling_prefix_traversal(self):
        sibling = Path(self.tmp.name) / "storage_evil"
        sibling.mkdir(parents=True, exist_ok=True)
        (sibling / "secret.mp4").write_bytes(b"SECRET")

        provider = LocalFileSystemProvider(self.storage)
        with self.assertRaises(ValueError):
            asyncio.run(provider.list_items(folder_id="../storage_evil"))


if __name__ == "__main__":
    unittest.main()
