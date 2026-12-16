"""Unit tests for filename parsing, codec auto-HLS, subtitle search/conversion, WebP posters, and React /admin."""

import asyncio
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import Settings
from backend.database import InMemoryMediaRepository, VideoModel
from backend.hls_manager import build_hls_ffmpeg_command, is_direct_play_compatible, recommended_hls_quality
from backend.media_enrichment import _score_candidate, enrich_video_record, parse_media_filename, srt_to_webvtt
from backend.torrent_client import normalize_torrent_transfer
from backend.routes.discover import parse_provider_stream


class EnrichmentAndPlayerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cfg = Settings(STORAGE_ROOT=self.tmp.name, DISABLE_AUTH=True)
        self.repo = InMemoryMediaRepository()

    def tearDown(self):
        self.tmp.cleanup()

    def test_filename_parser_movies_and_tv_episodes(self):
        movie = parse_media_filename("Inception.2010.1080p.BluRay.x264.AAC-YIFY.mkv")
        self.assertEqual(movie["media_type"], "movie")
        self.assertEqual(movie["clean_title"], "Inception")
        self.assertEqual(movie["release_year"], 2010)
        self.assertIsNone(movie["season_number"])

        ep1 = parse_media_filename("Breaking.Bad.S01E03.720p.HDTV.x264.mkv")
        self.assertEqual(ep1["media_type"], "series")
        self.assertEqual(ep1["series_name"], "Breaking Bad")
        self.assertEqual(ep1["season_number"], 1)
        self.assertEqual(ep1["episode_number"], 3)

        ep2 = parse_media_filename("The.Office.2x05.1080p.mp4")
        self.assertEqual(ep2["media_type"], "series")
        self.assertEqual(ep2["series_name"], "The Office")
        self.assertEqual(ep2["season_number"], 2)
        self.assertEqual(ep2["episode_number"], 5)

    def test_codec_direct_play_and_auto_hls_recommendation(self):
        h264_mp4 = {"local_path": "clip.mp4", "codec": "h264", "audio_codec": "aac"}
        self.assertTrue(is_direct_play_compatible(h264_mp4))

        ac3_mp4 = {"local_path": "movie.mp4", "codec": "h264", "audio_codec": "ac3", "height": 1080}
        self.assertFalse(is_direct_play_compatible(ac3_mp4))
        self.assertEqual(recommended_hls_quality(ac3_mp4), "source")

        hevc_1080 = {"local_path": "hevc.mkv", "codec": "hevc", "audio_codec": "dts", "height": 1080}
        self.assertFalse(is_direct_play_compatible(hevc_1080))
        self.assertEqual(recommended_hls_quality(hevc_1080), "1080p")

        hevc_720 = {"local_path": "hevc720.mkv", "codec": "hevc", "height": 720}
        self.assertEqual(recommended_hls_quality(hevc_720), "720p")

    def test_srt_to_webvtt_and_subtitle_fetch_endpoint(self):
        raw_srt = "1\r\n00:00:01,200 --> 00:00:04,500\r\nHello world\r\n"
        vtt = srt_to_webvtt(raw_srt)
        self.assertTrue(vtt.startswith("WEBVTT"))
        self.assertIn("00:00:01.200 --> 00:00:04.500", vtt)

        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="sub_vid_1",
                    title="Inception.2010.mp4",
                    source="LOCAL",
                    status="LOCAL_READY",
                    owner_username="admin",
                ).model_dump()
            )
        )

        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            fake_resp = AsyncMock()
            fake_resp.status_code = 200
            fake_resp.content = raw_srt.encode("utf-8")
            fake_resp.text = raw_srt
            fake_resp.raise_for_status = lambda: None

            with patch("backend.routes.media.validate_subtitle_url", return_value="https://subs.example.com/1.srt"):
                with patch("httpx.AsyncClient.get", return_value=fake_resp):
                    res = client.post(
                        "/api/media/sub_vid_1/subtitles/fetch",
                        json={"url": "https://subs.example.com/1.srt", "language": "eng", "label": "English"},
                    )
            self.assertEqual(res.status_code, 200, res.text)
            track_idx = res.json()["track"]["index"]
            sub_file = client.get(f"/api/media/sub_vid_1/subtitles/{track_idx}")
            self.assertEqual(sub_file.status_code, 200)
            self.assertIn("text/vtt", sub_file.headers.get("content-type", ""))
            self.assertIn("00:00:01.200 --> 00:00:04.500", sub_file.text)

    def test_webp_poster_content_negotiation(self):
        poster_dir = self.cfg.metadata_dir / "webp_vid_1"
        poster_dir.mkdir(parents=True, exist_ok=True)
        (poster_dir / "poster.jpg").write_bytes(b"JPG-BYTES")
        (poster_dir / "poster.webp").write_bytes(b"WEBP-BYTES")

        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="webp_vid_1",
                    title="Poster Demo.mp4",
                    source="LOCAL",
                    status="LOCAL_READY",
                    poster_url="/metadata/webp_vid_1/poster.jpg",
                    owner_username="admin",
                ).model_dump()
            )
        )
        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            webp = client.get("/metadata/webp_vid_1/poster.jpg", headers={"Accept": "image/webp,*/*"})
            self.assertEqual(webp.status_code, 200)
            self.assertEqual(webp.headers.get("content-type"), "image/webp")
            self.assertEqual(webp.content, b"WEBP-BYTES")

            jpg = client.get("/metadata/webp_vid_1/poster.jpg", headers={"Accept": "image/jpeg"})
            self.assertEqual(jpg.status_code, 200)
            self.assertEqual(jpg.content, b"JPG-BYTES")

    def test_unified_admin_spa_route(self):
        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            resp = client.get("/admin")
            self.assertEqual(resp.status_code, 200)
            self.assertIn("text/html", resp.headers.get("content-type", ""))
            self.assertEqual(resp.headers.get("cache-control"), "no-cache")
            self.assertTrue('id="root"' in resp.text or 'id="admin-health-status"' in resp.text)

    def test_torrent_seeds_and_leechers_parsing(self):
        pair_stream = parse_provider_stream(
            {
                "infoHash": "a" * 40,
                "name": "Provider\n1080p",
                "title": "Inception.2010.1080p.BluRay.x264.mkv\n👤 142 / 18 💾 2.4 GB ⚙️ YTS",
            }
        )
        self.assertIsNotNone(pair_stream)
        self.assertEqual(pair_stream["seeds"], 142)
        self.assertEqual(pair_stream["leechers"], 18)

        labeled_stream = parse_provider_stream(
            {
                "infoHash": "b" * 40,
                "name": "Provider",
                "title": "Demo.2024.720p.WEB-DL.mkv\nSeeds: 55 Leechers: 12",
            }
        )
        self.assertEqual(labeled_stream["seeds"], 55)
        self.assertEqual(labeled_stream["leechers"], 12)

        json_stream = parse_provider_stream(
            {
                "infoHash": "c" * 40,
                "name": "Provider",
                "title": "Dead.Torrent.2020.mkv",
                "seeds": 0,
                "leechers": 7,
            }
        )
        self.assertEqual(json_stream["seeds"], 0)
        self.assertEqual(json_stream["leechers"], 7)

        torrent_norm = normalize_torrent_transfer(
            {
                "hash": "d" * 40,
                "completed": 500,
                "size": 1000,
                "dlspeed": 1024 * 1024,
                "num_seeds": 84,
                "num_leechs": 14,
                "progress": 0.5,
                "state": "downloading",
            }
        )
        self.assertEqual(torrent_norm["seeds"], 84)
        self.assertEqual(torrent_norm["leechers"], 14)
        self.assertEqual(torrent_norm["peers"], 98)

    def test_hls_command_omits_hvc1_for_h264_and_keeps_default(self):
        default_cmd = build_hls_ffmpeg_command("/tmp/in.mkv", Path("/tmp/hls"), ffmpeg_bin="ffmpeg")
        self.assertIn("-tag:v", default_cmd)
        self.assertIn("hvc1", default_cmd)

        hevc_cmd = build_hls_ffmpeg_command(
            "/tmp/in.mkv", Path("/tmp/hls"), ffmpeg_bin="ffmpeg", video_codec="hevc", optional_audio=True
        )
        self.assertIn("hvc1", hevc_cmd)
        self.assertIn("0:a:0?", hevc_cmd)

        h264_cmd = build_hls_ffmpeg_command(
            "/tmp/in.mkv", Path("/tmp/hls"), ffmpeg_bin="ffmpeg", video_codec="h264", optional_audio=True
        )
        self.assertIn("-c:v", h264_cmd)
        self.assertIn("copy", h264_cmd)
        self.assertNotIn("hvc1", h264_cmd)

    def test_enrichment_scoring_frame_upgrade_and_storage_count(self):
        obs = parse_media_filename("Obsession (1080p · BluRay · AAC).mkv")
        self.assertEqual(obs["clean_title"], "Obsession")
        spidey = parse_media_filename("Spider-Man: Brand New Day (4K · DV · HDR10+)")
        self.assertEqual(spidey["clean_title"], "Spider-Man: Brand New Day")

        bg_right = _score_candidate("The Bodyguard", 1992, "The Bodyguard", 1992, True, "6.3")
        bg_wrong = _score_candidate("The Bodyguard", 1992, "Guarding Stars", 2020, True, "6.5")
        self.assertGreater(bg_right, bg_wrong)
        self.assertLess(bg_wrong, 55.0)

        vid_file = self.cfg.videos_dir / "enrich_vid_1.mp4"
        self.cfg.videos_dir.mkdir(parents=True, exist_ok=True)
        vid_file.write_bytes(b"FAKE-MP4-BYTES" * 10)
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="enrich_vid_1",
                    title="Obsession (1080p · BluRay · AAC).mkv",
                    source="UPLOAD",
                    status="LOCAL_READY",
                    local_path=str(vid_file),
                    poster_url="/metadata/enrich_vid_1/poster.jpg",
                    owner_username="admin",
                ).model_dump()
            )
        )
        updated = asyncio.run(
            enrich_video_record(
                self.repo,
                asyncio.run(self.repo.get_by_id("enrich_vid_1")),
                self.cfg,
                explicit_candidate={
                    "clean_title": "Obsession",
                    "poster_url": "https://images.metahub.space/poster/small/tt0105046/img",
                    "imdb_id": "tt0105046",
                    "release_year": 1992,
                    "media_type": "movie",
                },
            )
        )
        self.assertEqual(updated["poster_url"], "https://images.metahub.space/poster/small/tt0105046/img")

        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            brk = client.get("/api/health/storage-breakdown").json()
            self.assertGreaterEqual(brk["video_count"], 1)

    def test_streaming_provider_detection_and_mocked_lookup(self):
        from backend.media_enrichment import (
            _PROVIDER_CACHE,
            detect_provider_from_filename,
            lookup_streaming_provider,
            normalize_streaming_provider,
        )

        self.assertEqual(normalize_streaming_provider("Netflix Standard with Ads"), "Netflix")
        self.assertEqual(normalize_streaming_provider("amzn"), "Prime Video")
        self.assertEqual(normalize_streaming_provider("atvp"), "Apple TV+")
        self.assertEqual(normalize_streaming_provider("dsnp"), "Disney+")
        self.assertEqual(detect_provider_from_filename("Blade.Runner.2099.S01E01.1080p.AMZN.WEB-DL.mkv"), "Prime Video")
        self.assertEqual(detect_provider_from_filename("Stranger.Things.S04E01.NF.1080p.WEB-DL.mkv"), "Netflix")
        self.assertIsNone(detect_provider_from_filename("The.Odyssey.2026.1080p.BluRay.mkv"))

        _PROVIDER_CACHE.clear()

        class _FakeResp:
            def __init__(self, status_code, payload):
                self.status_code = status_code
                self._payload = payload

            def json(self):
                return self._payload

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, **kwargs):
                if "api.tvmaze.com" in url and "tt18224594" in url:
                    return _FakeResp(200, {"webChannel": {"name": "Prime Video"}, "network": None})
                return _FakeResp(404, {})

            async def post(self, url, json=None, **kwargs):
                if "apis.justwatch.com/graphql" in url:
                    return _FakeResp(
                        200,
                        {
                            "data": {
                                "popularTitles": {
                                    "edges": [
                                        {
                                            "node": {
                                                "content": {
                                                    "title": "The Mosquito Bowl",
                                                    "externalIds": {"imdbId": "tt36413910"},
                                                },
                                                "offers": [
                                                    {"package": {"clearName": "Netflix", "shortName": "nfx"}}
                                                ],
                                            }
                                        }
                                    ]
                                }
                            }
                        },
                    )
                return _FakeResp(404, {})

        with patch("backend.media_enrichment.httpx.AsyncClient", _FakeClient):
            series_net = asyncio.run(
                lookup_streaming_provider("Blade Runner 2099", media_type="series", imdb_id="tt18224594")
            )
            movie_net = asyncio.run(
                lookup_streaming_provider("The Mosquito Bowl", media_type="movie", imdb_id="tt36413910")
            )

        self.assertEqual(series_net, "Prime Video")
        self.assertEqual(movie_net, "Netflix")

    def test_local_hls_quality_selection_and_signed_playlist_rewriting(self):
        from types import SimpleNamespace
        from urllib.parse import parse_qs, urlparse
        from backend.auth import hash_password, rate_limiter

        rate_limiter.reset("testclient")
        mkv_file = self.cfg.videos_dir / "hls_mkv_1.mkv"
        self.cfg.videos_dir.mkdir(parents=True, exist_ok=True)
        mkv_file.write_bytes(b"FAKE-MKV-DATA" * 8)
        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("StrongPassword123!"),
                    "role": "admin",
                    "created_at": "2026-12-15T10:00:00Z",
                }
            )
        )
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="hls_mkv_1",
                    title="Sample.2026.1080p.HEVC.mkv",
                    source="UPLOAD",
                    status="LOCAL_READY",
                    local_path=str(mkv_file),
                    codec="hevc",
                    height=1080,
                    duration_seconds=120.0,
                    owner_username="admin",
                ).model_dump()
            )
        )

        auth_cfg = Settings(
            STORAGE_ROOT=self.tmp.name,
            DISABLE_AUTH=False,
            ADMIN_USERNAME="admin",
            ADMIN_PASSWORD="StrongPassword123!",
            SECRET_KEY="test-hls-secret-key-at-least-32-bytes-long",
            RESERVED_DISK_RATIO=0.0,
        )
        app = create_app(settings=auth_cfg, db=self.repo, testing=True)
        captured_calls = []

        with TestClient(app) as client:
            tok_resp = client.post(
                "/api/auth/token",
                json={"username": "admin", "password": "StrongPassword123!"},
            )
            self.assertEqual(tok_resp.status_code, 200)
            headers = {"Authorization": f"Bearer {tok_resp.json()['access_token']}"}

            sess_dir = Path(self.tmp.name) / "hls_ram" / "sesshls001"
            sess_dir.mkdir(parents=True, exist_ok=True)
            (sess_dir / "init.mp4").write_bytes(b"INITMP4")
            (sess_dir / "seg_0000.m4s").write_bytes(b"SEG0000")
            (sess_dir / "playlist.m3u8").write_text(
                '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:5.0,\nseg_0000.m4s\n',
                encoding="utf-8",
            )

            async def fake_start_session(**kwargs):
                captured_calls.append(kwargs)
                return SimpleNamespace(
                    session_id="sesshls001",
                    media_key="hls_mkv_1",
                    session_dir=sess_dir,
                    stream_offset_sec=kwargs.get("start_sec", 0.0),
                    duration_seconds=120.0,
                    quality=kwargs.get("quality", "source"),
                    audio_track=kwargs.get("audio_track"),
                    owner_username=kwargs.get("owner_username"),
                )

            app.state.hls_manager.start_session = fake_start_session
            app.state.hls_manager.sessions["sesshls001"] = SimpleNamespace(
                session_id="sesshls001",
                session_dir=sess_dir,
                owner_username="admin",
                last_activity=0.0,
            )

            res_720 = client.post(
                "/api/media/hls_mkv_1/hls/start",
                headers=headers,
                json={"quality": "720p", "start_seconds": 15.0},
            )
            self.assertEqual(res_720.status_code, 200)
            body_720 = res_720.json()
            self.assertEqual(body_720["quality"], "720p")
            self.assertEqual(captured_calls[-1]["quality"], "720p")
            self.assertEqual(captured_calls[-1]["owner_username"], "admin")
            self.assertIn("sig=", body_720["playlist_url"])

            res_auto = client.post(
                "/api/media/hls_mkv_1/hls/start",
                headers=headers,
                json={"quality": "auto", "start_seconds": 0.0},
            )
            self.assertEqual(res_auto.status_code, 200)
            self.assertEqual(res_auto.json()["quality"], "1080p")

            # Fetch signed playlist & init segment with zero Authorization header
            anon_client = TestClient(app)
            m3u8_resp = anon_client.get(body_720["playlist_url"])
            self.assertEqual(m3u8_resp.status_code, 200)
            parsed = urlparse(body_720["playlist_url"])
            qs = parse_qs(parsed.query)
            expected_sig = qs["sig"][0]
            self.assertIn('URI="init.mp4?', m3u8_resp.text)
            self.assertIn(f"seg_0000.m4s?u=admin&exp={qs['exp'][0]}&sig={expected_sig}", m3u8_resp.text)

            init_line = [ln for ln in m3u8_resp.text.splitlines() if "init.mp4?" in ln][0]
            init_part = init_line.split('URI="', 1)[1].split('"', 1)[0]
            self.assertEqual(anon_client.get(f"/api/hls/sesshls001/{init_part}").status_code, 200)

            bad_resp = anon_client.get(
                f"/api/hls/sesshls001/playlist.m3u8?u=admin&exp={qs['exp'][0]}&sig=tampered"
            )
            self.assertEqual(bad_resp.status_code, 401)

    def test_reconcile_and_admin_reset_catalog_prunes_ghosts_and_rescans_disk(self):
        from backend.auth import hash_password, rate_limiter

        rate_limiter.reset("testclient")
        auth_cfg = Settings(
            _env_file=None,
            STORAGE_DIR=self.tmp.name,
            DISABLE_AUTH=False,
            ADMIN_USERNAME="admin",
            ADMIN_PASSWORD="StrongPassword123!",
            SECRET_KEY="test-reset-catalog-secret-at-least-32-bytes",
            RESERVED_DISK_RATIO=0.0,
        )
        auth_cfg.videos_dir.mkdir(parents=True, exist_ok=True)
        real_file = auth_cfg.videos_dir / "Real.Movie.2026.1080p.mp4"
        real_file.write_bytes(b"REALVIDEO" * 32)

        asyncio.run(
            self.repo.save_user(
                {
                    "username": "admin",
                    "password_hash": hash_password("StrongPassword123!"),
                    "role": "admin",
                    "created_at": "2026-12-16T10:00:00Z",
                }
            )
        )
        # Seed a ghost local record (file deleted from disk) + a real-file record + a stale CW profile
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="ghost_local_1",
                    title="Missing.Old.Film.mp4",
                    source="UPLOAD",
                    status="LOCAL_READY",
                    local_path=str(auth_cfg.videos_dir / "deleted_file.mp4"),
                    owner_username="admin",
                ).model_dump()
            )
        )
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="real_local_1",
                    title="Real.Movie.2026.1080p.mp4",
                    source="LOCAL",
                    status="LOCAL_READY",
                    local_path=str(real_file),
                    file_size_bytes=real_file.stat().st_size,
                    owner_username="admin",
                ).model_dump()
            )
        )
        asyncio.run(
            self.repo.save_setting(
                "client_sessions_index",
                {"client_ids": ["admin:browser1"]},
            )
        )
        asyncio.run(
            self.repo.save_setting(
                "client_profile:admin:browser1",
                {
                    "client_id": "admin:browser1",
                    "continue_watching": [
                        {"item_id": "ghost_local_1", "title": "Missing.Old.Film.mp4", "position_seconds": 120}
                    ],
                },
            )
        )

        app = create_app(settings=auth_cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            tok_resp = client.post(
                "/api/auth/token",
                json={"username": "admin", "password": "StrongPassword123!"},
            )
            self.assertEqual(tok_resp.status_code, 200)
            headers = {"Authorization": f"Bearer {tok_resp.json()['access_token']}"}

            # 1. Storage breakdown only counts the 1 real video file on disk, ignoring ghost_local_1
            brk = client.get("/api/health/storage-breakdown", headers=headers).json()
            self.assertEqual(brk["video_count"], 1)

            # 2. scan-local prunes ghost_local_1 automatically and leaves real_local_1 intact
            scan = client.post("/api/media/scan-local", headers=headers)
            self.assertEqual(scan.status_code, 200, scan.text)
            self.assertEqual(scan.json()["pruned"], 1)
            self.assertIsNone(asyncio.run(self.repo.get_by_id("ghost_local_1")))
            self.assertIsNotNone(asyncio.run(self.repo.get_by_id("real_local_1")))

            # 3. Reset & Rebuild DB wipes catalog & Continue Watching, preserves users, and rescans disk
            asyncio.run(
                self.repo.create_video(
                    VideoModel(
                        video_id="stale_cloud_61",
                        title="Stale Cloud Ghost",
                        source="GDRIVE",
                        drive_file_id="stale_drv_id",
                        status="REMOTE_ONLY",
                        owner_username="admin",
                    ).model_dump()
                )
            )
            reset = client.post(
                "/api/media/admin/reset-catalog",
                headers=headers,
                json={"rescan_local": True, "clear_transfers": True, "clear_continue_watching": True},
            )
            self.assertEqual(reset.status_code, 200, reset.text)
            body = reset.json()
            self.assertTrue(body["reset"])
            self.assertEqual(body["deleted_videos"], 2)
            self.assertEqual(body["rescanned_added"], 1)
            self.assertEqual(body["current_video_count"], 1)
            self.assertIsNotNone(asyncio.run(self.repo.get_user_by_username("admin")))

            cw_res = client.get("/api/client/continue-watching?client_id=browser1", headers=headers).json()
            self.assertEqual(cw_res["items"], [])
            health_res = client.get("/api/health", headers=headers).json()
            self.assertEqual(health_res["media_count"], 1)


if __name__ == "__main__":
    unittest.main()
