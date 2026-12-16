"""Tests for Argon2id, refresh token rotation, signed media URLs, ABR HLS, tenant isolation, and observability."""

import asyncio
import json
import logging
from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.auth import (
    create_signed_media_params,
    hash_password,
    password_needs_rehash,
    rate_limiter,
    verify_password,
    verify_signed_media_params,
)
from backend.config import Settings
from backend.database import InMemoryMediaRepository, VideoModel
from backend.hls_manager import (
    build_hls_ffmpeg_command,
    detect_hw_video_encoder,
    is_direct_play_compatible,
)
from backend.observability import JsonLogFormatter
from backend.providers.base import ConnectionStatus, PageResult, RemoteFileMetadata, StorageProvider


class SecurityAndObservabilityTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cfg = Settings(
            STORAGE_ROOT=self.tmp.name,
            JWT_SECRET="unit-test-secret-key-at-least-32-chars",
            DISABLE_AUTH=False,
        )
        self.repo = InMemoryMediaRepository()
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")

        asyncio.run(
            self.repo.save_user({
                "username": "alice",
                "display_name": "Alice",
                "password_hash": hash_password("alice_secret_pw"),
                "role": "user",
            })
        )
        asyncio.run(
            self.repo.save_user({
                "username": "bob",
                "display_name": "Bob",
                "password_hash": hash_password("bob_secret_pw"),
                "role": "user",
            })
        )

    def tearDown(self):
        self.tmp.cleanup()

    def test_argon2id_hashing_and_legacy_bcrypt_upgrade_on_login(self):
        import bcrypt

        hashed = hash_password("supersecret123")
        self.assertTrue(hashed.startswith("$argon2id$"), f"Expected Argon2id hash, got {hashed[:15]}")
        self.assertTrue(verify_password("supersecret123", hashed))
        self.assertFalse(verify_password("wrong", hashed))
        self.assertFalse(password_needs_rehash(hashed))

        legacy_bcrypt = bcrypt.hashpw(b"legacy_pw_123", bcrypt.gensalt(rounds=4)).decode("utf-8")
        self.assertTrue(verify_password("legacy_pw_123", legacy_bcrypt))
        self.assertTrue(password_needs_rehash(legacy_bcrypt))

        asyncio.run(
            self.repo.save_user({
                "username": "legacy",
                "password_hash": legacy_bcrypt,
                "role": "user",
            })
        )
        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            resp = client.post(
                "/api/auth/token",
                json={"username": "legacy", "password": "legacy_pw_123"},
            )
            self.assertEqual(resp.status_code, 200)
            upgraded_user = asyncio.run(self.repo.get_user_by_username("legacy"))
            self.assertTrue(upgraded_user["password_hash"].startswith("$argon2id$"))

    def test_rotating_refresh_token_and_replay_protection(self):
        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            login_resp = client.post(
                "/api/auth/token",
                json={"username": "alice", "password": "alice_secret_pw"},
            )
            self.assertEqual(login_resp.status_code, 200)
            old_refresh = client.cookies.get("refresh_token")
            self.assertTrue(old_refresh)

            # First rotation succeeds and sets a new refresh cookie
            refresh_resp = client.post("/api/auth/refresh")
            self.assertEqual(refresh_resp.status_code, 200)
            self.assertIn("access_token", refresh_resp.json())
            new_refresh = client.cookies.get("refresh_token")
            self.assertTrue(new_refresh)
            self.assertNotEqual(new_refresh, old_refresh)

            # Replaying the old refresh token fails with 401
            with TestClient(app) as replay_client:
                replay_resp = replay_client.post(
                    "/api/auth/refresh",
                    cookies={"refresh_token": old_refresh},
                )
                self.assertEqual(replay_resp.status_code, 401)

    def test_signed_media_urls_and_strict_metadata_tenant_scoping(self):
        vid_file = self.cfg.videos_dir / "alice-vid-1.mp4"
        vid_file.write_bytes(b"0123456789ABCDEF" * 64)
        poster_dir = self.cfg.metadata_dir / "alice-vid-1"
        poster_dir.mkdir(parents=True, exist_ok=True)
        (poster_dir / "poster.jpg").write_bytes(b"\xff\xd8\xff\xe0FAKEJPEGDATA")

        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="alice-vid-1",
                    title="Alice Private Clip",
                    source="LOCAL",
                    local_path=str(vid_file),
                    poster_url="/metadata/alice-vid-1/poster.jpg",
                    file_size_bytes=vid_file.stat().st_size,
                    status="LOCAL_READY",
                    owner_username="alice",
                ).model_dump()
            )
        )

        # Direct HMAC helper validation
        sig_params = create_signed_media_params("alice-vid-1", "alice", ttl_seconds=120)
        self.assertTrue(
            verify_signed_media_params("alice-vid-1", "alice", sig_params["exp"], sig_params["sig"])
        )
        self.assertFalse(
            verify_signed_media_params("other-vid-9", "alice", sig_params["exp"], sig_params["sig"])
        )
        self.assertFalse(
            verify_signed_media_params("alice-vid-1", "alice", "1000000000", sig_params["sig"])
        )

        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            alice_tok = client.post(
                "/api/auth/token",
                json={"username": "alice", "password": "alice_secret_pw"},
            ).json()["access_token"]
            bob_tok = client.post(
                "/api/auth/token",
                json={"username": "bob", "password": "bob_secret_pw"},
            ).json()["access_token"]

            # Bob cannot fetch Alice's poster or issue signed URLs for Alice's video
            bob_meta = client.get(
                "/metadata/alice-vid-1/poster.jpg",
                headers={"Authorization": f"Bearer {bob_tok}"},
            )
            self.assertEqual(bob_meta.status_code, 404)

            bob_sign = client.post(
                "/api/media/alice-vid-1/signed-urls",
                headers={"Authorization": f"Bearer {bob_tok}"},
            )
            self.assertEqual(bob_sign.status_code, 404)

            # Alice issues short-lived signed URLs, then streams WITHOUT any Authorization header or cookies
            alice_sign = client.post(
                "/api/media/alice-vid-1/signed-urls",
                headers={"Authorization": f"Bearer {alice_tok}"},
            )
            self.assertEqual(alice_sign.status_code, 200)
            signed_stream = alice_sign.json()["stream_url"]
            signed_poster = alice_sign.json()["poster_url"]
            self.assertNotIn(alice_tok, signed_stream)

            with TestClient(app) as anon_client:
                s_resp = anon_client.get(signed_stream, headers={"Range": "bytes=0-15"})
                self.assertEqual(s_resp.status_code, 206)
                self.assertEqual(s_resp.content, b"0123456789ABCDEF")

                p_resp = anon_client.get(signed_poster)
                self.assertEqual(p_resp.status_code, 200)

                # Tampering query signature fails with 401
                tampered = anon_client.get(signed_stream + "tamper")
                self.assertEqual(tampered.status_code, 401)

    def test_abr_hls_command_and_direct_play_compatibility(self):
        self.assertTrue(is_direct_play_compatible({"local_path": "movie.mp4", "codec": "h264"}))
        self.assertFalse(is_direct_play_compatible({"local_path": "movie.mkv", "codec": "h264"}))
        self.assertFalse(is_direct_play_compatible({"local_path": "movie.mp4", "codec": "hevc"}))

        encoder = detect_hw_video_encoder("nonexistent-ffmpeg")
        self.assertEqual(encoder, "libx264")

        copy_cmd = build_hls_ffmpeg_command("/tmp/in.mp4", Path("/tmp/hls"), quality="source")
        self.assertIn("-c:v", copy_cmd)
        self.assertIn("copy", copy_cmd)

        abr_cmd = build_hls_ffmpeg_command(
            "/tmp/in.mkv", Path("/tmp/hls"), quality="720p", hw_encoder="libx264"
        )
        self.assertIn("scale=-2:720", abr_cmd)
        self.assertIn("libx264", abr_cmd)
        self.assertIn("2500k", abr_cmd)

    def test_probes_prometheus_metrics_and_json_logging(self):
        fmt = JsonLogFormatter()
        record = logging.LogRecord(
            name="driveconnector.test",
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg="hello",
            args=(),
            exc_info=None,
        )
        record.request_id = "req-123"
        parsed = json.loads(fmt.format(record))
        self.assertEqual(parsed["message"], "hello")
        self.assertEqual(parsed["request_id"], "req-123")

        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            live = client.get("/api/health/live")
            self.assertEqual(live.status_code, 200)
            self.assertEqual(live.json()["status"], "alive")

            ready = client.get("/api/health/ready")
            self.assertEqual(ready.status_code, 200)
            self.assertEqual(ready.json()["status"], "ready")
            self.assertTrue(ready.json()["checks"]["database"])

            metrics = client.get("/api/metrics")
            self.assertEqual(metrics.status_code, 200)
            self.assertIn("http_requests_total", metrics.text)
            self.assertIn("drive_rate_limit_events_total", metrics.text)

    def test_default_disable_auth_is_true(self):
        default_cfg = Settings(STORAGE_ROOT=self.tmp.name)
        self.assertTrue(default_cfg.DISABLE_AUTH)
        app = create_app(settings=default_cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            res = client.get("/api/auth/status")
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json(), {"auth_required": False})

    def test_stream_download_to_device_local_and_cloud(self):
        local_file = Path(self.cfg.videos_dir) / "local_dl.mp4"
        local_file.parent.mkdir(parents=True, exist_ok=True)
        local_bytes = b"LOCAL-DEVICE-MP4-BYTES-0123456789"
        local_file.write_bytes(local_bytes)

        cloud_bytes = b"CLOUD-DRIVE-DEVICE-BYTES-9876543210"

        class _StubCloudProvider(StorageProvider):
            async def list_items(self, folder_id=None, page_token=None) -> PageResult:
                return PageResult(items=[])

            async def get_metadata(self, file_id: str) -> RemoteFileMetadata:
                return RemoteFileMetadata(
                    id=file_id,
                    name="Vacation Reel.mkv",
                    size=len(cloud_bytes),
                    mime_type="video/x-matroska",
                )

            async def read_range(self, file_id: str, start: int, end: int):
                yield cloud_bytes[start : end + 1]

            async def download_file(self, file_id: str, dest_path: Path, progress_cb=None) -> int:
                dest_path.write_bytes(cloud_bytes)
                return len(cloud_bytes)

            async def test_connection(self) -> ConnectionStatus:
                return ConnectionStatus(connected=True, message="ok")

        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="local_dl",
                    title="Family Clip.mp4",
                    source="UPLOAD",
                    status="LOCAL_READY",
                    owner_username="alice",
                    local_path=str(local_file),
                    file_size_bytes=len(local_bytes),
                ).model_dump()
            )
        )
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="cloud_dl",
                    title="Vacation Reel",
                    source="DRIVE",
                    status="REMOTE_ONLY",
                    owner_username="alice",
                    drive_file_id="drv_cloud_dl_1",
                    file_size_bytes=len(cloud_bytes),
                ).model_dump()
            )
        )

        app = create_app(
            settings=self.cfg,
            db=self.repo,
            storage_provider=_StubCloudProvider(),
            testing=True,
        )
        with TestClient(app) as client:
            tok = client.post(
                "/api/auth/token",
                json={"username": "alice", "password": "alice_secret_pw"},
            ).json()["access_token"]
            headers = {"Authorization": f"Bearer {tok}"}

            # Local device download via signed-urls -> download_url
            signed = client.post("/api/media/local_dl/signed-urls", headers=headers)
            self.assertEqual(signed.status_code, 200, signed.text)
            dl_url = signed.json().get("download_url")
            self.assertIsNotNone(dl_url)
            self.assertIn("download=1", dl_url)

            # Signed download URL works without Authorization header
            anon = TestClient(app)
            dl_local = anon.get(dl_url)
            self.assertEqual(dl_local.status_code, 200)
            self.assertIn("attachment; filename=", dl_local.headers.get("content-disposition", ""))
            self.assertIn("Family Clip.mp4", dl_local.headers.get("content-disposition", ""))
            self.assertEqual(dl_local.headers.get("cache-control"), "no-store")
            self.assertEqual(dl_local.content, local_bytes)

            # Cloud REMOTE_ONLY device download via signed download_url
            signed_cloud = client.post("/api/media/cloud_dl/signed-urls", headers=headers)
            self.assertEqual(signed_cloud.status_code, 200, signed_cloud.text)
            cloud_dl_url = signed_cloud.json()["download_url"]
            dl_cloud = anon.get(cloud_dl_url)
            self.assertEqual(dl_cloud.status_code, 200, dl_cloud.text)
            self.assertIn("attachment; filename=", dl_cloud.headers.get("content-disposition", ""))
            self.assertIn(".mkv", dl_cloud.headers.get("content-disposition", ""))
            self.assertEqual(dl_cloud.headers.get("cache-control"), "no-store")
            self.assertEqual(dl_cloud.content, cloud_bytes)

    def test_internal_stream_resolve_auth_tenant_scoping_and_cloud_fallback(self):
        import hashlib
        import hmac as std_hmac
        from backend.auth import compute_internal_streamer_secret, device_session_store

        local_file = Path(self.cfg.videos_dir) / "alice_local.mp4"
        local_file.parent.mkdir(parents=True, exist_ok=True)
        local_file.write_bytes(b"ALICELOCALVIDEO")

        meta_dir = Path(self.cfg.metadata_dir) / "alice_local"
        meta_dir.mkdir(parents=True, exist_ok=True)
        (meta_dir / "poster.jpg").write_bytes(b"JPG")
        (meta_dir / "poster.webp").write_bytes(b"WEBP")

        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="alice_local",
                    title="Alice Local Film",
                    source="LOCAL",
                    status="LOCAL_READY",
                    owner_username="alice",
                    local_path=str(local_file),
                    file_size_bytes=15,
                ).model_dump()
            )
        )
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="alice_cloud",
                    title="Alice Cloud Film",
                    source="GDRIVE",
                    status="REMOTE_ONLY",
                    owner_username="alice",
                    drive_file_id="drv-alice-1",
                ).model_dump()
            )
        )

        app = create_app(settings=self.cfg, db=self.repo, testing=True)
        secret_hdr = {
            "X-Internal-Auth": compute_internal_streamer_secret(self.cfg.JWT_SECRET_KEY)
        }
        # Exact HMAC parity check with Go streamer computeInternalSecret
        expected_parity = std_hmac.new(
            self.cfg.JWT_SECRET_KEY.encode("utf-8"),
            b"driveconnector:go-streamer:v1",
            hashlib.sha256,
        ).hexdigest()
        self.assertEqual(secret_hdr["X-Internal-Auth"], expected_parity)

        with TestClient(app) as client:
            # 1. Missing or invalid X-Internal-Auth rejected (403)
            self.assertEqual(
                client.get("/internal/stream-resolve?kind=video&id=alice_local&auth_mode=signed&username=alice").status_code,
                403,
            )
            self.assertEqual(
                client.get(
                    "/internal/stream-resolve?kind=video&id=alice_local&auth_mode=signed&username=alice",
                    headers={"X-Internal-Auth": "wrong"},
                ).status_code,
                403,
            )

            # 2. Local video resolves path, MIME, ETag, and Content-Disposition
            r_loc = client.get(
                "/internal/stream-resolve?kind=video&id=alice_local&auth_mode=signed&username=alice",
                headers=secret_hdr,
            )
            self.assertEqual(r_loc.status_code, 200, r_loc.text)
            loc_data = r_loc.json()
            self.assertTrue(loc_data["allowed"])
            self.assertFalse(loc_data["fallback_proxy"])
            self.assertEqual(Path(loc_data["local_path"]).resolve(), local_file.resolve())
            self.assertEqual(loc_data["mime_type"], "video/mp4")
            self.assertEqual(loc_data["etag"], '"alice_local-15"')
            self.assertIn("Alice Local Film.mp4", loc_data["content_disposition"])

            # 3. Cloud REMOTE_ONLY video signals transparent fallback_proxy=True
            r_cld = client.get(
                "/internal/stream-resolve?kind=video&id=alice_cloud&auth_mode=signed&username=alice",
                headers=secret_hdr,
            )
            self.assertEqual(r_cld.status_code, 200)
            self.assertTrue(r_cld.json()["allowed"])
            self.assertTrue(r_cld.json()["fallback_proxy"])

            # 4. Cross-user tenant isolation enforced (bob cannot access alice_local)
            r_bob = client.get(
                "/internal/stream-resolve?kind=video&id=alice_local&auth_mode=signed&username=bob",
                headers=secret_hdr,
            )
            self.assertFalse(r_bob.json()["allowed"])
            self.assertEqual(r_bob.json()["status_code"], 404)

            # 5. Revoked JWT device session rejected
            asyncio.run(device_session_store.revoke("revoked-sid-1"))
            r_rev = client.get(
                "/internal/stream-resolve?kind=video&id=alice_local&auth_mode=jwt&username=alice&sid=revoked-sid-1",
                headers=secret_hdr,
            )
            self.assertFalse(r_rev.json()["allowed"])
            self.assertEqual(r_rev.json()["status_code"], 401)

            # 6. Metadata poster + WebP variant resolved cleanly
            r_meta = client.get(
                "/internal/stream-resolve?kind=metadata&id=alice_local&asset=poster.jpg&auth_mode=signed&username=alice",
                headers=secret_hdr,
            )
            self.assertTrue(r_meta.json()["allowed"])
            self.assertTrue(r_meta.json()["webp_path"].endswith("poster.webp"))


if __name__ == "__main__":
    unittest.main()
