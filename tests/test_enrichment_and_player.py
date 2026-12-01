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
from backend.hls_manager import is_direct_play_compatible, recommended_hls_quality
from backend.media_enrichment import parse_media_filename, srt_to_webvtt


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


if __name__ == "__main__":
    unittest.main()
