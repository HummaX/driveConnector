"""Tests for CEO roadmap features: per-device sessions, analytics, prewarm, HLS audio track, season packs."""

from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.analytics import playback_analytics
from backend.app import create_app
from backend.auth import device_session_store
from backend.config import Settings
from backend.database import InMemoryMediaRepository, VideoModel
from backend.hls_manager import HLSSessionManager, build_hls_ffmpeg_command, detect_hw_video_encoder


class RoadmapFeaturesTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cfg = Settings(
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=False,
            JWT_SECRET_KEY="test-jwt-secret-key-at-least-32-chars",
            RESERVED_DISK_RATIO=0.0,
        )
        self.repo = InMemoryMediaRepository()
        playback_analytics.clear()
        device_session_store._sessions.clear()
        device_session_store._revoked.clear()

    def tearDown(self):
        self.tmp.cleanup()

    def test_per_device_sessions_and_remote_sign_out(self):
        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            reg = client.post(
                "/api/auth/register",
                json={"username": "alice", "password": "password123", "display_name": "Alice"},
                headers={"X-Device-Name": "Pixel 6 - Android App"},
            )
            self.assertEqual(reg.status_code, 200)
            token1 = reg.json()["access_token"]
            sid1 = reg.json()["session_id"]

            login2 = client.post(
                "/api/auth/token",
                json={"username": "alice", "password": "password123"},
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0"},
            )
            self.assertEqual(login2.status_code, 200)
            token2 = login2.json()["access_token"]
            sid2 = login2.json()["session_id"]
            self.assertNotEqual(sid1, sid2)

            sess_res = client.get("/api/auth/sessions", headers={"Authorization": f"Bearer {token1}"})
            self.assertEqual(sess_res.status_code, 200)
            sessions = sess_res.json()["sessions"]
            self.assertEqual(len(sessions), 2)
            labels = {s["session_id"]: s["device_label"] for s in sessions}
            self.assertEqual(labels[sid1], "Pixel 6 - Android App")
            self.assertIn("Chrome", labels[sid2])

            # Revoke device 2 using device 1
            rev_res = client.delete(f"/api/auth/sessions/{sid2}", headers={"Authorization": f"Bearer {token1}"})
            self.assertEqual(rev_res.status_code, 200)
            self.assertTrue(rev_res.json()["revoked"])

            # Device 2 is immediately rejected (401); device 1 continues working (200)
            me2 = client.get("/api/auth/me?strict=1", headers={"Authorization": f"Bearer {token2}"})
            self.assertEqual(me2.status_code, 401)
            me1 = client.get("/api/auth/me?strict=1", headers={"Authorization": f"Bearer {token1}"})
            self.assertEqual(me1.status_code, 200)

    def test_playback_analytics_storage_quotas_and_prewarm(self):
        admin_cfg = Settings(
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=True,
            ADMIN_USERNAME="admin",
            RESERVED_DISK_RATIO=0.0,
        )
        app = create_app(settings=admin_cfg, db=self.repo, testing=True)
        vid_file = self.cfg.videos_dir / "vid-warm-1.mp4"
        vid_file.parent.mkdir(parents=True, exist_ok=True)
        vid_file.write_bytes(b"0" * 1024)

        with TestClient(app) as client:
            import asyncio

            doc = VideoModel(
                video_id="vid-warm-1",
                title="Inception 2010",
                source="LOCAL",
                url="/local/vid-warm-1.mp4",
                local_path=str(vid_file),
                file_size_bytes=2 * 1024 * 1024 * 1024,
                status="LOCAL_READY",
                owner_username="alice",
            ).model_dump()
            asyncio.run(self.repo.create_video(doc))

            pw_res = client.post("/api/media/vid-warm-1/prewarm")
            self.assertEqual(pw_res.status_code, 200)
            self.assertTrue(pw_res.json()["warmed"])
            self.assertEqual(pw_res.json()["bytes_warmed"], 1024)

            t_res = client.post(
                "/api/media/telemetry/playback",
                json={
                    "video_id": "vid-warm-1",
                    "startup_ms": 340,
                    "rebuffer_count": 1,
                    "quality": "1080p",
                    "platform": "android",
                },
            )
            self.assertEqual(t_res.status_code, 200)

            ana = client.get("/api/media/admin/analytics")
            self.assertEqual(ana.status_code, 200)
            body = ana.json()
            self.assertEqual(body["total_plays"], 1)
            self.assertEqual(body["avg_startup_ms"], 340)
            self.assertEqual(body["total_rebuffers"], 1)
            self.assertEqual(len(body["user_storage"]), 1)
            self.assertEqual(body["user_storage"][0]["username"], "alice")

    def test_hls_audio_track_mapping(self):
        cmd = build_hls_ffmpeg_command(
            "/tmp/sample.mkv",
            Path("/tmp/hls_out"),
            ffmpeg_bin="ffmpeg",
            quality="720p",
            audio_track=2,
        )
        map_pairs = [(cmd[i], cmd[i + 1]) for i in range(len(cmd) - 1) if cmd[i] == "-map"]
        self.assertIn(("-map", "0:a:2?"), map_pairs)

    def test_season_pack_download_queues_all_season_episodes(self):
        cfg = Settings(
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=True,
            REQUIRE_VPN_FOR_DISCOVER=False,
            TORRENT_CLIENT_URL="http://127.0.0.1:8080",
            RESERVED_DISK_RATIO=0.0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)

        fake_meta = {
            "id": "tt0903747",
            "type": "series",
            "name": "Breaking Bad",
            "poster": "https://img.test/bb.jpg",
            "episodes": [
                {"id": "tt0903747:1:1", "season": 1, "episode": 1, "title": "Pilot"},
                {"id": "tt0903747:1:2", "season": 1, "episode": 2, "title": "Cat's in the Bag"},
                {"id": "tt0903747:2:1", "season": 2, "episode": 1, "title": "Seven Thirty-Seven"},
            ],
        }
        fake_streams = {
            "streams": [
                {
                    "infohash": "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
                    "file_idx": 0,
                    "quality": "1080p",
                    "seeds": 90,
                    "sources": [],
                }
            ]
        }

        with patch("backend.routes.discover.get_discover_meta", return_value=fake_meta), patch(
            "backend.routes.discover.list_discover_streams", return_value=fake_streams
        ), patch("backend.routes.discover.is_torrent_client_available", return_value=True), patch(
            "backend.routes.discover.apply_torrent_speed_preferences", return_value=True
        ), patch("backend.routes.discover.add_magnet", return_value=True), patch(
            "backend.routes.discover._spawn_torrent_watcher"
        ):
            with TestClient(app) as client:
                res = client.post(
                    "/api/discover/download-season",
                    json={"imdb_id": "tt0903747", "series_name": "Breaking Bad", "season": 1},
                )
                self.assertEqual(res.status_code, 200)
                data = res.json()
                self.assertEqual(data["season"], 1)
                self.assertEqual(data["total_episodes"], 2)
                self.assertGreaterEqual(data["queued_count"] + data["skipped_count"], 2)

    def test_discover_meta_includes_seasons_episodes_and_videos(self):
        cfg = Settings(STORAGE_DIR=self.tmp.name, DISABLE_AUTH=True, RESERVED_DISK_RATIO=0.0)
        app = create_app(settings=cfg, db=self.repo, testing=True)

        class _FakeResp:
            status_code = 200

            def json(self):
                return {
                    "meta": {
                        "name": "Dark",
                        "videos": [
                            {"id": "tt5753856:1:1", "season": 1, "episode": 1, "title": "Secrets"},
                            {"id": "tt5753856:2:1", "season": 2, "episode": 1, "title": "Beginnings"},
                            {"id": "tt5753856:3:1", "season": 3, "episode": 1, "title": "Deja-vu"},
                        ],
                    }
                }

        class _FakeClient:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, *_a, **_kw):
                return _FakeResp()

        with patch("backend.routes.discover.httpx.AsyncClient", return_value=_FakeClient()):
            with TestClient(app) as client:
                res = client.get("/api/discover/meta/series/tt5753856")
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertEqual(body["seasons"], [1, 2, 3])
                self.assertEqual(len(body["episodes"]), 3)
                self.assertEqual(len(body["videos"]), 3)

    def test_discover_download_prevents_duplicates_and_deduplicate_cleans_up(self):
        cfg = Settings(
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=True,
            REQUIRE_VPN_FOR_DISCOVER=False,
            TORRENT_CLIENT_URL="http://127.0.0.1:8080",
            RESERVED_DISK_RATIO=0.0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)

        import asyncio

        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="dup_1",
                    title="The Mosquito Bowl (1080p · WEBRip)",
                    status="LOCAL_READY",
                    file_size_bytes=1_000_000,
                    poster_url="https://img.test/mb.jpg",
                ).model_dump()
            )
        )
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="dup_2",
                    title="The Mosquito Bowl 2026 1080p WEB-DL HEVC x265 5.1 BONE",
                    status="LOCAL_READY",
                    file_size_bytes=500_000,
                ).model_dump()
            )
        )

        with TestClient(app) as client:
            res = client.post(
                "/api/discover/download",
                json={
                    "infohash": "ffffffffffffffffffffffffffffffffffffffff",
                    "file_idx": 0,
                    "title": "The Mosquito Bowl (1080p · BluRay)",
                },
            )
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertTrue(body.get("duplicate"))
            self.assertTrue(body.get("already_ready"))

            dedup = client.post("/api/media/deduplicate")
            self.assertEqual(dedup.status_code, 200)
            d_body = dedup.json()
            self.assertEqual(d_body["removed_count"], 1)
            self.assertEqual(d_body["kept_count"], 1)
            self.assertEqual(d_body["removed_ids"], ["dup_2"])

    def test_list_media_accepts_mobile_limit_200(self):
        cfg = Settings(
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            res = client.get("/api/media?page=1&limit=200")
            self.assertEqual(res.status_code, 200)
            self.assertIn("items", res.json())

    def test_thumbnails_vtt_rewrites_relative_sprites_and_hides_when_missing(self):
        cfg = Settings(
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
        )
        meta_dir = cfg.metadata_dir / "vid_spr"
        meta_dir.mkdir(parents=True, exist_ok=True)
        vtt_file = meta_dir / "thumbnails.vtt"
        vtt_file.write_text(
            "WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nsprites.jpg#xywh=0,0,160,90\n",
            encoding="utf-8",
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            missing_res = client.get("/api/media/vid_spr/thumbnails.vtt")
            self.assertEqual(missing_res.status_code, 200)
            self.assertEqual(missing_res.text, "WEBVTT\n")

            (meta_dir / "sprites.jpg").write_bytes(b"\xff\xd8\xff\xe0FAKEJPEG")
            signed_res = client.get("/api/media/vid_spr/thumbnails.vtt?exp=9999999999&sig=test")
            self.assertEqual(signed_res.status_code, 200)
            self.assertIn(
                "/api/media/vid_spr/sprites.jpg?exp=9999999999&sig=test#xywh=0,0,160,90",
                signed_res.text,
            )

    def test_hls_transcode_sets_yuv420p_and_avoids_broken_nvenc(self):
        import asyncio
        from types import SimpleNamespace

        cmd = build_hls_ffmpeg_command(
            "/tmp/in.mkv", Path("/tmp/hls"), quality="720p", hw_encoder="libx264"
        )
        for token in ("-pix_fmt", "yuv420p", "scale=-2:720", "libx264"):
            self.assertIn(token, cmd)

        with patch(
            "backend.hls_manager.subprocess.run",
            side_effect=[
                SimpleNamespace(returncode=0, stdout="V..... h264_nvenc\n", stderr=""),
                SimpleNamespace(returncode=1, stdout="", stderr="No NVENC capable devices found"),
            ],
        ):
            self.assertEqual(detect_hw_video_encoder("ffmpeg"), "libx264")

        mgr = HLSSessionManager(Path(self.tmp.name) / "hls-ram")
        with patch.object(mgr, "_spawn_ffmpeg", return_value=True) as spawn_mock:
            session = asyncio.run(
                mgr.start_session(
                    source_url="/tmp/in.mkv",
                    media_key="vid_eof",
                    start_sec=599.0,
                    known_duration=600.0,
                    quality="720p",
                )
            )
            self.assertEqual(session.stream_offset_sec, 0.0)
            spawn_mock.assert_awaited_once()

    def test_signed_urls_reports_compatibility_and_recommended_hls_quality(self):
        import asyncio

        cfg = Settings(
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
        )
        mkv_file = Path(self.tmp.name) / "videos" / "vid_hevc_mkv.mkv"
        mkv_file.parent.mkdir(parents=True, exist_ok=True)
        mkv_file.write_bytes(b"FAKE-MKV")
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="vid_hevc_mkv",
                    title="Movie.2026.1080p.HEVC.mkv",
                    local_path=str(mkv_file),
                    codec="hevc",
                    status="LOCAL_READY",
                    file_size_bytes=2_000_000,
                ).model_dump()
            )
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            res = client.post("/api/media/vid_hevc_mkv/signed-urls")
            self.assertEqual(res.status_code, 200)
            body = res.json()
            self.assertIs(body["direct_play_compatible"], False)
            self.assertEqual(body["recommended_hls_quality"], "1080p")
            self.assertIs(body["hls_supported"], True)

    def test_ingest_url_hls_remux_command_and_header_sanitization(self):
        from backend.transfer_jobs import _build_hls_ingest_ffmpeg_command, _sanitize_http_headers

        clean_hdrs = _sanitize_http_headers(
            {
                "Referer": "https://example.com/watch\r\nX-Injected: bad",
                "User-Agent": "Mozilla/5.0",
                "Cookie": "secret=1",
                "X-Evil": "drop-me",
            }
        )
        self.assertEqual(
            clean_hdrs,
            {"Referer": "https://example.com/watchX-Injected: bad", "User-Agent": "Mozilla/5.0"},
        )
        cmd = _build_hls_ingest_ffmpeg_command(
            "https://cdn.example.com/hls/index-1080p.m3u8?tok=1",
            Path("/tmp/out.mp4"),
            headers=clean_hdrs,
            ffmpeg_bin="ffmpeg",
        )
        for token in ("-headers", "-c", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart"):
            self.assertIn(token, cmd)

        cfg = Settings(
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=True,
            RESERVED_DISK_RATIO=0.0,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        captured_payloads = []

        class _MockBroker:
            async def set_transfer(self, *_a, **_k):
                return None

            async def enqueue_job(self, job_type, payload, **_k):
                captured_payloads.append((job_type, payload))

        with patch("backend.routes.media.validate_external_url", return_value=None):
            with TestClient(app) as client:
                app.state.transfer_broker = _MockBroker()
                res = client.post(
                    "/api/media/ingest-url",
                    json={
                        "url": "https://cdn.example.com/hls/index-1080p.m3u8?tok=1",
                        "title": "Sample Clip",
                        "headers": {"Referer": "https://example.com/view"},
                    },
                )
                self.assertEqual(res.status_code, 200)
                self.assertEqual(len(captured_payloads), 1)
                job_type, payload = captured_payloads[0]
                self.assertEqual(job_type, "download_url")
                self.assertTrue(payload["dest_path"].endswith(".mp4"))
                self.assertEqual(payload["headers"], {"Referer": "https://example.com/view"})
