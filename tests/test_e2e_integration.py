"""End-to-end integration tests for SQLite persistence, live app routes, streaming, and security."""

import asyncio
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import Settings
from backend.database import SQLiteMediaRepository
from backend.metadata import extract_tracks_single_pass, format_resolution_tag, is_corrupt_mp4_file
from backend.providers.local import LocalFileSystemProvider
from backend.providers.mock import MockStorageProvider
from backend.routes.media import recover_interrupted_jobs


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
            self.assertEqual(full_res.headers["cache-control"], "private, max-age=3600")
            self.assertIn("etag", full_res.headers)

            part_res = client.get(f"/api/media/{video_id}/stream", headers={"Range": "bytes=10-29"})
            self.assertEqual(part_res.status_code, 206)
            self.assertEqual(part_res.content, payload[10:30])
            self.assertEqual(part_res.headers["content-range"], f"bytes 10-29/{len(payload)}")
            self.assertEqual(part_res.headers["cache-control"], "private, max-age=3600")
            self.assertIn("etag", part_res.headers)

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
            self.assertEqual(audio_head.headers["cache-control"], "private, max-age=3600")
            self.assertIn("etag", audio_head.headers)

            audio_part = client.get("/api/media/vid-meta-1/audio/0", headers={"Range": "bytes=0-"})
            self.assertEqual(audio_part.status_code, 206)
            self.assertEqual(audio_part.headers["cache-control"], "private, max-age=3600")
            self.assertEqual(audio_part.headers["content-range"], "bytes 0-15/16")

            # Large audio range is capped at 2 MB burst
            (poster_dir / "audio_track_1.m4a").write_bytes(b"A" * (3 * 1024 * 1024))
            big_audio = client.get("/api/media/vid-meta-1/audio/1", headers={"Range": "bytes=0-"})
            self.assertEqual(big_audio.status_code, 206)
            self.assertEqual(int(big_audio.headers["content-length"]), 2 * 1024 * 1024)
            self.assertEqual(big_audio.headers["content-range"], f"bytes 0-{2 * 1024 * 1024 - 1}/{3 * 1024 * 1024}")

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

    def test_upload_folders_playlists_bulk_sync_and_cache_clear(self):
        # Nested subfolder for scan-local folder grouping
        sub_dir = self.videos_dir / "Movies" / "SciFi"
        sub_dir.mkdir(parents=True, exist_ok=True)
        (sub_dir / "Inception.2010.1080p.BluRay.x264.mp4").write_bytes(b"MOVIEBYTES" * 100)

        # Cached GDRIVE video to verify clear-cache preserves metadata & progress
        cached_drive = self.videos_dir / "drive-cached-1.mp4"
        cached_drive.write_bytes(b"DRIVECACHED" * 200)
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "drive-cached-1",
                    "title": "Drive Cached Film",
                    "source": "GDRIVE",
                    "drive_file_id": "gdrive-xyz",
                    "local_path": str(cached_drive),
                    "file_size_bytes": cached_drive.stat().st_size,
                    "status": "LOCAL_READY",
                    "last_position_seconds": 88.0,
                }
            )
        )

        app = create_app(
            settings=self.settings,
            db=self.repo,
            storage_provider=LocalFileSystemProvider(self.videos_dir),
            testing=True,
        )

        with TestClient(app) as client:
            # 1. Recursive scan preserves folder_path & /api/media/folders aggregates it
            scan = client.post("/api/media/scan-local").json()
            self.assertEqual(scan["added"], 1)
            scanned_vid = scan["items"][0]
            self.assertEqual(scanned_vid["folder_path"], "Movies/SciFi")

            folders_res = client.get("/api/media/folders").json()
            self.assertTrue(any(f["path"] == "Movies/SciFi" for f in folders_res["folders"]))

            # 2. Multipart upload + stream back
            upload_res = client.post(
                "/api/media/upload",
                data={"folder_path": "Uploads"},
                files={"file": ("Clip Test.mp4", b"UPLOADPAYLOAD1234", "video/mp4")},
            )
            self.assertEqual(upload_res.status_code, 200)
            up_id = upload_res.json()["video"]["video_id"]
            self.assertEqual(upload_res.json()["video"]["folder_path"], "Uploads")
            self.assertEqual(client.get(f"/api/media/{up_id}/stream").content, b"UPLOADPAYLOAD1234")

            # 3. Flags (favorite / watch_later) & Bulk action
            flg = client.post(
                f"/api/media/{up_id}/flags",
                json={"is_favorite": True, "watch_later": True},
            ).json()
            self.assertTrue(flg["is_favorite"])
            self.assertTrue(flg["watch_later"])

            bulk = client.post(
                "/api/media/bulk",
                json={"action": "favorite", "video_ids": [scanned_vid["video_id"]]},
            )
            self.assertEqual(bulk.status_code, 200)
            self.assertEqual(bulk.json()["processed"], 1)

            # 4. Playlists CRUD
            pl = client.post("/api/playlists", json={"name": "Weekend", "video_ids": [up_id]}).json()
            pl_id = pl["playlist_id"]
            self.assertEqual(len(client.get("/api/playlists").json()["playlists"]), 1)
            pl2 = client.post(
                f"/api/playlists/{pl_id}/items",
                json={"video_ids": [scanned_vid["video_id"]], "mode": "add"},
            ).json()
            self.assertEqual(len(pl2["video_ids"]), 2)
            self.assertEqual(client.delete(f"/api/playlists/{pl_id}").status_code, 200)

            # 5. TMDB endpoints are removed
            self.assertEqual(client.get("/api/settings/tmdb").status_code, 404)
            self.assertEqual(client.post(f"/api/media/{scanned_vid['video_id']}/enrich").status_code, 404)

            # 6. Multi-folder Drive sync & schedule routes
            added_fld = client.post(
                "/api/sync/folders",
                json={"name": "Anime", "folder_id": "https://drive.google.com/drive/folders/abcXYZ123"},
            ).json()
            entry_id = added_fld["added"]["id"]
            self.assertEqual(client.post("/api/sync/schedule", json={"interval_minutes": 30}).json()["auto_sync_interval_minutes"], 30)
            self.assertEqual(client.delete(f"/api/sync/folders/{entry_id}").status_code, 200)

            # 7. Storage breakdown & Clear Cloud Cache
            brk = client.get("/api/health/storage-breakdown").json()
            self.assertEqual(brk["cloud_cached_count"], 1)
            self.assertGreater(brk["cloud_cached_bytes"], 0)

            clr = client.post("/api/media/clear-cache").json()
            self.assertEqual(clr["cleared_count"], 1)
            self.assertFalse(cached_drive.exists())
            refreshed = client.get("/api/media/drive-cached-1").json()
            self.assertEqual(refreshed["status"], "REMOTE_ONLY")
            self.assertEqual(refreshed["last_position_seconds"], 88.0)

    def test_single_pass_track_extraction_copies_aac_and_extracts_vtt_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            video_file = tmp_path / "movie.mkv"
            video_file.write_bytes(b"FAKEVIDEO")
            out_dir = tmp_path / "meta"
            calls = []

            class _FakeProc:
                returncode = 0

                async def communicate(self):
                    return b"", b""

            async def _fake_exec(*cmd, **kwargs):
                calls.append(list(cmd))
                for arg in cmd:
                    if str(arg).endswith(".m4a") or str(arg).endswith(".vtt"):
                        Path(arg).write_bytes(b"OK")
                return _FakeProc()

            audio_tracks = [
                {"index": 0, "codec": "aac", "language": "eng"},
                {"index": 1, "codec": "ac3", "language": "jpn"},
            ]
            subtitle_tracks = [
                {"index": 0, "codec": "subrip", "language": "eng"},
                {"index": 1, "codec": "ass", "language": "jpn"},
            ]

            with patch("backend.metadata.shutil.which", return_value="ffmpeg"), patch(
                "backend.metadata.asyncio.create_subprocess_exec", side_effect=_fake_exec
            ):
                res_audio, res_subs = asyncio.run(
                    extract_tracks_single_pass(video_file, out_dir, audio_tracks, subtitle_tracks, "vid-1")
                )

            self.assertEqual(len(calls), 1)
            cmd = calls[0]
            self.assertIn("copy", cmd)
            self.assertIn("+faststart", cmd)
            self.assertIn("-ac", cmd)
            self.assertIn("2", cmd)
            self.assertIn("webvtt", cmd)
            self.assertIn("-threads", cmd)
            self.assertTrue(all(a["extracted"] for a in res_audio))
            self.assertTrue(all(s["extracted"] for s in res_subs))
            self.assertEqual(res_subs[0]["url"], "/api/media/vid-1/subtitles/0")

    def test_resolution_tag_and_90_percent_resource_caps(self):
        self.assertEqual(format_resolution_tag(3840, 2160), "4K")
        self.assertEqual(format_resolution_tag(1920, 800), "1080p")
        self.assertEqual(format_resolution_tag(1280, 720), "720p")
        self.assertEqual(format_resolution_tag(854, 480), "480p")
        self.assertEqual(format_resolution_tag(640, 360), "SD")
        self.assertEqual(format_resolution_tag(0, 0), "")

        cfg = Settings(_env_file=None)
        self.assertEqual(cfg.PROCESSING_CPU_RATIO, 0.90)
        self.assertEqual(cfg.PROCESSING_RAM_RATIO, 0.90)
        self.assertEqual(cfg.RESERVED_RAM_RATIO, 0.10)
        self.assertGreaterEqual(cfg.processing_cpu_threads, 1)
        with patch("backend.config.os.cpu_count", return_value=10):
            self.assertEqual(cfg.processing_cpu_threads, 9)
        self.assertEqual(cfg.processing_ram_limit_bytes, int(cfg.total_ram_bytes * 0.90))

    def test_startup_recovers_interrupted_processing_and_downloading_videos(self):
        ready_file = self.videos_dir / "proc-stuck-1.mp4"
        ready_file.write_bytes(b"READYBYTES" * 100)
        part_file = self.videos_dir / "dl-drive-stuck.part"
        part_file.write_bytes(b"PARTIAL")

        async def _setup_and_recover():
            await self.repo.create_video(
                {
                    "video_id": "proc-stuck-1",
                    "title": "Interrupted Film.mp4",
                    "source": "GDRIVE",
                    "drive_file_id": "gd-1",
                    "local_path": str(ready_file),
                    "file_size_bytes": 0,
                    "status": "PROCESSING",
                }
            )
            await self.repo.create_video(
                {
                    "video_id": "dl-drive-stuck",
                    "title": "Interrupted Drive DL.mp4",
                    "source": "GDRIVE",
                    "drive_file_id": "gd-2",
                    "status": "DOWNLOADING",
                }
            )
            await self.repo.create_video(
                {
                    "video_id": "dl-url-stuck",
                    "title": "Interrupted URL DL.mp4",
                    "source": "URL",
                    "url": "https://example.com/v.mp4",
                    "status": "DOWNLOADING",
                }
            )
            summary = await recover_interrupted_jobs(
                self.repo, self.settings, transfers={}, resume_metadata=False
            )
            v1 = await self.repo.get_by_id("proc-stuck-1")
            v2 = await self.repo.get_by_id("dl-drive-stuck")
            v3 = await self.repo.get_by_id("dl-url-stuck")
            return summary, v1, v2, v3

        summary, v1, v2, v3 = asyncio.run(_setup_and_recover())
        self.assertEqual(summary["recovered_ready"], 1)
        self.assertEqual(summary["reset_remote"], 1)
        self.assertEqual(summary["marked_failed"], 1)
        self.assertEqual(v1["status"], "LOCAL_READY")
        self.assertEqual(v1["file_size_bytes"], ready_file.stat().st_size)
        self.assertEqual(v2["status"], "REMOTE_ONLY")
        self.assertFalse(part_file.exists())
        self.assertEqual(v3["status"], "FAILED")

    def test_is_corrupt_mp4_file_detects_truncated_mdat_zero_and_accepts_moov(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            # 1. Truncated M4A (ftyp + free + mdat size=0, no moov)
            bad = t / "bad.m4a"
            bad.write_bytes(
                struct.pack(">I4s", 28, b"ftyp") + b"\x00" * 20
                + struct.pack(">I4s", 8, b"free")
                + struct.pack(">I4s", 0, b"mdat") + b"\xaa" * 32
            )
            self.assertTrue(is_corrupt_mp4_file(bad))

            # 2. Valid faststart M4A (ftyp + moov + mdat)
            good_fast = t / "fast.m4a"
            good_fast.write_bytes(
                struct.pack(">I4s", 28, b"ftyp") + b"\x00" * 20
                + struct.pack(">I4s", 16, b"moov") + b"\x00" * 8
                + struct.pack(">I4s", 16, b"mdat") + b"\x00" * 8
            )
            self.assertFalse(is_corrupt_mp4_file(good_fast))

            # 3. Valid non-faststart M4A (ftyp + mdat + moov)
            good_tail = t / "tail.m4a"
            good_tail.write_bytes(
                struct.pack(">I4s", 28, b"ftyp") + b"\x00" * 20
                + struct.pack(">I4s", 16, b"mdat") + b"\x00" * 8
                + struct.pack(">I4s", 16, b"moov") + b"\x00" * 8
            )
            self.assertFalse(is_corrupt_mp4_file(good_tail))


if __name__ == "__main__":
    unittest.main()
