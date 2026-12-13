"""Tests for Docker VPN/download stack, RAM-backed HLS sessions, WebP sprite queue, and API routes."""

import asyncio
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import Settings
from backend.database import InMemoryMediaRepository
from backend.hls_manager import HLSSessionManager, build_hls_ffmpeg_command
from backend.routes.media import _extract_and_save_metadata
from backend.sprite_worker import AnimatedSpriteQueue, build_sprite_ffmpeg_command


ROOT = Path(__file__).resolve().parents[1]


class _DummyProc:
    def __init__(self, pid: int = 100):
        self.pid = pid
        self.returncode = None
        self.terminated = False
        self.killed = False

    def terminate(self):
        self.terminated = True
        self.returncode = 0

    def kill(self):
        self.killed = True
        self.returncode = -9

    async def communicate(self):
        if self.returncode is None:
            self.returncode = 0
        return b"", b""


class DockerComposeVpnTests(unittest.TestCase):
    def test_compose_binds_stremio_to_localhost_via_gluetun_wireguard(self):
        compose_text = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
        try:
            import yaml  # type: ignore
            data = yaml.safe_load(compose_text)
            services = data["services"]
            self.assertIn("gluetun", services)
            self.assertIn("stremio", services)
            gluetun = services["gluetun"]
            stremio = services["stremio"]
            qbittorrent = services["qbittorrent"]
            self.assertEqual(gluetun["image"], "qmcgaw/gluetun:latest")
            self.assertIn("NET_ADMIN", gluetun["cap_add"])
            self.assertIn("127.0.0.1:11470:11470", gluetun["ports"])
            self.assertIn("127.0.0.1:8080:8080", gluetun["ports"])
            self.assertIn("127.0.0.1:8001:8000", gluetun["ports"])
            gluetun_env = "\n".join(str(x) for x in gluetun["environment"])
            self.assertIn("FIREWALL_INPUT_PORTS=${FIREWALL_INPUT_PORTS:-11470,8000,8080,8888}", gluetun_env)
            for port_map in gluetun["ports"]:
                self.assertTrue(str(port_map).startswith("127.0.0.1:"))
            self.assertEqual(qbittorrent["image"], "lscr.io/linuxserver/qbittorrent:latest")
            self.assertEqual(qbittorrent["network_mode"], "service:gluetun")
            self.assertNotIn("ports", qbittorrent)
            self.assertEqual(stremio["image"], "stremio/server:latest")
            self.assertEqual(stremio["network_mode"], "service:gluetun")
            self.assertEqual(stremio.get("profiles"), ["optional"])
            self.assertNotIn("ports", stremio)
            self.assertEqual(services["jdownloader"].get("profiles"), ["optional"])
            self.assertEqual(services["mongo-express"].get("profiles"), ["optional"])
            env_list = stremio["environment"]
            self.assertIn("NO_CORS=1", env_list)
            self.assertIn("CASTING_DISABLED=1", env_list)
            self.assertIn("./stremio-cache:/root/.stremio-server", stremio["volumes"])
        except ImportError:
            self.assertIn("qmcgaw/gluetun:latest", compose_text)
            self.assertIn("127.0.0.1:11470:11470", compose_text)
            self.assertIn("127.0.0.1:8080:8080", compose_text)
            self.assertIn('network_mode: "service:gluetun"', compose_text)
            self.assertIn("NO_CORS=1", compose_text)
            self.assertIn("CASTING_DISABLED=1", compose_text)

    def test_ramdisk_and_start_scripts_exist(self):
        ram_sh = (ROOT / "scripts" / "setup-ramdisk.sh").read_text(encoding="utf-8")
        self.assertIn("size=${RAMDISK_SIZE}", ram_sh)
        self.assertIn("uid=10001,gid=10001", ram_sh)
        self.assertIn("/mnt/hls-ram", ram_sh)
        self.assertFalse((ROOT / "scripts" / "cleanup-cache.sh").exists())
        start_sh = (ROOT / "start.sh").read_text(encoding="utf-8")
        self.assertIn("docker compose up -d --build", start_sh)
        self.assertIn("docker compose rm -sf stremio", start_sh)
        self.assertIn("docker compose up -d --force-recreate qbittorrent", start_sh)
        self.assertIn("APP_GIT_COMMIT", start_sh)
        self.assertIn("APP_LAST_UPDATED", start_sh)
        self.assertIn("qBittorrent.conf", start_sh)
        self.assertIn("AuthSubnetWhitelist", start_sh)
        self.assertIn("server-settings.json", start_sh)
        self.assertIn("btMaxConnections", start_sh)
        self.assertIn("setup-ramdisk.sh", start_sh)
        self.assertIn("JDOWNLOADER_PASSWORD", start_sh)
        self.assertIn("MONGO_INITDB_ROOT_USERNAME", start_sh)
        self.assertIn("for k, ex_v in example_vals.items():", start_sh)
        self.assertIn("QBITTORRENT_URL", start_sh)
        self.assertIn("STREMIO_SERVER_URL", start_sh)
        self.assertIn("http://gluetun:11470", start_sh)
        self.assertIn("path_keys = {\"STORAGE_DIR\", \"HLS_RAM_DIR\", \"SPRITES_DIR\"}", start_sh)
        self.assertIn("chown -R 10001:10001", start_sh)
        env_ex = (ROOT / ".env.example").read_text(encoding="utf-8")
        self.assertIn("QBITTORRENT_URL=http://gluetun:8080", env_ex)
        self.assertIn("STREMIO_SERVER_URL=http://gluetun:11470", env_ex)
        self.assertIn("FIREWALL_INPUT_PORTS=11470,8000,8080", env_ex)
        self.assertIn("FIREWALL_OUTBOUND_SUBNETS=172.16.0.0/12,192.168.0.0/16,10.0.0.0/8", env_ex)
        compose_text = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
        self.assertIn("./backend:/app/backend:ro", compose_text)
        self.assertNotIn("./backend:/app:ro", compose_text)
        nginx_text = (ROOT / "nginx" / "nginx.conf").read_text(encoding="utf-8")
        self.assertIn("resolver 127.0.0.11", nginx_text)
        self.assertIn("set $backend_upstream http://backend:8000;", nginx_text)
        self.assertIn("X-Forwarded-For $remote_addr;", nginx_text)
        self.assertNotIn("$proxy_add_x_forwarded_for", nginx_text)
        self.assertNotIn("upstream backend_nodes", nginx_text)


class HLSAndSpriteUnitTests(unittest.TestCase):
    def test_hls_ffmpeg_command_uses_video_copy_and_5s_fmp4(self):
        cmd = build_hls_ffmpeg_command(
            "http://127.0.0.1:11470/0123456789abcdef0123456789abcdef01234567/0",
            Path("/mnt/hls-ram/sess1"),
            start_sec=125.0,
            ffmpeg_bin="ffmpeg",
        )
        for token in (
            "-ss", "125.000",
            "-map", "0:v:0",
            "0:a:0",
            "-c:v", "copy",
            "-tag:v", "hvc1",
            "-c:a", "aac",
            "-b:a", "192k",
            "-ac", "2",
            "-f", "hls",
            "-hls_time", "5",
            "-hls_list_size", "12",
            "-hls_flags", "delete_segments",
            "-hls_segment_type", "fmp4",
            "-hls_fmp4_init_filename", "init.mp4",
        ):
            self.assertIn(token, cmd)

    def test_sprite_ffmpeg_command_uses_1fps_tile_libwebp(self):
        cmd = build_sprite_ffmpeg_command(
            "http://127.0.0.1:11470/hash/0",
            Path("/tmp/sprites/item1"),
            ffmpeg_bin="ffmpeg",
        )
        for token in (
            "-threads", "4",
            "-skip_frame", "noref",
            "-vf", "fps=1,scale=160:90,tile=10x10",
            "-c:v", "libwebp",
            "-quality", "65",
        ):
            self.assertIn(token, cmd)

    def test_hls_session_start_seek_stop_and_idle_reaper(self):
        with tempfile.TemporaryDirectory() as tmp:
            mgr = HLSSessionManager(Path(tmp), idle_timeout_seconds=10)
            spawned = []

            async def _fake_exec(*cmd, **kwargs):
                proc = _DummyProc(pid=100 + len(spawned))
                spawned.append((proc, list(cmd), dict(kwargs)))
                out_m3u8 = Path(cmd[-1])
                self.assertEqual(kwargs.get("cwd"), str(out_m3u8.parent))
                out_m3u8.parent.mkdir(parents=True, exist_ok=True)
                out_m3u8.write_text("#EXTM3U\n#EXT-X-VERSION:7\n", encoding="utf-8")
                (out_m3u8.parent / "init.mp4").write_bytes(b"INITMP4")
                return proc

            async def _run():
                with patch("backend.hls_manager.shutil.which", return_value="ffmpeg"), patch(
                    "backend.hls_manager.probe_source_duration", return_value=3600.0
                ), patch("backend.hls_manager.asyncio.create_subprocess_exec", side_effect=_fake_exec):
                    sess = await mgr.start_session("http://127.0.0.1:11470/abc/0", "abc_0", start_sec=0.0, wait_timeout=1.0)
                    stale_marker = sess.session_dir / "seg_0000.m4s"
                    stale_marker.write_bytes(b"OLDSEG")

                    # Seek kills previous proc, wipes stale RAM files, restarts with -ss 240.000
                    sought = await mgr.seek_session(sess.session_id, 240.0, wait_timeout=1.0)
                    self.assertTrue(spawned[0][0].terminated)
                    self.assertFalse(stale_marker.exists())
                    self.assertEqual(sought.stream_offset_sec, 240.0)
                    self.assertIn("240.000", spawned[1][1])

                    # Mark session idle past timeout and trigger reaper
                    sought.last_activity = time.monotonic() - 30.0
                    reaped = await mgr.reap_idle_sessions()
                    self.assertEqual(reaped, 1)
                    self.assertTrue(spawned[1][0].terminated)
                    self.assertFalse(sought.session_dir.exists())

            asyncio.run(_run())

    def test_hls_max_sessions_eviction_and_orphan_cleanup(self):
        with tempfile.TemporaryDirectory() as tmp:
            mgr = HLSSessionManager(Path(tmp), idle_timeout_seconds=120, max_sessions=2)
            orphan = Path(tmp) / "stale_orphan_session"
            orphan.mkdir(parents=True, exist_ok=True)
            (orphan / "seg_0000.m4s").write_bytes(b"STALE")
            self.assertEqual(mgr.cleanup_orphaned_dirs(), 1)
            self.assertFalse(orphan.exists())

            async def _fake_exec(*cmd, **kwargs):
                out_m3u8 = Path(cmd[-1])
                out_m3u8.parent.mkdir(parents=True, exist_ok=True)
                out_m3u8.write_text("#EXTM3U\n", encoding="utf-8")
                (out_m3u8.parent / "init.mp4").write_bytes(b"INIT")
                return _DummyProc()

            async def _run():
                with patch("backend.hls_manager.shutil.which", return_value="ffmpeg"), patch(
                    "backend.hls_manager.probe_source_duration", return_value=100.0
                ), patch("backend.hls_manager.asyncio.create_subprocess_exec", side_effect=_fake_exec):
                    s1 = await mgr.start_session("http://127.0.0.1:11470/a/0", "a_0", wait_timeout=1.0)
                    s1.last_activity -= 50.0
                    s2 = await mgr.start_session("http://127.0.0.1:11470/b/0", "b_0", wait_timeout=1.0)
                    s3 = await mgr.start_session("http://127.0.0.1:11470/c/0", "c_0", wait_timeout=1.0)
                    self.assertEqual(len(mgr.sessions), 2)
                    self.assertNotIn(s1.session_id, mgr.sessions)
                    self.assertIn(s2.session_id, mgr.sessions)
                    self.assertIn(s3.session_id, mgr.sessions)

            asyncio.run(_run())

    def test_sprite_queue_caps_at_two_concurrent_and_deduplicates(self):
        with tempfile.TemporaryDirectory() as tmp:
            queue = AnimatedSpriteQueue(Path(tmp), max_concurrent=2)
            active = 0
            peak = 0
            started_keys = []

            async def _fake_exec(*cmd, **kwargs):
                nonlocal active, peak
                active += 1
                peak = max(peak, active)
                out_pattern = Path(cmd[-1])
                started_keys.append(out_pattern.parent.name)
                await asyncio.sleep(0.05)
                (out_pattern.parent / "sheet_001.webp").write_bytes(b"RIFFWEBP")
                active -= 1
                return _DummyProc()

            async def _run():
                with patch("backend.sprite_worker.shutil.which", return_value="ffmpeg"), patch(
                    "backend.sprite_worker.asyncio.create_subprocess_exec", side_effect=_fake_exec
                ):
                    queue.enqueue("key_1", "http://127.0.0.1:11470/a/0")
                    queue.enqueue("key_1", "http://127.0.0.1:11470/a/0")  # duplicate should be ignored
                    queue.enqueue("key_2", "http://127.0.0.1:11470/b/0")
                    queue.enqueue("key_3", "http://127.0.0.1:11470/c/0")
                    queue.enqueue("key_4", "http://127.0.0.1:11470/d/0")
                    tasks = list(queue._tasks.values())
                    await asyncio.gather(*tasks)

            asyncio.run(_run())
            self.assertLessEqual(peak, 2)
            self.assertEqual(sorted(started_keys), ["key_1", "key_2", "key_3", "key_4"])
            self.assertEqual(queue.get_status("key_1")["status"], "ready")
            self.assertEqual(queue.get_status("key_1")["sheet_count"], 1)


class DiscoverHLSRouteTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(root / "storage"),
            HLS_RAM_DIR=str(root / "hls-ram"),
            SPRITES_DIR=str(root / "sprites"),
            STREAM_PROVIDER_URL="https://addon.example.test",
            REQUIRE_VPN_FOR_DISCOVER=False,
            DISABLE_AUTH=True,
        )
        self.repo = InMemoryMediaRepository()

    def tearDown(self):
        self.tmp.cleanup()

    def test_discover_streams_hls_lifecycle_and_sprite_routes(self):
        app = create_app(settings=self.settings, db=self.repo, testing=True)
        infohash = "0123456789abcdef0123456789abcdef01234567"

        class _MockResp:
            status_code = 200

            def json(self):
                return {
                    "streams": [
                        {
                            "name": "Torrentio 4K",
                            "title": "Movie.2025.2160p.DV.HDR.mkv",
                            "infoHash": infohash,
                            "fileIdx": 1,
                        }
                    ]
                }

        class _MockClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, **kwargs):
                return _MockResp()

        async def _fake_exec(*cmd, **kwargs):
            out = Path(cmd[-1])
            out.parent.mkdir(parents=True, exist_ok=True)
            if out.name == "playlist.m3u8":
                out.write_text("#EXTM3U\n#EXTINF:5.0,\nseg_0000.m4s\n", encoding="utf-8")
                (out.parent / "init.mp4").write_bytes(b"INITDATA")
                (out.parent / "seg_0000.m4s").write_bytes(b"SEGDATA")
            elif "sheet_%03d.webp" in out.name:
                (out.parent / "sheet_001.webp").write_bytes(b"RIFF\x00\x00\x00\x00WEBPVP8 ")
            return _DummyProc()

        with TestClient(app) as client:
            with patch("backend.routes.discover.httpx.AsyncClient", _MockClient):
                st_res = client.get("/api/discover/streams?type=movie&id=tt0848228")
                self.assertEqual(st_res.status_code, 200)
                st_data = st_res.json()
                self.assertTrue(st_data["addon_configured"])
                self.assertEqual(st_data["count"], 1)
                self.assertEqual(st_data["streams"][0]["infohash"], infohash)
                self.assertEqual(st_data["streams"][0]["file_idx"], 1)

            with patch("backend.hls_manager.shutil.which", return_value="ffmpeg"), patch(
                "backend.hls_manager.probe_source_duration", return_value=7200.0
            ), patch("backend.hls_manager.asyncio.create_subprocess_exec", side_effect=_fake_exec), patch(
                "backend.sprite_worker.shutil.which", return_value="ffmpeg"
            ), patch("backend.sprite_worker.asyncio.create_subprocess_exec", side_effect=_fake_exec):
                start_res = client.post("/api/hls/start", json={"infohash": infohash, "file_idx": 1})
                self.assertEqual(start_res.status_code, 200)
                body = start_res.json()
                sid = body["session_id"]
                self.assertEqual(body["duration_seconds"], 7200.0)
                self.assertEqual(body["media_key"], f"{infohash}_1")

                m3u8 = client.get(body["playlist_url"])
                self.assertEqual(m3u8.status_code, 200)
                self.assertIn("seg_0000.m4s", m3u8.text)

                init_res = client.get(f"/api/hls/{sid}/init.mp4")
                self.assertEqual(init_res.status_code, 200)
                self.assertEqual(init_res.content, b"INITDATA")

                seek_res = client.post(f"/api/hls/{sid}/seek?start=600")
                self.assertEqual(seek_res.status_code, 200)
                self.assertEqual(seek_res.json()["stream_offset_sec"], 600.0)

                # Sprite status & cached webp sheet
                status_res = client.get(body["sprite_status_url"])
                self.assertEqual(status_res.status_code, 200)
                sheet_res = client.get(f"/api/sprites/{body['media_key']}/sheet_001.webp")
                self.assertEqual(sheet_res.status_code, 200)
                self.assertIn("max-age=31536000", sheet_res.headers["cache-control"])

                stop_res = client.delete(f"/api/hls/{sid}")
                self.assertEqual(stop_res.status_code, 200)
                self.assertTrue(stop_res.json()["stopped"])
                self.assertEqual(client.get(body["playlist_url"]).status_code, 404)

    def test_routes_enforce_auth_when_disable_auth_is_false(self):
        strict_settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "strict"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "strict-ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "strict-sprites"),
            DISABLE_AUTH=False,
        )
        app = create_app(settings=strict_settings, db=self.repo, testing=True)
        with TestClient(app) as client:
            self.assertEqual(client.get("/api/vpn/status").status_code, 401)
            self.assertEqual(client.get("/api/vpn/wireguard").status_code, 401)
            self.assertEqual(client.get("/api/discover/catalog").status_code, 401)
            self.assertEqual(client.get("/api/media").status_code, 401)
            self.assertEqual(client.post("/api/sync/config", json={}).status_code, 401)
            self.assertEqual(client.get("/api/playlists").status_code, 401)
            self.assertEqual(client.get("/metadata/vid1/poster.jpg").status_code, 401)
            self.assertEqual(
                client.post(
                    "/api/vpn/wireguard",
                    files={"file": ("wg0.conf", b"[Interface]\nPrivateKey=abc\n", "text/plain")},
                ).status_code,
                401,
            )
            self.assertEqual(client.get("/api/discover/streams?type=movie&id=tt0848228").status_code, 401)
            self.assertEqual(client.post("/api/hls/start", json={"infohash": "a" * 40}).status_code, 401)
            self.assertEqual(client.get("/api/hls/session123/playlist.m3u8").status_code, 401)

    def test_vpn_status_tracks_connected_uptime_ip_and_disconnects(self):
        class _FakeResp:
            def __init__(self, status_code, data):
                self.status_code = status_code
                self._data = data

            def json(self):
                return self._data

        state_box = {"running": True, "ip": "198.51.100.42"}

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, headers=None):
                if url.endswith("/v1/vpn/status"):
                    return _FakeResp(200, {"status": "running" if state_box["running"] else "stopped"})
                if url.endswith("/v1/publicip/ip"):
                    return _FakeResp(
                        200,
                        {
                            "public_ip": state_box["ip"],
                            "country": "Netherlands",
                            "city": "Amsterdam",
                            "organization": "ProtonVPN",
                        },
                    )
                return _FakeResp(404, {})

        app = create_app(settings=self.settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.httpx.AsyncClient", _FakeClient):
            with TestClient(app) as client:
                r1 = client.get("/api/vpn/status?force=true")
                self.assertEqual(r1.status_code, 200)
                d1 = r1.json()
                self.assertTrue(d1["connected"])
                self.assertEqual(d1["status"], "running")
                self.assertEqual(d1["ip"], "198.51.100.42")
                self.assertEqual(d1["vpn_name"], "ProtonVPN")
                self.assertEqual(d1["country"], "Netherlands")
                self.assertEqual(d1["country_code"], "NL")
                self.assertEqual(d1["country_flag"], "🇳🇱")
                self.assertEqual(d1["city"], "Amsterdam")
                self.assertGreaterEqual(d1["connected_seconds"], 0)
                first_since = d1["connected_since"]
                self.assertIsNotNone(first_since)

                # Changing public VPN IP resets connected_since
                state_box["ip"] = "203.0.113.77"
                r2 = client.get("/api/vpn/status?force=true")
                self.assertEqual(r2.status_code, 200)
                d2 = r2.json()
                self.assertTrue(d2["connected"])
                self.assertEqual(d2["ip"], "203.0.113.77")
                self.assertNotEqual(d2["connected_since"], first_since)

                # Stopped / disconnected clears IP and resets connected_seconds to 0
                state_box["running"] = False
                r3 = client.get("/api/vpn/status?force=true")
                self.assertEqual(r3.status_code, 200)
                d3 = r3.json()
                self.assertFalse(d3["connected"])
                self.assertEqual(d3["status"], "disconnected")
                self.assertIsNone(d3["ip"])
                self.assertEqual(d3["connected_seconds"], 0)

    def test_wireguard_upload_sanitizes_saves_reloads_and_validates(self):
        wg_dir = Path(self.tmp.name) / "gluetun" / "wireguard"
        wg_settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "sprites"),
            GLUETUN_WIREGUARD_DIR=str(wg_dir),
            GLUETUN_CONTROL_URL="http://127.0.0.1:8001",
            DISABLE_AUTH=True,
        )
        put_calls = []

        class _FakeResp:
            status_code = 200

            def json(self):
                return {"status": "running"}

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def put(self, url, headers=None, json=None):
                put_calls.append((url, json))
                return _FakeResp()

        raw_conf = (
            "[Interface]\n"
            "PrivateKey = SECRET_TEST_PRIVATE_KEY\n"
            "Address = 10.2.0.2/32\n"
            "DNS = 10.2.0.1\n"
            "PostUp = rm -rf /tmp/evil\n"
            "\n"
            "[Peer]\n"
            "PublicKey = TEST_PEER_PUBKEY\n"
            "Endpoint = 198.51.100.10:51820\n"
            "AllowedIPs = 0.0.0.0/0, ::/0\n"
        )
        app = create_app(settings=wg_settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.httpx.AsyncClient", _FakeClient):
            with TestClient(app) as client:
                bad = client.post(
                    "/api/vpn/wireguard",
                    files={"file": ("bad.conf", b"[Interface]\nDNS = 1.1.1.1\n", "text/plain")},
                )
                self.assertEqual(bad.status_code, 400)

                up = client.post(
                    "/api/vpn/wireguard",
                    files={"file": ("proton.conf", raw_conf.encode("utf-8"), "text/plain")},
                )
                self.assertEqual(up.status_code, 200)
                body = up.json()
                self.assertTrue(body["saved"])
                self.assertTrue(body["reloaded"])
                self.assertEqual(body["endpoint"], "198.51.100.10:51820")
                self.assertEqual(body["address"], "10.2.0.2/32")
                self.assertNotIn("SECRET_TEST_PRIVATE_KEY", up.text)

                saved_text = (wg_dir / "wg0.conf").read_text(encoding="utf-8")
                self.assertIn("PrivateKey = SECRET_TEST_PRIVATE_KEY", saved_text)
                self.assertIn("PublicKey = TEST_PEER_PUBKEY", saved_text)
                self.assertNotIn("PostUp", saved_text)
                self.assertEqual(len(put_calls), 2)
                self.assertEqual(put_calls[0][1], {"status": "stopped"})
                self.assertEqual(put_calls[1][1], {"status": "running"})

                info = client.get("/api/vpn/wireguard")
                self.assertEqual(info.status_code, 200)
                info_json = info.json()
                self.assertTrue(info_json["configured"])
                self.assertEqual(info_json["vpn_name"], "ProtonVPN")
                self.assertEqual(info_json["endpoint"], "198.51.100.10:51820")
                self.assertNotIn("SECRET_TEST_PRIVATE_KEY", info.text)

    def test_wireguard_nordvpn_hostname_resolves_to_ip_and_surfaces_provider_flag_city(self):
        wg_dir = Path(self.tmp.name) / "gluetun_nord" / "wireguard"
        nord_settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "nord_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "nord_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "nord_sprites"),
            GLUETUN_WIREGUARD_DIR=str(wg_dir),
            GLUETUN_CONTROL_URL="http://127.0.0.1:8001",
            DISABLE_AUTH=True,
        )

        class _FakeResp:
            def __init__(self, status_code, data):
                self.status_code = status_code
                self._data = data

            def json(self):
                return self._data

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def put(self, url, headers=None, json=None):
                return _FakeResp(200, {"status": "running"})

            async def get(self, url, headers=None):
                if url.endswith("/v1/vpn/status"):
                    return _FakeResp(200, {"status": "running"})
                if url.endswith("/v1/publicip/ip"):
                    return _FakeResp(
                        200,
                        {
                            "public_ip": "198.51.100.88",
                            "country": "Netherlands",
                            "city": "Amsterdam",
                            "region": "North Holland",
                            "organization": "AS212238 Datacamp Limited",
                        },
                    )
                return _FakeResp(404, {})

        nord_conf = (
            "[Interface]\n"
            "PrivateKey = SYNTHETIC_DUMMY_PRIVATE_KEY_BASE64=\n"
            "Address = 10.5.0.2/16\n"
            "DNS = 103.86.96.100\n"
            "[Peer]\n"
            "PublicKey = SYNTHETIC_DUMMY_PUBLIC_KEY_BASE64=\n"
            "AllowedIPs = 0.0.0.0/0\n"
            "Endpoint = amsterdam.nl.wg.nordhold.net:51820\n"
            "PersistentKeepalive = 25\n"
        )
        fake_addrinfo = [(2, 2, 17, "", ("198.51.100.88", 51820))]
        app = create_app(settings=nord_settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.socket.getaddrinfo", return_value=fake_addrinfo), patch(
            "backend.routes.discover.httpx.AsyncClient", _FakeClient
        ):
            with TestClient(app) as client:
                up = client.post(
                    "/api/vpn/wireguard",
                    files={"file": ("nl1289-nordvpn.conf", nord_conf.encode("utf-8"), "text/plain")},
                )
                self.assertEqual(up.status_code, 200)
                body = up.json()
                self.assertTrue(body["saved"])
                self.assertTrue(body["endpoint_resolved"])
                self.assertEqual(body["vpn_name"], "NordVPN")
                self.assertEqual(body["original_endpoint"], "amsterdam.nl.wg.nordhold.net:51820")
                self.assertEqual(body["endpoint"], "198.51.100.88:51820")
                self.assertNotIn("SYNTHETIC_DUMMY_PRIVATE_KEY_BASE64=", up.text)
                self.assertNotIn("SYNTHETIC_DUMMY_PUBLIC_KEY_BASE64=", up.text)

                saved_wg = (wg_dir / "wg0.conf").read_text(encoding="utf-8")
                self.assertIn("Endpoint = 198.51.100.88:51820", saved_wg)
                self.assertNotIn("amsterdam.nl.wg.nordhold.net", saved_wg)
                self.assertNotIn("DNS =", saved_wg)
                meta_text = (wg_dir / "wg0.meta.json").read_text(encoding="utf-8")
                self.assertNotIn("SYNTHETIC_DUMMY_PRIVATE_KEY_BASE64=", meta_text)
                self.assertNotIn("SYNTHETIC_DUMMY_PUBLIC_KEY_BASE64=", meta_text)

                status_res = client.get("/api/vpn/status?force=true")
                self.assertEqual(status_res.status_code, 200)
                status_json = status_res.json()
                self.assertTrue(status_json["connected"])
                self.assertEqual(status_json["vpn_name"], "NordVPN")
                self.assertEqual(status_json["country"], "Netherlands")
                self.assertEqual(status_json["country_code"], "NL")
                self.assertEqual(status_json["country_flag"], "🇳🇱")
                self.assertEqual(status_json["city"], "Amsterdam")
                self.assertEqual(status_json["ip"], "198.51.100.88")

    def test_vpn_status_translates_gluetun_dns_failure_to_restart_hint(self):
        wg_dir = Path(self.tmp.name) / "gluetun_err" / "wireguard"
        wg_dir.mkdir(parents=True, exist_ok=True)
        (wg_dir / "wg0.conf").write_text("[Interface]\nPrivateKey = x\n", encoding="utf-8")
        err_settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "err_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "err_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "err_sprites"),
            GLUETUN_WIREGUARD_DIR=str(wg_dir),
            GLUETUN_CONTROL_URL="http://gluetun:8000",
            DISABLE_AUTH=True,
        )

        class _DnsFailClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, headers=None):
                raise OSError("[Errno -3] Temporary failure in name resolution")

        app = create_app(settings=err_settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.httpx.AsyncClient", _DnsFailClient):
            with TestClient(app) as client:
                res = client.get("/api/vpn/status?force=true")
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertFalse(body["connected"])
                self.assertIn("docker compose restart gluetun", body["error"])
                self.assertNotIn("[Errno -3]", body["error"])

    def test_discover_catalog_returns_titles_and_handles_upstream_errors(self):
        requested_urls = []

        class _FakeResp:
            def __init__(self, status_code, data):
                self.status_code = status_code
                self._data = data

            def json(self):
                return self._data

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, headers=None):
                requested_urls.append(url)
                if "search=Inception" in url:
                    return _FakeResp(
                        200,
                        {
                            "metas": [
                                {
                                    "id": "tt1375666",
                                    "type": "movie",
                                    "name": "Inception",
                                    "poster": "https://images.metahub.space/poster/medium/tt1375666/img",
                                    "releaseInfo": "2010",
                                    "imdbRating": "8.8",
                                    "genres": ["Action", "Sci-Fi"],
                                }
                            ]
                        },
                    )
                return _FakeResp(
                    200,
                    {
                        "metas": [
                            {
                                "id": "tt0944947",
                                "type": "series",
                                "name": "Game of Thrones",
                                "poster": "https://images.metahub.space/poster/medium/tt0944947/img",
                                "releaseInfo": "2011-2019",
                                "imdbRating": "9.2",
                            }
                        ]
                    },
                )

        cat_settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "cat_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "cat_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "cat_sprites"),
            CATALOG_PROVIDER_URL="https://v3-cinemeta.example.test",
            REQUIRE_VPN_FOR_DISCOVER=False,
            DISABLE_AUTH=True,
        )
        app = create_app(settings=cat_settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.httpx.AsyncClient", _FakeClient):
            with TestClient(app) as client:
                res = client.get("/api/discover/catalog?type=series&limit=10")
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertEqual(body["count"], 1)
                self.assertEqual(body["items"][0]["name"], "Game of Thrones")
                self.assertEqual(body["items"][0]["id"], "tt0944947")
                self.assertIn("/catalog/series/top.json", requested_urls[-1])

                sres = client.get("/api/discover/catalog?type=movie&search=Inception")
                self.assertEqual(sres.status_code, 200)
                self.assertEqual(sres.json()["items"][0]["id"], "tt1375666")
                self.assertIn("/catalog/movie/top/search=Inception.json", requested_urls[-1])

                ssrf_res = client.get(
                    "/api/discover/streams?type=movie&id=tt0848228&addon_url=http://127.0.0.1:8000"
                )
                self.assertEqual(ssrf_res.status_code, 400)

    def test_vpn_gate_provider_metadata_parsing_and_series_episodes(self):
        root = Path(self.tmp.name)
        vpn_settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(root / "vpn_storage"),
            HLS_RAM_DIR=str(root / "vpn_ram"),
            SPRITES_DIR=str(root / "vpn_sprites"),
            CATALOG_PROVIDER_URL="https://cinemeta.example.test",
            STREAM_PROVIDER_URL="https://torrentio.example.test",
            REQUIRE_VPN_FOR_DISCOVER=True,
            GLUETUN_CONTROL_URL="http://127.0.0.1:8001",
            DISABLE_AUTH=True,
        )
        vpn_box = {"running": False}

        class _FakeResp:
            def __init__(self, status_code, data):
                self.status_code = status_code
                self._data = data

            def json(self):
                return self._data

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, headers=None):
                if url.endswith("/v1/vpn/status"):
                    return _FakeResp(200, {"status": "running" if vpn_box["running"] else "stopped"})
                if url.endswith("/v1/publicip/ip"):
                    return _FakeResp(200, {"public_ip": "198.51.100.50"})
                if "/meta/series/tt0903747.json" in url:
                    return _FakeResp(
                        200,
                        {
                            "meta": {
                                "id": "tt0903747",
                                "name": "Breaking Bad",
                                "videos": [
                                    {"id": "tt0903747:2:1", "season": 2, "episode": 1, "title": "Seven Thirty-Seven"},
                                    {"id": "tt0903747:1:1", "season": 1, "episode": 1, "title": "Pilot"},
                                ],
                            }
                        },
                    )
                if "/stream/" in url:
                    return _FakeResp(
                        200,
                        {
                            "streams": [
                                {
                                    "name": "Torrentio\n720p",
                                    "title": "Show.S01E01.720p.WEB-DL\n👤 12 💾 1.4 GB ⚙️ YTS",
                                    "infoHash": "b" * 40,
                                    "fileIdx": 0,
                                },
                                {
                                    "name": "Torrentio\n4K HDR",
                                    "title": "Show.S01E01.2160p.REMUX\n👤 240 💾 18.5 GB ⚙️ 1337x",
                                    "infoHash": "a" * 40,
                                    "fileIdx": 2,
                                },
                            ]
                        },
                    )
                return _FakeResp(404, {})

        app = create_app(settings=vpn_settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.httpx.AsyncClient", _FakeClient):
            with TestClient(app) as client:
                # Blocked when VPN is disconnected
                blocked_streams = client.get("/api/discover/streams?type=series&id=tt0903747:1:1")
                self.assertEqual(blocked_streams.status_code, 403)
                blocked_hls = client.post("/api/hls/start", json={"infohash": "a" * 40, "file_idx": 0})
                self.assertEqual(blocked_hls.status_code, 403)

                # Allowed once VPN connects + parses & sorts Torrentio streams by seeds descending
                vpn_box["running"] = True
                client.get("/api/vpn/status?force=true")
                ok_streams = client.get("/api/discover/streams?type=series&id=tt0903747:1:1")
                self.assertEqual(ok_streams.status_code, 200)
                streams = ok_streams.json()["streams"]
                self.assertEqual(len(streams), 2)
                self.assertEqual(streams[0]["seeds"], 240)
                self.assertEqual(streams[0]["size"], "18.5 GB")
                self.assertIn("4K", streams[0]["quality"])
                self.assertEqual(streams[0]["provider"], "1337x")
                self.assertEqual(streams[1]["seeds"], 12)

                meta_res = client.get("/api/discover/meta/series/tt0903747")
                self.assertEqual(meta_res.status_code, 200)
                meta_body = meta_res.json()
                self.assertEqual(meta_body["seasons"], [1, 2])
                self.assertEqual(meta_body["episodes"][0]["id"], "tt0903747:1:1")

    def test_provider_failover_on_403_uses_torrentsdb(self):
        root = Path(self.tmp.name)
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(root / "fail_storage"),
            HLS_RAM_DIR=str(root / "fail_ram"),
            SPRITES_DIR=str(root / "fail_sprites"),
            STREAM_PROVIDER_URL="https://torrentio.strem.fun",
            REQUIRE_VPN_FOR_DISCOVER=False,
            DISABLE_AUTH=True,
        )
        requested = []

        class _FakeResp:
            def __init__(self, status_code, data):
                self.status_code = status_code
                self._data = data

            def json(self):
                return self._data

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, headers=None):
                requested.append(url)
                if "torrentio.strem.fun" in url:
                    return _FakeResp(403, {})
                if "torrentsdb.com" in url:
                    return _FakeResp(
                        200,
                        {
                            "streams": [
                                {
                                    "name": "TorrentsDB\n1080p",
                                    "title": "Movie.2026.1080p.WEB-DL\n👤 88 💾 2.40 GB ⚙️ 1337x",
                                    "infoHash": "c" * 40,
                                    "fileIdx": 0,
                                }
                            ]
                        },
                    )
                return _FakeResp(404, {})

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with patch("backend.routes.discover.httpx.AsyncClient", _FakeClient):
            with TestClient(app) as client:
                res = client.get("/api/discover/streams?type=movie&id=tt1375666")
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertEqual(body["addon_source"], "https://torrentsdb.com")
                self.assertEqual(body["count"], 1)
                self.assertEqual(body["streams"][0]["seeds"], 88)
                self.assertEqual(body["streams"][0]["size"], "2.40 GB")
                self.assertEqual(body["streams"][0]["provider"], "1337x")
                self.assertIn("https://torrentio.strem.fun/stream/movie/tt1375666.json", requested[0])
                self.assertIn("https://torrentsdb.com/stream/movie/tt1375666.json", requested[1])

    def test_discover_hls_reports_live_download_progress_in_active_transfers(self):
        infohash = "d" * 40
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "tr_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "tr_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "tr_sprites"),
            STREAM_ENGINE_URL="http://127.0.0.1:11470",
            REQUIRE_VPN_FOR_DISCOVER=False,
            DISABLE_AUTH=True,
        )

        class _StatsResp:
            status_code = 200

            def json(self):
                return {
                    "downloaded": 500 * 1024 * 1024,
                    "streamLen": 2000 * 1024 * 1024,
                    "downloadSpeed": 10 * 1024 * 1024,
                    "peers": 14,
                }

        class _StatsClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, headers=None):
                return _StatsResp()

        async def _fake_exec(*cmd, **kwargs):
            out = Path(cmd[-1])
            out.parent.mkdir(parents=True, exist_ok=True)
            if out.name == "playlist.m3u8":
                out.write_text("#EXTM3U\n#EXTINF:5.0,\nseg_0000.m4s\n", encoding="utf-8")
                (out.parent / "init.mp4").write_bytes(b"INITDATA")
                (out.parent / "seg_0000.m4s").write_bytes(b"SEGDATA")
            return _DummyProc()

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with patch("backend.hls_manager.shutil.which", return_value="ffmpeg"), patch(
            "backend.hls_manager.probe_source_duration", return_value=3600.0
        ), patch("backend.hls_manager.asyncio.create_subprocess_exec", side_effect=_fake_exec), patch(
            "backend.sprite_worker.shutil.which", return_value="ffmpeg"
        ), patch("backend.sprite_worker.asyncio.create_subprocess_exec", side_effect=_fake_exec), patch(
            "backend.routes.discover.httpx.AsyncClient", _StatsClient
        ):
            with TestClient(app) as client:
                start_res = client.post(
                    "/api/hls/start",
                    json={"infohash": infohash, "file_idx": 1, "title": "Inception (4K)"},
                )
                self.assertEqual(start_res.status_code, 200)
                sid = start_res.json()["session_id"]

                tr_res = client.get("/api/media/transfers/active")
                self.assertEqual(tr_res.status_code, 200)
                transfers = tr_res.json()["transfers"]
                self.assertEqual(len(transfers), 1)
                entry = transfers[0]
                self.assertEqual(entry["source"], "DISCOVER_VPN")
                self.assertEqual(entry["title"], "Inception (4K)")
                self.assertEqual(entry["downloaded_bytes"], 500 * 1024 * 1024)
                self.assertEqual(entry["total_bytes"], 2000 * 1024 * 1024)
                self.assertEqual(entry["speed_mbs"], 10.0)
                self.assertEqual(entry["percentage"], 25.0)
                self.assertEqual(entry["peers"], 14)
                self.assertEqual(entry["stage"], "Downloading via VPN (14 peers)")

                stop_res = client.post(f"/api/hls/{sid}/stop")
                self.assertEqual(stop_res.status_code, 200)
                after = client.get("/api/media/transfers/active").json()["transfers"][0]
                self.assertEqual(after["status"], "STOPPED")
                self.assertEqual(after["speed_mbs"], 0.0)

    def test_stremio_download_first_queues_downloads_and_marks_local_ready(self):
        infohash = "e" * 40
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "dl_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "dl_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "dl_sprites"),
            STREAM_ENGINE_URL="http://127.0.0.1:11470",
            REQUIRE_VPN_FOR_DISCOVER=True,
            GLUETUN_CONTROL_URL="http://127.0.0.1:8001",
            DISABLE_AUTH=True,
        )
        vpn_box = {"running": False}
        fake_payload = b"FAKE_MP4_STREAM_DATA_" * 512

        class _MockStreamResp:
            status_code = 200
            headers = {
                "content-length": str(len(fake_payload)),
                "content-type": "video/mp4",
            }

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def aiter_bytes(self, chunk_size=1024):
                yield fake_payload

        class _MockJsonResp:
            def __init__(self, code, data):
                self.status_code = code
                self._data = data

            def json(self):
                return self._data

        class _MockClient:
            create_calls = []

            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def post(self, url, json=None, headers=None):
                _MockClient.create_calls.append((url, json))
                return _MockJsonResp(200, {"ok": True})

            def stream(self, method, url, **kwargs):
                return _MockStreamResp()

            async def get(self, url, headers=None):
                if url.endswith("/v1/vpn/status"):
                    return _MockJsonResp(200, {"status": "running" if vpn_box["running"] else "stopped"})
                if url.endswith("/v1/publicip/ip"):
                    return _MockJsonResp(200, {"public_ip": "198.51.100.55", "country": "Netherlands"})
                if url.endswith("/stats.json"):
                    return _MockJsonResp(200, {"downloaded": len(fake_payload), "streamLen": len(fake_payload), "peers": 9})
                return _MockJsonResp(404, {})

        async def _fake_extract(repo, app_settings, video_id, dest_path, transfer_entry=None):
            return {"duration": 120.0}

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with patch("backend.routes.discover.httpx.AsyncClient", _MockClient), patch(
            "backend.routes.media._extract_and_save_metadata", side_effect=_fake_extract
        ):
            with TestClient(app) as client:
                # Blocked when VPN is off
                denied = client.post("/api/discover/download", json={"infohash": infohash, "file_idx": 0})
                self.assertEqual(denied.status_code, 403)

                # Allowed once VPN is running
                vpn_box["running"] = True
                client.get("/api/vpn/status?force=true")
                q_res = client.post(
                    "/api/discover/download",
                    json={
                        "infohash": infohash,
                        "file_idx": 0,
                        "title": "Inception (4K)",
                        "filename": "Inception.2010.2160p.mp4",
                        "poster_url": "https://images.metahub.space/poster/medium/tt1375666/img",
                    },
                )
                self.assertEqual(q_res.status_code, 200)
                q_body = q_res.json()
                self.assertEqual(q_body["status"], "queued")
                self.assertIn("Added to downloads", q_body["message"])

                # Wait briefly for background stream coroutine to finish writing & probing
                vid_id = q_body["video"]["video_id"]
                for _ in range(25):
                    item = client.get(f"/api/media/{vid_id}").json()
                    if item.get("status") == "LOCAL_READY":
                        break
                    time.sleep(0.05)

                final_item = client.get(f"/api/media/{vid_id}").json()
                self.assertEqual(final_item["status"], "LOCAL_READY")
                self.assertEqual(final_item["folder_path"], "Downloads")
                self.assertTrue(Path(final_item["local_path"]).is_file())
                self.assertEqual(final_item["file_size_bytes"], len(fake_payload))

                # Second call recognizes file is already downloaded & ready
                dup = client.post("/api/discover/download", json={"infohash": infohash, "file_idx": 0})
                self.assertEqual(dup.status_code, 200)
                self.assertTrue(dup.json()["already_ready"])
                self.assertTrue(any(f"/{infohash}/create" in u for u, _ in _MockClient.create_calls))
                create_body = next(b for u, b in _MockClient.create_calls if f"/{infohash}/create" in u)
                self.assertEqual(create_body["torrent"]["infoHash"], infohash)
                self.assertTrue(len(create_body["torrent"]["announce"]) > 0)
                self.assertTrue(len(create_body["peerSearch"]["sources"]) > 0)

    def test_ninety_ten_resource_allocation_and_ssd_reserve_guard(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "budget_storage"),
            PROCESSING_CPU_RATIO=0.90,
            PROCESSING_RAM_RATIO=0.90,
            PROCESSING_DISK_RATIO=0.90,
            RESERVED_DISK_RATIO=0.10,
            TOTAL_RAM_GB=32.0,
            DISABLE_AUTH=True,
        )
        with patch("backend.config.os.cpu_count", return_value=16):
            self.assertEqual(cfg.processing_cpu_threads, 14)

        class _FakeUsage:
            total = 400 * 1024**3
            used = 365 * 1024**3
            free = 35 * 1024**3  # < 10% (40 GB) reserve

        with patch("backend.config.shutil.disk_usage", return_value=_FakeUsage()):
            self.assertEqual(cfg.effective_min_free_disk_bytes(Path(cfg.STORAGE_DIR)), 40 * 1024**3)
            self.assertEqual(cfg.processing_disk_budget_bytes(Path(cfg.STORAGE_DIR)), 360 * 1024**3)
            summary = cfg.resource_budget_summary()
            self.assertEqual(summary["processing_ratio"], 0.90)
            self.assertEqual(summary["reserved_ratio"], 0.10)
            self.assertEqual(summary["disk_reserve_gb"], 40.0)

        compose_text = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
        self.assertIn("PROCESSING_CPUS", compose_text)
        self.assertIn("PROCESSING_MEM_LIMIT", compose_text)

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with patch("backend.routes.media.shutil.disk_usage", return_value=_FakeUsage()), patch(
            "backend.config.shutil.disk_usage", return_value=_FakeUsage()
        ):
            with TestClient(app) as client:
                health = client.get("/api/health")
                self.assertEqual(health.status_code, 200)
                self.assertEqual(health.json()["system"]["budget"]["processing_ratio"], 0.90)
                up = client.post(
                    "/api/media/upload",
                    files={"file": ("clip.mp4", b"DATA", "video/mp4")},
                )
                self.assertEqual(up.status_code, 507)

    def test_extract_metadata_never_creates_mp4_hover_preview(self):
        vid_path = self.settings.videos_dir / "vid-no-preview.mp4"
        vid_path.write_bytes(b"FAKEVIDEO")

        async def _run():
            await self.repo.create_video(
                {"video_id": "vid-no-preview", "title": "No Preview Clip", "source": "LOCAL", "local_path": str(vid_path)}
            )
            with patch(
                "backend.routes.media.probe_video",
                return_value={"duration": 120.0, "width": 1920, "height": 1080, "resolution_tag": "1080p", "audio_tracks": [], "subtitle_tracks": []},
            ), patch("backend.routes.media.generate_poster", return_value=True), patch(
                "backend.routes.media.extract_tracks_single_pass", return_value=([], [])
            ), patch(
                "backend.routes.media.generate_vtt_sprites",
                return_value=(False, Path("x"), Path("y")),
            ):
                updates = await _extract_and_save_metadata(self.repo, self.settings, "vid-no-preview", vid_path)
            return updates

        updates = asyncio.run(_run())
        self.assertNotIn("preview_url", updates)
        self.assertFalse((self.settings.metadata_dir / "vid-no-preview" / "preview.mp4").exists())

    def test_effective_stream_engine_url_rewrites_loopback_inside_compose(self):
        from backend.routes.discover import _effective_stream_engine_url

        compose_cfg = Settings(
            _env_file=None,
            STREAM_ENGINE_URL="http://127.0.0.1:11470",
            GLUETUN_CONTROL_URL="http://gluetun:8000",
        )
        self.assertEqual(_effective_stream_engine_url(compose_cfg), "http://gluetun:11470")

        local_cfg = Settings(
            _env_file=None,
            STREAM_ENGINE_URL="http://127.0.0.1:11470",
            GLUETUN_CONTROL_URL="http://127.0.0.1:8001",
        )
        self.assertEqual(_effective_stream_engine_url(local_cfg), "http://127.0.0.1:11470")

        custom_cfg = Settings(
            _env_file=None,
            STREAM_ENGINE_URL="http://custom-stremio:11470",
            GLUETUN_CONTROL_URL="http://gluetun:8000",
        )
        self.assertEqual(_effective_stream_engine_url(custom_cfg), "http://custom-stremio:11470")

    def test_vpn_status_geo_fallbacks_when_gluetun_publicip_is_empty(self):
        import json as _json
        from backend.routes.discover import _ENDPOINT_GEO_CACHE

        _ENDPOINT_GEO_CACHE.clear()
        wg_dir = Path(self.tmp.name) / "gluetun_fallback" / "wireguard"
        wg_dir.mkdir(parents=True, exist_ok=True)
        (wg_dir / "wg0.conf").write_text("[Interface]\nPrivateKey = x\n", encoding="utf-8")
        (wg_dir / "wg0.meta.json").write_text(
            _json.dumps({
                "vpn_name": "NordVPN",
                "source_filename": "nl1289-nordvpn.conf",
                "original_endpoint": "198.51.100.88:51820",
                "resolved_endpoint": "198.51.100.88:51820",
            }),
            encoding="utf-8",
        )
        fb_settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "fb_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "fb_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "fb_sprites"),
            GLUETUN_WIREGUARD_DIR=str(wg_dir),
            GLUETUN_CONTROL_URL="http://gluetun:8000",
            DISABLE_AUTH=True,
        )

        class _Resp:
            def __init__(self, code, data):
                self.status_code = code
                self._data = data

            def json(self):
                return self._data

        class _EmptyGeoClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, headers=None):
                if url.endswith("/v1/vpn/status"):
                    return _Resp(200, {"status": "running"})
                if url.endswith("/v1/publicip/ip"):
                    return _Resp(200, {})
                return _Resp(404, {})

        app = create_app(settings=fb_settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.httpx.AsyncClient", _EmptyGeoClient):
            with TestClient(app) as client:
                res = client.get("/api/vpn/status?force=true")
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertTrue(body["connected"])
                self.assertEqual(body["vpn_name"], "NordVPN")
                self.assertEqual(body["country"], "Netherlands")
                self.assertEqual(body["country_code"], "NL")
                self.assertEqual(body["country_flag"], "🇳🇱")

        # Global IP endpoint lookup populates city as well
        (wg_dir / "wg0.meta.json").write_text(
            _json.dumps({
                "vpn_name": "NordVPN",
                "source_filename": "custom-wg.conf",
                "original_endpoint": "178.239.173.227:51820",
                "resolved_endpoint": "178.239.173.227:51820",
            }),
            encoding="utf-8",
        )

        class _IpApiClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, headers=None):
                if url.endswith("/v1/vpn/status"):
                    return _Resp(200, {"status": "running"})
                if url.endswith("/v1/publicip/ip"):
                    return _Resp(200, {})
                if "ip-api.com/json/178.239.173.227" in url:
                    return _Resp(
                        200,
                        {
                            "status": "success",
                            "country": "Netherlands",
                            "countryCode": "NL",
                            "city": "Amsterdam",
                            "regionName": "North Holland",
                            "org": "NordVPN",
                        },
                    )
                return _Resp(404, {})

        app2 = create_app(settings=fb_settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.httpx.AsyncClient", _IpApiClient):
            with TestClient(app2) as client2:
                res2 = client2.get("/api/vpn/status?force=true")
                self.assertEqual(res2.status_code, 200)
                b2 = res2.json()
                self.assertEqual(b2["country"], "Netherlands")
                self.assertEqual(b2["country_code"], "NL")
                self.assertEqual(b2["country_flag"], "🇳🇱")
                self.assertEqual(b2["city"], "Amsterdam")

    def test_nordvpn_filename_server_overrides_round_robin_pool_endpoint(self):
        wg_dir = Path(self.tmp.name) / "gluetun_specific" / "wireguard"
        nord_settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "spec_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "spec_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "spec_sprites"),
            GLUETUN_WIREGUARD_DIR=str(wg_dir),
            GLUETUN_CONTROL_URL="http://127.0.0.1:8001",
            DISABLE_AUTH=True,
        )

        class _FakeResp:
            status_code = 200

            def json(self):
                return {"status": "running"}

        class _FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def put(self, url, headers=None, json=None):
                return _FakeResp()

        seen_hosts = []

        def _fake_getaddrinfo(host, port, *args, **kwargs):
            seen_hosts.append(host)
            if host == "nl1289.nordvpn.com":
                return [(2, 2, 17, "", ("198.51.100.128", 51820))]
            return [(2, 2, 17, "", ("198.51.100.227", 51820))]

        nord_conf = (
            "[Interface]\n"
            "PrivateKey = SYNTHETIC_DUMMY_PRIVATE_KEY_BASE64=\n"
            "Address = 10.5.0.2/16\n"
            "[Peer]\n"
            "PublicKey = SYNTHETIC_DUMMY_PUBLIC_KEY_BASE64=\n"
            "AllowedIPs = 0.0.0.0/0\n"
            "Endpoint = amsterdam.nl.wg.nordhold.net:51820\n"
            "PersistentKeepalive = 25\n"
        )
        app = create_app(settings=nord_settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.socket.getaddrinfo", side_effect=_fake_getaddrinfo), patch(
            "backend.routes.discover.httpx.AsyncClient", _FakeClient
        ):
            with TestClient(app) as client:
                up = client.post(
                    "/api/vpn/wireguard",
                    files={"file": ("nl1289-nordvpn.conf", nord_conf.encode("utf-8"), "text/plain")},
                )
                self.assertEqual(up.status_code, 200)
                body = up.json()
                self.assertEqual(body["endpoint"], "198.51.100.128:51820")
                self.assertIn("nl1289.nordvpn.com", seen_hosts)
                saved_wg = (wg_dir / "wg0.conf").read_text(encoding="utf-8")
                self.assertIn("Endpoint = 198.51.100.128:51820", saved_wg)

    def test_parse_torrent_filename_extracts_clean_name_format_codec_audio_and_group(self):
        from backend.routes.discover import parse_torrent_filename, parse_provider_stream

        p1 = parse_torrent_filename("Guarding.Stars.2026.1080p.WEBRip.10Bit.DDP5.1.x265-NeoNoir.mkv")
        self.assertEqual(p1["clean_name"], "Guarding Stars (2026)")
        self.assertEqual(p1["year"], "2026")
        self.assertEqual(p1["resolution"], "1080p")
        self.assertEqual(p1["format"], "WEBRip")
        self.assertEqual(p1["video_codec"], "x265")
        self.assertEqual(p1["hdr"], "10bit")
        self.assertEqual(p1["audio"], "DDP 5.1")
        self.assertEqual(p1["group"], "NeoNoir")
        self.assertEqual(p1["container"], "MKV")

        p2 = parse_torrent_filename(
            "The.Matrix.1999.2160p.UHD.BluRay.REMUX.DV.HDR10Plus.TrueHD.7.1.Atmos.HEVC-FraMeSToR.mkv"
        )
        self.assertEqual(p2["clean_name"], "The Matrix (1999)")
        self.assertEqual(p2["resolution"], "4K")
        self.assertEqual(p2["format"], "BluRay REMUX")
        self.assertEqual(p2["video_codec"], "x265")
        self.assertEqual(p2["audio"], "TrueHD 7.1 Atmos")
        self.assertEqual(p2["group"], "FraMeSToR")
        self.assertIn("DV", p2["hdr"])
        self.assertIn("HDR10+", p2["hdr"])

        p3 = parse_torrent_filename("Breaking.Bad.S01E01.720p.WEB-DL.AAC2.0.H.264-NTb[rartv].mp4")
        self.assertEqual(p3["clean_name"], "Breaking Bad S01E01")
        self.assertEqual(p3["season_episode"], "S01E01")
        self.assertEqual(p3["resolution"], "720p")
        self.assertEqual(p3["format"], "WEB-DL")
        self.assertEqual(p3["video_codec"], "x264")
        self.assertEqual(p3["audio"], "AAC 2.0")
        self.assertEqual(p3["group"], "NTb")
        self.assertEqual(p3["container"], "MP4")

        stream = parse_provider_stream({
            "name": "TorrentsDB\n1080p",
            "title": "Guarding.Stars.2026.1080p.WEBRip.10Bit.DDP5.1.x265-NeoNoir.mkv\n👤 665 💾 1.91 GB ⚙️ 1337x",
            "infoHash": "f" * 40,
            "fileIdx": 0,
        })
        self.assertEqual(stream["clean_name"], "Guarding Stars (2026)")
        self.assertEqual(stream["audio"], "DDP 5.1")
        self.assertEqual(stream["video_codec"], "x265")
        self.assertEqual(stream["format"], "WEBRip")

    def test_stream_engine_speed_profile_applies_ultra_fast_settings_and_peer_limits(self):
        from backend.routes.discover import _STREAM_ENGINE_TUNED_AT, _bootstrap_stream_engine

        _STREAM_ENGINE_TUNED_AT.clear()
        calls = []

        class _FakeResp:
            status_code = 200

        class _Client:
            async def post(self, url, json=None, headers=None):
                calls.append((url, json))
                return _FakeResp()

        async def _run():
            await _bootstrap_stream_engine(_Client(), "http://gluetun:11470", "a" * 40)

        asyncio.run(_run())
        settings_call = next((b for u, b in calls if u.endswith("/settings")), None)
        create_call = next((b for u, b in calls if u.endswith("/create")), None)
        self.assertIsNotNone(settings_call)
        self.assertEqual(settings_call["btMaxConnections"], 400)
        self.assertEqual(settings_call["btMinPeersForStable"], 25)
        self.assertGreater(settings_call["btDownloadSpeedSoftLimit"], 10 * 1024 * 1024)
        self.assertGreater(settings_call["btDownloadSpeedHardLimit"], 50 * 1024 * 1024)
        self.assertIsNotNone(create_call)
        self.assertEqual(create_call["peerSearch"]["min"], 80)
        self.assertEqual(create_call["peerSearch"]["max"], 400)
        self.assertGreaterEqual(len(create_call["torrent"]["announce"]), 12)

    def test_torrent_client_helpers_download_lifecycle_and_transfer_controls(self):
        from backend.torrent_client import (
            build_magnet_uri,
            effective_torrent_client_url,
            normalize_torrent_transfer,
            resolve_downloaded_video_file,
        )

        # URL helper & magnet builder
        compose_cfg = Settings(
            _env_file=None,
            TORRENT_CLIENT_URL="http://127.0.0.1:8080",
            GLUETUN_CONTROL_URL="http://gluetun:8000",
        )
        self.assertEqual(effective_torrent_client_url(compose_cfg), "http://gluetun:8080")
        magnet = build_magnet_uri("A" * 40, "Test Movie", ["udp://tracker.opentrackr.org:1337/announce"])
        self.assertIn(f"xt=urn:btih:{'a' * 40}", magnet)
        self.assertIn("dn=Test%20Movie", magnet)
        self.assertIn("tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce", magnet)

        norm_dl = normalize_torrent_transfer({
            "completed": 500 * 1024 * 1024,
            "size": 1000 * 1024 * 1024,
            "dlspeed": 20 * 1024 * 1024,
            "eta": 25,
            "progress": 0.5,
            "num_seeds": 12,
            "num_leechs": 4,
            "state": "downloading",
        })
        self.assertEqual(norm_dl["percentage"], 50.0)
        self.assertEqual(norm_dl["speed_mbs"], 20.0)
        self.assertEqual(norm_dl["peers"], 16)
        self.assertFalse(norm_dl["is_complete"])

        norm_done = normalize_torrent_transfer({
            "completed": 1000,
            "size": 1000,
            "dlspeed": 0,
            "eta": 8640000,
            "progress": 1.0,
            "state": "stalledUP",
        })
        self.assertTrue(norm_done["is_complete"])
        self.assertEqual(norm_done["eta_seconds"], 0)

        # Video resolver picks main video over sample
        job_id = "discover-0123456789abcdef-0"
        job_dir = Path(self.tmp.name) / "qb_storage" / "videos" / job_id / "Release"
        job_dir.mkdir(parents=True, exist_ok=True)
        (job_dir / "sample.mkv").write_bytes(b"SMALL")
        main_vid = job_dir / "Movie.2026.1080p.mkv"
        main_vid.write_bytes(b"MAIN_MOVIE_BYTES_" * 50)
        resolved = resolve_downloaded_video_file(Path(self.tmp.name) / "qb_storage" / "videos", job_id, [], 0)
        self.assertEqual(resolved, main_vid.resolve())

        # Full qBittorrent download + pause + resume + cancel + clear-finished route tests
        q_settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "qb_route_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "qb_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "qb_sprites"),
            TORRENT_CLIENT_URL="http://gluetun:8080",
            REQUIRE_VPN_FOR_DISCOVER=False,
            DISABLE_AUTH=True,
        )
        ih_complete = "f" * 40
        vid_complete = f"discover-{ih_complete[:16]}-0"
        out_dir = q_settings.videos_dir / vid_complete
        out_dir.mkdir(parents=True, exist_ok=True)
        raw_movie = out_dir / "Movie.2026.mkv"
        raw_movie.write_bytes(b"QB_VIDEO_DATA" * 64)

        torrent_state = {"state": "downloading", "paused": False, "deleted": []}

        async def _fake_get_torrents(url, hashes=None, category=None):
            if torrent_state["paused"]:
                return [{"hash": ih_complete, "completed": 400, "size": 800, "progress": 0.5, "state": "pausedDL", "eta": 8640000}]
            return [{"hash": ih_complete, "completed": 832, "size": 832, "dlspeed": 0, "progress": 1.0, "num_seeds": 10, "num_leechs": 2, "state": torrent_state["state"]}]

        async def _fake_pause(url, ih):
            torrent_state["paused"] = True
            return True

        async def _fake_resume(url, ih):
            torrent_state["paused"] = False
            torrent_state["state"] = "downloading"
            return True

        async def _fake_delete(url, ih, delete_files=False):
            torrent_state["deleted"].append((ih, delete_files))
            return True

        async def _fake_extract(repo, app_settings, video_id, dest_path, transfer_entry=None):
            return {"duration": 95.0}

        app = create_app(settings=q_settings, db=self.repo, testing=True)
        with patch("backend.routes.discover.is_torrent_client_available", return_value=True), patch(
            "backend.routes.discover.add_magnet", return_value=True
        ), patch("backend.routes.discover.get_torrents", side_effect=_fake_get_torrents), patch(
            "backend.routes.discover.get_torrent_files", return_value=[{"index": 0, "name": "Movie.2026.mkv"}]
        ), patch("backend.routes.discover.pause_torrent", side_effect=_fake_pause), patch(
            "backend.routes.discover.resume_torrent", side_effect=_fake_resume
        ), patch("backend.routes.discover.delete_torrent", side_effect=_fake_delete), patch(
            "backend.routes.media._extract_and_save_metadata", side_effect=_fake_extract
        ):
            with TestClient(app) as client:
                # 1. Start paused-mode download to test pause/resume/cancel
                torrent_state["state"] = "downloading"
                torrent_state["paused"] = True
                res1 = client.post("/api/discover/download", json={"infohash": ih_complete, "file_idx": 0, "title": "Test QBit"})
                self.assertEqual(res1.status_code, 200)
                self.assertEqual(res1.json()["engine"], "torrent_client")

                p_res = client.post(f"/api/media/transfers/{vid_complete}/pause")
                self.assertEqual(p_res.status_code, 200)
                self.assertTrue(p_res.json()["paused"])

                r_res = client.post(f"/api/media/transfers/{vid_complete}/resume")
                self.assertEqual(r_res.status_code, 200)
                self.assertTrue(r_res.json()["resumed"])

                # Wait for watcher to finalize LOCAL_READY (raw_movie moved to videos_dir/{vid}.mkv)
                for _ in range(60):
                    item = client.get(f"/api/media/{vid_complete}").json()
                    if item.get("status") == "LOCAL_READY":
                        break
                    time.sleep(0.05)
                final_doc = client.get(f"/api/media/{vid_complete}").json()
                self.assertEqual(final_doc["status"], "LOCAL_READY")
                self.assertTrue((q_settings.videos_dir / f"{vid_complete}.mkv").is_file())
                self.assertIn((ih_complete, False), torrent_state["deleted"])

                # Clear finished removes completed card from transfers
                clr = client.post("/api/media/transfers/clear-finished")
                self.assertEqual(clr.status_code, 200)
                self.assertEqual(clr.json()["cleared"], 1)

                # Cancel endpoint works on another failed/active transfer
                ih2 = "1" * 40
                vid2 = f"discover-{ih2[:16]}-0"
                torrent_state["paused"] = True
                client.post("/api/discover/download", json={"infohash": ih2, "file_idx": 0, "title": "Cancel Me"})
                del_res = client.delete(f"/api/media/transfers/{vid2}")
                self.assertEqual(del_res.status_code, 200)
                self.assertTrue(del_res.json()["cancelled"])
                self.assertIn((ih2, True), torrent_state["deleted"])

    def test_torrent_client_restart_recovery_reattaches_orphaned_download(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "rec_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "rec_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "rec_sprites"),
            TORRENT_CLIENT_URL="http://gluetun:8080",
            REQUIRE_VPN_FOR_DISCOVER=False,
            DISABLE_AUTH=True,
        )
        ih_rec = "9" * 40
        vid_rec = f"discover-{ih_rec[:16]}-0"
        orphan_list = [
            {
                "hash": ih_rec,
                "name": "Recovered.Movie.2026.1080p.WEB-DL.mkv",
                "tags": vid_rec,
                "completed": 250 * 1024 * 1024,
                "size": 1000 * 1024 * 1024,
                "dlspeed": 12 * 1024 * 1024,
                "eta": 62,
                "progress": 0.25,
                "num_seeds": 18,
                "num_leechs": 3,
                "state": "downloading",
            }
        ]
        app = create_app(settings=cfg, db=self.repo, testing=True)
        with patch("backend.routes.discover.get_torrents", return_value=orphan_list), patch(
            "backend.routes.discover.delete_torrent", return_value=True
        ):
            with TestClient(app) as client:
                # Simulate empty transfers dict after restart -> GET /transfers/active recovers orphan
                tr = client.get("/api/media/transfers/active").json()["transfers"]
                recovered = next((x for x in tr if x["video_id"] == vid_rec), None)
                self.assertIsNotNone(recovered)
                self.assertEqual(recovered["engine"], "torrent_client")
                self.assertEqual(recovered["percentage"], 25.0)
                self.assertEqual(recovered["peers"], 21)
                self.assertEqual(recovered["speed_mbs"], 12.0)
                # Cancel cleanly so background task exits before tmp cleanup
                client.delete(f"/api/media/transfers/{vid_rec}")

    def test_torrent_client_speed_preferences_file_priority_and_trackers(self):
        import json

        from backend.torrent_client import (
            TORRENT_SPEED_PREFERENCES,
            _TORRENT_CLIENT_TUNED_AT,
            apply_torrent_speed_preferences,
            prioritize_single_video_file,
            select_target_file_index,
        )
        from backend.routes.discover import DEFAULT_PUBLIC_TRACKERS

        _TORRENT_CLIENT_TUNED_AT.clear()
        self.assertGreaterEqual(len(DEFAULT_PUBLIC_TRACKERS), 24)

        start_sh = (Path(__file__).resolve().parents[1] / "start.sh").read_text(encoding="utf-8")
        self.assertIn(r'Session\BTProtocol", "TCP"', start_sh)
        self.assertIn(r'Session\AnnounceToAllTrackers", "true"', start_sh)
        self.assertIn(r'Session\AnnounceToAllTiers", "true"', start_sh)

        # Multi-file season pack selection + fallback to largest non-sample video
        pack_files = [
            {"index": 0, "name": "Show.S01/sample.mkv", "size": 50_000_000},
            {"index": 1, "name": "Show.S01/Show.S01E01.1080p.mkv", "size": 1_500_000_000},
            {"index": 2, "name": "Show.S01/Show.S01E02.1080p.mkv", "size": 1_600_000_000},
            {"index": 3, "name": "Show.S01/readme.nfo", "size": 1200},
        ]
        self.assertEqual(select_target_file_index(pack_files, file_idx=2), 2)
        self.assertEqual(select_target_file_index(pack_files, file_idx=3), 2)

        post_calls = []

        class _Resp:
            def __init__(self, code=200, data=None):
                self.status_code = code
                self._data = data

            def json(self):
                return self._data

        class _Client:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def post(self, url, data=None):
                post_calls.append((url, data))
                return _Resp(200)

            async def get(self, url, params=None):
                return _Resp(200, pack_files)

        async def _run():
            ok_pref = await apply_torrent_speed_preferences("http://gluetun:8080", force=True)
            ok_prio = await prioritize_single_video_file("http://gluetun:8080", "a" * 40, file_idx=2)
            return ok_pref, ok_prio

        with patch("backend.torrent_client.httpx.AsyncClient", _Client):
            ok_pref, ok_prio = asyncio.run(_run())

        self.assertTrue(ok_pref)
        self.assertTrue(ok_prio)
        pref_call = next((d for u, d in post_calls if u.endswith("/api/v2/app/setPreferences")), None)
        self.assertIsNotNone(pref_call)
        parsed_pref = json.loads(pref_call["json"])
        self.assertEqual(parsed_pref["bittorrent_protocol"], 1)
        self.assertTrue(parsed_pref["announce_to_all_trackers"])
        self.assertTrue(parsed_pref["announce_to_all_tiers"])
        self.assertEqual(parsed_pref["max_connec"], TORRENT_SPEED_PREFERENCES["max_connec"])
        self.assertEqual(parsed_pref["up_limit"], 4 * 1024 * 1024)

        prio_calls = [d for u, d in post_calls if u.endswith("/api/v2/torrents/filePrio")]
        self.assertEqual(len(prio_calls), 2)
        self.assertEqual(prio_calls[0], {"hash": "a" * 40, "id": "0|1|3", "priority": "0"})
        self.assertEqual(prio_calls[1], {"hash": "a" * 40, "id": "2", "priority": "7"})

    def test_season_pack_shared_infohash_multiple_episodes_and_selective_cancel(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "pack_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "pack_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "pack_sprites"),
            TORRENT_CLIENT_URL="http://gluetun:8080",
            REQUIRE_VPN_FOR_DISCOVER=False,
            DISABLE_AUTH=True,
        )
        ih_pack = "b" * 40
        vid_ep1 = f"discover-{ih_pack[:16]}-0"
        vid_ep2 = f"discover-{ih_pack[:16]}-1"
        pack_dir = cfg.videos_dir / vid_ep1 / "Blade.Runner.2099.S01"
        pack_dir.mkdir(parents=True, exist_ok=True)
        ep1_path = pack_dir / "S01E01.mkv"
        ep2_path = pack_dir / "S01E02.mkv"
        ep1_path.write_bytes(b"EP1_DATA" * 64)
        ep2_path.write_bytes(b"EP2_DATA" * 64)

        state: Dict[str, Any] = {
            "torrents": {},
            "add_calls": 0,
            "prio_calls": [],
            "skip_calls": [],
            "deleted": [],
            "ep1_prog": 0.5,
            "ep2_prog": 0.2,
        }

        async def _fake_add_magnet(url, magnet, save_path="", tag="", category=""):
            state["add_calls"] += 1
            ih = magnet.split("btih:")[1].split("&")[0].lower()
            state["torrents"][ih] = {
                "hash": ih,
                "save_path": save_path,
                "completed": 500,
                "size": 1000,
                "dlspeed": 1024,
                "progress": 0.5,
                "num_seeds": 10,
                "num_leechs": 1,
                "state": "downloading",
            }
            return True

        async def _fake_get_torrents(url, hashes=None, category=None):
            if hashes:
                t = state["torrents"].get(hashes.lower())
                if not t:
                    return []
                if hashes.lower() == ih_pack:
                    all_done = state["ep1_prog"] >= 1.0 and state["ep2_prog"] >= 1.0
                    t = {
                        **t,
                        "progress": 1.0 if all_done else 0.7,
                        "state": "uploading" if all_done else "downloading",
                    }
                return [t]
            return list(state["torrents"].values())

        async def _fake_get_files(url, ih):
            if ih.lower() == ih_pack:
                return [
                    {
                        "index": 0,
                        "name": "Blade.Runner.2099.S01/S01E01.mkv",
                        "size": ep1_path.stat().st_size,
                        "progress": state["ep1_prog"],
                    },
                    {
                        "index": 1,
                        "name": "Blade.Runner.2099.S01/S01E02.mkv",
                        "size": ep2_path.stat().st_size,
                        "progress": state["ep2_prog"],
                    },
                ]
            return [{"index": 0, "name": "Other.S01E01.mkv", "size": 100, "progress": 0.1}]

        async def _fake_prioritize(url, ih, indices):
            state["prio_calls"].append((ih.lower(), list(indices)))
            return True

        async def _fake_set_prio(url, ih, file_ids, priority):
            state["skip_calls"].append((ih.lower(), list(file_ids), priority))
            return True

        async def _fake_delete(url, ih, delete_files=False):
            state["deleted"].append((ih.lower(), delete_files))
            state["torrents"].pop(ih.lower(), None)
            return True

        async def _fake_extract(repo, app_settings, video_id, dest_path, transfer_entry=None):
            return {"duration": 1800.0}

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with patch("backend.routes.discover.is_torrent_client_available", return_value=True), patch(
            "backend.routes.discover.add_magnet", side_effect=_fake_add_magnet
        ), patch("backend.routes.discover.get_torrents", side_effect=_fake_get_torrents), patch(
            "backend.routes.discover.get_torrent_files", side_effect=_fake_get_files
        ), patch("backend.routes.discover.prioritize_torrent_files", side_effect=_fake_prioritize), patch(
            "backend.routes.discover.set_torrent_file_priority", side_effect=_fake_set_prio
        ), patch("backend.routes.discover.delete_torrent", side_effect=_fake_delete), patch(
            "backend.routes.media._extract_and_save_metadata", side_effect=_fake_extract
        ):
            with TestClient(app) as client:
                r1 = client.post(
                    "/api/discover/download",
                    json={
                        "infohash": ih_pack,
                        "file_idx": 0,
                        "title": "Blade Runner 2099 S01E01",
                        "imdb_id": "tt18224594",
                        "media_type": "series",
                        "series_name": "Blade Runner 2099",
                        "season_number": 1,
                        "episode_number": 1,
                    },
                )
                r2 = client.post(
                    "/api/discover/download",
                    json={
                        "infohash": ih_pack,
                        "file_idx": 1,
                        "title": "Blade Runner 2099 S01E02",
                        "imdb_id": "tt18224594",
                        "media_type": "series",
                        "series_name": "Blade Runner 2099",
                        "season_number": 1,
                        "episode_number": 2,
                    },
                )
                self.assertEqual(r1.status_code, 200)
                self.assertEqual(r2.status_code, 200)
                self.assertEqual(state["add_calls"], 1)
                self.assertTrue(any(idxs == [0, 1] for ih, idxs in state["prio_calls"] if ih == ih_pack))

                # Finish Episode 1 first while Episode 2 is still active -> torrent must NOT be deleted yet
                state["ep1_prog"] = 1.0
                for _ in range(80):
                    doc1 = client.get(f"/api/media/{vid_ep1}").json()
                    if doc1.get("status") == "LOCAL_READY":
                        break
                    time.sleep(0.05)
                self.assertEqual(client.get(f"/api/media/{vid_ep1}").json()["status"], "LOCAL_READY")
                self.assertEqual(state["deleted"], [])

                # Now finish Episode 2 -> both ready, torrent deleted cleanly without deleting files
                state["ep2_prog"] = 1.0
                for _ in range(80):
                    doc2 = client.get(f"/api/media/{vid_ep2}").json()
                    if doc2.get("status") == "LOCAL_READY":
                        break
                    time.sleep(0.05)
                self.assertEqual(client.get(f"/api/media/{vid_ep2}").json()["status"], "LOCAL_READY")
                self.assertTrue((cfg.videos_dir / f"{vid_ep1}.mkv").is_file())
                self.assertTrue((cfg.videos_dir / f"{vid_ep2}.mkv").is_file())
                self.assertIn((ih_pack, False), state["deleted"])

                # Selective cancellation of 1 episode in a 2-episode pack only skips its file priority
                ih_cancel = "c" * 40
                client.post(
                    "/api/discover/download",
                    json={"infohash": ih_cancel, "file_idx": 0, "title": "Pack Ep 1", "season_number": 1, "episode_number": 1},
                )
                client.post(
                    "/api/discover/download",
                    json={"infohash": ih_cancel, "file_idx": 1, "title": "Pack Ep 2", "season_number": 1, "episode_number": 2},
                )
                del_ep1 = client.delete(f"/api/media/transfers/discover-{ih_cancel[:16]}-0")
                self.assertEqual(del_ep1.status_code, 200)
                self.assertIn((ih_cancel, [0], 0), state["skip_calls"])
                self.assertNotIn((ih_cancel, True), state["deleted"])
                # Cancel remaining episode cleans up the torrent
                del_ep2 = client.delete(f"/api/media/transfers/discover-{ih_cancel[:16]}-1")
                self.assertEqual(del_ep2.status_code, 200)
                self.assertIn((ih_cancel, True), state["deleted"])

    def test_download_discover_season_attaches_shared_pack_metadata(self):
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "season_pack_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "season_pack_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "season_pack_sprites"),
            TORRENT_CLIENT_URL="http://gluetun:8080",
            REQUIRE_VPN_FOR_DISCOVER=False,
            DISABLE_AUTH=True,
        )
        ih = "d" * 40
        captured: list = []

        async def _fake_meta(type_, imdb_id, request, _user=None):
            return {
                "episodes": [
                    {"id": "tt11280740:2:1", "season": 2, "episode": 1},
                    {"id": "tt11280740:2:2", "season": 2, "episode": 2},
                ],
                "poster": "https://img.example.com/sev.jpg",
                "network": "Apple TV+",
            }

        async def _fake_streams(request, type="series", id="", addon_url=None, _user=None):
            ep_idx = int(str(id).split(":")[-1]) - 1
            return {
                "streams": [
                    {
                        "infohash": ih,
                        "file_idx": ep_idx,
                        "quality": "1080p",
                        "seeds": 50,
                        "release_title": f"Severance.S02E0{ep_idx + 1}.1080p.mkv",
                    }
                ]
            }

        async def _fake_dl(req, request, _user=None):
            captured.append(req)
            vid = f"discover-{req.infohash[:16]}-{req.file_idx}"
            transfers = getattr(request.app.state, "transfers", None)
            if isinstance(transfers, dict):
                transfers[vid] = {
                    "video_id": vid,
                    "title": req.title,
                    "pack_id": req.pack_id,
                    "pack_title": req.pack_title,
                    "series_name": req.series_name,
                    "season_number": req.season_number,
                    "episode_number": req.episode_number,
                    "status": "DOWNLOADING",
                }
            return {"status": "queued", "already_ready": False, "already_queued": False}

        app = create_app(settings=cfg, db=self.repo, testing=True)
        with patch("backend.routes.discover.get_discover_meta", side_effect=_fake_meta), patch(
            "backend.routes.discover.list_discover_streams", side_effect=_fake_streams
        ), patch("backend.routes.discover.download_discover_stream", side_effect=_fake_dl):
            with TestClient(app) as client:
                r = client.post(
                    "/api/discover/download-season",
                    json={"imdb_id": "tt11280740", "season": 2, "series_name": "Severance"},
                )
                self.assertEqual(r.status_code, 200)
                self.assertEqual(r.json()["queued_count"], 2)
                self.assertEqual(len(captured), 2)
                self.assertEqual({c.pack_id for c in captured}, {"season:tt11280740:s2"})
                self.assertEqual({c.pack_title for c in captured}, {"Severance · Season 2"})
                self.assertEqual({c.episode_number for c in captured}, {1, 2})

    def test_audit_fixes_year_parsing_client_ip_backfill_and_folders(self):
        import asyncio
        from types import SimpleNamespace
        from backend.auth import extract_client_ip
        from backend.media_enrichment import backfill_missing_networks, parse_media_filename
        from backend.torrent_parser import parse_torrent_filename

        # 1. Future/title years like Blade Runner 2099 stay in the title
        parsed_enr = parse_media_filename("Blade.Runner.2099.S01E01.1080p.WEB-DL.mkv")
        self.assertEqual(parsed_enr["clean_title"], "Blade Runner 2099")
        self.assertIsNone(parsed_enr["release_year"])
        parsed_tor = parse_torrent_filename("Blade.Runner.2099.S01E01.1080p.WEB-DL.x265-GROUP.mkv")
        self.assertEqual(parsed_tor["clean_name"], "Blade Runner 2099 S01E01")
        self.assertEqual(parsed_tor["year"], "")

        # 2. extract_client_ip prefers CF-Connecting-IP and non-private X-Forwarded-For over Docker proxy IP
        req_cf = SimpleNamespace(
            headers={"CF-Connecting-IP": "203.0.113.42", "X-Forwarded-For": "172.18.0.7"},
            client=SimpleNamespace(host="172.18.0.7"),
        )
        self.assertEqual(extract_client_ip(req_cf), "203.0.113.42")
        req_xff = SimpleNamespace(
            headers={"X-Forwarded-For": "172.18.0.7, 8.8.8.8"},
            client=SimpleNamespace(host="172.18.0.7"),
        )
        self.assertEqual(extract_client_ip(req_xff), "8.8.8.8")

        # 3. backfill_missing_networks updates un-tagged library items using lookup_streaming_provider
        updated_docs = []

        class _FakeRepo:
            async def list_videos(self, skip=0, limit=250, include_unowned=True):
                return [
                    {"video_id": "v1", "title": "Game of Thrones S01E01", "series_name": "Game of Thrones", "media_type": "series", "imdb_id": "tt0944947", "network": ""},
                    {"video_id": "v2", "title": "You S01E01", "series_name": "You", "media_type": "series", "imdb_id": "tt7335184", "network": "Netflix"},
                ], 2

            async def update_video(self, video_id, patch):
                updated_docs.append((video_id, patch))

        async def _fake_provider(*args, **kwargs):
            return "HBO"

        with patch("backend.media_enrichment.lookup_streaming_provider", side_effect=_fake_provider):
            count = asyncio.run(backfill_missing_networks(_FakeRepo()))
            self.assertEqual(count, 1)
            self.assertEqual(updated_docs, [("v1", {"network": "HBO"})])

        # 4. list_media_folders collapses raw internal discover-* IDs into Downloads
        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "folders_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "folders_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "folders_sprites"),
            DISABLE_AUTH=True,
        )

        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "v-fold-1",
                    "title": "Show E01",
                    "status": "LOCAL_READY",
                    "folder_path": "discover-6c8602d76bddac5f-0",
                    "poster_url": None,
                }
            )
        )
        asyncio.run(
            self.repo.create_video(
                {
                    "video_id": "v-fold-2",
                    "title": "Movie",
                    "status": "LOCAL_READY",
                    "folder_path": "Downloads",
                    "poster_url": "/p.jpg",
                }
            )
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            rf = client.get("/api/media/folders")
            self.assertEqual(rf.status_code, 200)
            folder_paths = [f["path"] for f in rf.json()["folders"]]
            self.assertEqual(folder_paths, ["Downloads"])
            self.assertEqual(rf.json()["folders"][0]["count"], 2)

    def test_google_oauth_pkce_start_callback_and_replay_protection(self):
        import json as _json
        from types import SimpleNamespace
        from urllib.parse import parse_qs, urlparse
        import backend.drive_catalog as drive_catalog

        cfg = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "oauth_storage"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "oauth_ram"),
            SPRITES_DIR=str(Path(self.tmp.name) / "oauth_sprites"),
            DISABLE_AUTH=True,
        )
        app = create_app(settings=cfg, db=self.repo, testing=True)
        with TestClient(app) as client:
            st_before = client.get("/api/sync/oauth/status")
            self.assertEqual(st_before.status_code, 200)
            self.assertFalse(st_before.json()["configured"])

            fake_json = _json.dumps({
                "web": {
                    "client_id": "1234567890-testclient.apps.googleusercontent.com",
                    "client_secret": "GOCSPX-fake-unit-test-secret",
                }
            })
            sv = client.post(
                "/api/sync/oauth/client",
                json={"client_json": fake_json},
                headers={"X-Forwarded-Proto": "https", "X-Forwarded-Host": "app.driveconnector.site"},
            )
            self.assertEqual(sv.status_code, 200)
            self.assertTrue(sv.json()["configured"])
            self.assertEqual(sv.json()["redirect_uri"], "https://app.driveconnector.site/api/sync/oauth/callback")
            self.assertNotIn("GOCSPX-fake-unit-test-secret", sv.text)

            st_req = client.post(
                "/api/sync/oauth/start",
                json={"folder_id": "folder_abc"},
                headers={"X-Forwarded-Proto": "https", "X-Forwarded-Host": "app.driveconnector.site"},
            )
            self.assertEqual(st_req.status_code, 200)
            auth_url = st_req.json()["auth_url"]
            parsed_q = parse_qs(urlparse(auth_url).query)
            self.assertEqual(parsed_q["code_challenge_method"], ["S256"])
            self.assertEqual(parsed_q["access_type"], ["offline"])
            self.assertEqual(parsed_q["prompt"], ["consent"])
            self.assertEqual(parsed_q["scope"], ["https://www.googleapis.com/auth/drive"])
            oauth_state = parsed_q["state"][0]

            class _FakeTokenClient:
                def __init__(self, *args, **kwargs):
                    pass

                async def __aenter__(self):
                    return self

                async def __aexit__(self, *args):
                    return False

                async def post(self, url, data=None):
                    return SimpleNamespace(
                        status_code=200,
                        json=lambda: {
                            "access_token": "ya29.test_access_tok",
                            "refresh_token": "1//0g_test_refresh_tok",
                            "expires_in": 3599,
                            "token_type": "Bearer",
                        },
                    )

            with patch("backend.routes.sync.httpx.AsyncClient", _FakeTokenClient):
                cb = client.get(f"/api/sync/oauth/callback?code=auth_code_1&state={oauth_state}")
                self.assertEqual(cb.status_code, 200)
                self.assertIn("GDRIVE_OAUTH_SUCCESS", cb.text)

            # Reusing the same state must fail with 400 (single-use protection)
            replay = client.get(f"/api/sync/oauth/callback?code=auth_code_1&state={oauth_state}")
            self.assertEqual(replay.status_code, 400)

            import asyncio
            saved_cfg = asyncio.run(drive_catalog.get_drive_config(username="admin"))
            self.assertEqual(saved_cfg.get("auth_type"), "oauth")
            self.assertEqual(saved_cfg.get("folder_id"), "folder_abc")
            tok = _json.loads(saved_cfg["oauth_token"])
            self.assertEqual(tok["token"], "ya29.test_access_tok")
            self.assertEqual(tok["refresh_token"], "1//0g_test_refresh_tok")


if __name__ == "__main__":
    unittest.main()
