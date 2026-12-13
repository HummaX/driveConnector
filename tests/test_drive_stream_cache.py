"""Unit & HTTP tests for DriveStreamAccelerator, download-first, prewarm, and live status."""

import asyncio
import inspect
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
import unittest

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import Settings
from backend.database import InMemoryMediaRepository, VideoModel
from backend.drive_stream_cache import DriveStreamAccelerator, drive_stream_accelerator
from backend.providers.gdrive import GoogleDriveProvider


class _FakeDriveProvider:
    def __init__(self, payload: bytes, chunk_size: int = 16) -> None:
        self.payload = payload
        self.chunk_size = chunk_size
        self.metadata_calls = 0
        self.download_calls = 0
        self.range_calls = []

    async def get_metadata(self, file_id: str):
        self.metadata_calls += 1
        return SimpleNamespace(
            id=file_id,
            name="DriveSample.mp4",
            size=len(self.payload),
            mime_type="video/mp4",
        )

    async def read_range(self, file_id: str, start: int, end: int):
        self.range_calls.append((file_id, start, end))
        await asyncio.sleep(0.01)
        cur = start
        while cur <= end:
            nxt = min(end + 1, cur + self.chunk_size)
            yield self.payload[cur:nxt]
            cur = nxt

    async def download_file(self, file_id: str, dest_path: Path, progress_cb=None) -> int:
        self.download_calls += 1
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        dest_path.write_bytes(self.payload)
        if progress_cb:
            progress_cb(len(self.payload), len(self.payload))
        return len(self.payload)


class DriveStreamCacheTests(unittest.TestCase):
    def tearDown(self):
        drive_stream_accelerator.clear()

    def test_metadata_cache_deduplicates_remote_calls(self):
        acc = DriveStreamAccelerator(block_size=64, max_cache_bytes=256, meta_ttl_seconds=60.0)
        prov = _FakeDriveProvider(b"A" * 200)

        async def _run():
            m1 = await acc.get_metadata_cached(prov, "file-1")
            m2 = await acc.get_metadata_cached(prov, "file-1")
            return m1, m2

        m1, m2 = asyncio.run(_run())
        self.assertEqual(m1.size, 200)
        self.assertEqual(m2.size, 200)
        self.assertEqual(prov.metadata_calls, 1)

    def test_parallel_stream_and_ram_cache_hit(self):
        payload = bytes(((i * 11 + 3) % 251 for i in range(300)))
        acc = DriveStreamAccelerator(
            block_size=64, max_cache_bytes=1024, readahead_workers=4, yield_size=19
        )
        prov = _FakeDriveProvider(payload, chunk_size=13)

        async def _collect(s: int, e: int) -> bytes:
            out = bytearray()
            async for ch in acc.stream_range_fast(
                prov, "file-fast", s, e, len(payload), video_id="vid-fast"
            ):
                out.extend(ch)
            return bytes(out)

        # Read spanning 4 aligned blocks (unaligned start/end)
        part = asyncio.run(_collect(25, 220))
        self.assertEqual(part, payload[25:221])
        first_call_count = len(prov.range_calls)
        self.assertGreaterEqual(first_call_count, 4)

        # Re-reading same slice hits RAM cache with zero additional Drive calls
        self.assertTrue(acc.is_range_cached(prov, "file-fast", 25))
        part_cached = asyncio.run(_collect(25, 220))
        self.assertEqual(part_cached, payload[25:221])
        self.assertEqual(len(prov.range_calls), first_call_count)

    def test_prewarm_warms_head_and_tail_moov_block(self):
        payload = bytes(((i * 5 + 7) % 255 for i in range(260)))
        acc = DriveStreamAccelerator(block_size=64, max_cache_bytes=1024, readahead_workers=4)
        prov = _FakeDriveProvider(payload)

        warmed = asyncio.run(acc.prewarm_cloud_file(prov, "file-moov", video_id="vid-moov"))
        # Block 0 (64 bytes) + last block idx 4 (4 bytes: 256..259)
        self.assertEqual(warmed, 68)
        self.assertTrue(acc.is_range_cached(prov, "file-moov", 0))
        self.assertTrue(acc.is_range_cached(prov, "file-moov", 256))
        status = acc.get_stream_status("vid-moov")
        self.assertEqual(status["total_bytes"], 260)
        self.assertEqual(status["cached_bytes"], 68)

    def test_lru_eviction_respects_max_cache_bytes(self):
        payload = b"X" * 320
        acc = DriveStreamAccelerator(block_size=64, max_cache_bytes=128, readahead_workers=2)
        prov = _FakeDriveProvider(payload)

        async def _run():
            # Stream entire 5-block file (320 bytes > 128 byte cap)
            async for _ in acc.stream_range_fast(prov, "file-lru", 0, 319, 320):
                pass
            await asyncio.sleep(0.05)

        asyncio.run(_run())
        self.assertLessEqual(acc._cache_bytes, 128)
        self.assertFalse(acc.is_range_cached(prov, "file-lru", 0))
        self.assertTrue(acc.is_range_cached(prov, "file-lru", 256))

    def test_fastapi_stream_prewarm_and_status_routes(self):
        payload = b"CLOUDCINEMA_DRIVE_STREAM_PAYLOAD_" * 500
        prov = _FakeDriveProvider(payload, chunk_size=1024)
        drive_stream_accelerator.clear()

        with tempfile.TemporaryDirectory() as tmp:
            cfg = Settings(
                STORAGE_DIR=tmp,
                DISABLE_AUTH=True,
                ADMIN_USERNAME="admin",
                RESERVED_DISK_RATIO=0.0,
            )
            repo = InMemoryMediaRepository()
            doc = VideoModel(
                video_id="cloud-vid-1",
                title="Drive Fast Movie.mp4",
                source="GDRIVE",
                url="gdrive://drive-1",
                drive_file_id="drive-1",
                file_size_bytes=len(payload),
                status="REMOTE_ONLY",
                owner_username="admin",
            ).model_dump()
            asyncio.run(repo.create_video(doc))

            app = create_app(settings=cfg, db=repo, storage_provider=prov, testing=True)
            with TestClient(app) as client:
                pw = client.post("/api/media/cloud-vid-1/prewarm")
                self.assertEqual(pw.status_code, 200)
                self.assertTrue(pw.json()["warmed"])
                self.assertEqual(pw.json()["mode"], "cloud")
                self.assertGreater(pw.json()["bytes_warmed"], 0)

                r1 = client.get("/api/media/cloud-vid-1/stream", headers={"Range": "bytes=0-1023"})
                self.assertEqual(r1.status_code, 206)
                self.assertEqual(r1.content, payload[:1024])
                self.assertEqual(r1.headers.get("x-cloud-stream"), "gdrive")
                self.assertEqual(r1.headers.get("x-stream-cache"), "hit")

                st = client.get("/api/media/cloud-vid-1/stream-status")
                self.assertEqual(st.status_code, 200)
                body = st.json()
                self.assertEqual(body["video_id"], "cloud-vid-1")
                self.assertEqual(body["mode"], "cloud")
                self.assertEqual(body["total_bytes"], len(payload))
                self.assertGreater(body["cached_bytes"], 0)

    def test_gdrive_download_safe_multisocket_defaults(self):
        sig = inspect.signature(GoogleDriveProvider.download_file)
        self.assertEqual(sig.parameters["max_concurrency"].default, 6)
        self.assertEqual(sig.parameters["part_size"].default, 32 * 1024 * 1024)

        prov = GoogleDriveProvider(oauth_token='{"token":"tok","refresh_token":"rt"}')

        async def _inspect():
            try:
                std_c = await prov._get_client()
                bulk_c = await prov._get_bulk_client()
                return (
                    getattr(std_c, "trust_env", getattr(std_c, "_trust_env", None)),
                    getattr(bulk_c, "trust_env", getattr(bulk_c, "_trust_env", None)),
                    bool(getattr(getattr(bulk_c, "_transport", None), "_pool", None) and getattr(bulk_c._transport._pool, "_http2", False)),
                )
            finally:
                await prov.close()

        std_trust, bulk_trust, bulk_http2 = asyncio.run(_inspect())
        self.assertFalse(std_trust)
        self.assertFalse(bulk_trust)
        self.assertFalse(bulk_http2)

    def test_docker_compose_routes_outbound_through_gluetun_and_exempts_google(self):
        compose_path = Path(__file__).resolve().parents[1] / "docker-compose.yml"
        compose_text = compose_path.read_text(encoding="utf-8")
        self.assertIn("HTTPPROXY=on", compose_text)
        self.assertIn("HTTPPROXY_LISTENING_ADDRESS=:8888", compose_text)
        self.assertIn("11470,8000,8080,8888", compose_text)
        self.assertIn("HTTP_PROXY=${VPN_HTTP_PROXY:-}", compose_text)
        self.assertIn("googleapis.com", compose_text)
        self.assertNotIn(":8888:8888", compose_text)

    def test_download_first_then_stream_and_already_ready_fastpath(self):
        payload = b"FULL_SERVER_DOWNLOAD_STREAM_" * 400
        prov = _FakeDriveProvider(payload, chunk_size=1024)
        drive_stream_accelerator.clear()

        with tempfile.TemporaryDirectory() as tmp:
            cfg = Settings(
                STORAGE_DIR=tmp,
                DISABLE_AUTH=True,
                ADMIN_USERNAME="admin",
                RESERVED_DISK_RATIO=0.0,
            )
            repo = InMemoryMediaRepository()
            doc = VideoModel(
                video_id="cloud-dl-first",
                title="Download First Film.mp4",
                source="GDRIVE",
                url="gdrive://drive-dl-1",
                drive_file_id="drive-dl-1",
                file_size_bytes=len(payload),
                status="REMOTE_ONLY",
                owner_username="admin",
            ).model_dump()
            asyncio.run(repo.create_video(doc))

            app = create_app(settings=cfg, db=repo, storage_provider=prov, testing=True)
            with TestClient(app) as client:
                dl_res = client.post("/api/media/cloud-dl-first/download")
                self.assertEqual(dl_res.status_code, 200)
                self.assertEqual(dl_res.json()["status"], "queued")

                # Wait for local background runner to save full file and flip LOCAL_READY
                deadline = time.monotonic() + 5.0
                latest_item = None
                while time.monotonic() < deadline:
                    item_res = client.get("/api/media/cloud-dl-first")
                    if item_res.status_code == 200:
                        latest_item = item_res.json()
                        if latest_item.get("status") == "LOCAL_READY":
                            break
                    time.sleep(0.05)

                self.assertIsNotNone(latest_item)
                self.assertEqual(latest_item["status"], "LOCAL_READY")
                self.assertEqual(prov.download_calls, 1)

                # Calling /download again returns already_ready immediately without re-downloading
                again = client.post("/api/media/cloud-dl-first/download")
                self.assertEqual(again.status_code, 200)
                self.assertEqual(again.json()["status"], "already_ready")
                self.assertEqual(prov.download_calls, 1)

                # Subsequent /stream serves local SSD file cleanly (no cloud read_range calls needed)
                before_ranges = len(prov.range_calls)
                st_res = client.get("/api/media/cloud-dl-first/stream", headers={"Range": "bytes=0-127"})
                self.assertEqual(st_res.status_code, 206)
                self.assertEqual(st_res.content, payload[:128])
                self.assertEqual(len(prov.range_calls), before_ranges)


if __name__ == "__main__":
    unittest.main()
