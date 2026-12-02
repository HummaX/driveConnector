"""Tests for per-browser client session registration, IP history logging, and Continue Watching isolation."""

import asyncio
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.auth import hash_password
from backend.config import Settings
from backend.database import InMemoryMediaRepository


class ClientSessionAndContinueWatchingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.settings = Settings(
            _env_file=None,
            STORAGE_DIR=str(root / "storage"),
            HLS_RAM_DIR=str(root / "ram"),
            SPRITES_DIR=str(root / "sprites"),
            DISABLE_AUTH=True,
        )
        self.repo = InMemoryMediaRepository()

    def tearDown(self):
        self.tmp.cleanup()

    def test_browser_ip_change_logs_history_and_isolates_continue_watching(self):
        app = create_app(settings=self.settings, db=self.repo, testing=True)
        with TestClient(app) as client:
            # 1. Register Browser A on initial IP
            res_a1 = client.post(
                "/api/client/session",
                headers={
                    "X-Client-Id": "browser-alpha-1111",
                    "X-Forwarded-For": "203.0.113.10",
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0.0.0 Safari/537.36",
                },
                json={"language": "en-US", "timezone": "UTC", "platform": "Win32", "screen": "1920x1080"},
            )
            self.assertEqual(res_a1.status_code, 200)
            a1 = res_a1.json()
            self.assertTrue(a1["is_new_browser"])
            self.assertFalse(a1["ip_updated"])
            self.assertEqual(a1["browser_name"], "Chrome")
            self.assertEqual(a1["os_name"], "Windows")
            self.assertEqual(a1["current_ip"], "203.0.113.10")
            self.assertEqual(len(a1["ip_history"]), 1)

            # 2. Same Browser A reconnects from a new IP -> appended to ip_history & ip_change_log
            res_a2 = client.post(
                "/api/client/session",
                headers={
                    "X-Client-Id": "browser-alpha-1111",
                    "X-Forwarded-For": "198.51.100.77",
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0.0.0 Safari/537.36",
                },
                json={"language": "en-US"},
            )
            self.assertEqual(res_a2.status_code, 200)
            a2 = res_a2.json()
            self.assertFalse(a2["is_new_browser"])
            self.assertTrue(a2["ip_updated"])
            self.assertEqual(a2["current_ip"], "198.51.100.77")
            self.assertEqual(a2["visit_count"], 2)
            recorded_ips = [e["ip"] for e in a2["ip_history"]]
            self.assertEqual(recorded_ips, ["203.0.113.10", "198.51.100.77"])
            self.assertEqual(a2["ip_change_log"][-1]["event"], "ip_changed")
            self.assertEqual(a2["ip_change_log"][-1]["previous_ip"], "203.0.113.10")

            # 3. Register Browser B (Firefox on macOS)
            res_b = client.post(
                "/api/client/session",
                headers={
                    "X-Client-Id": "browser-beta-2222",
                    "X-Forwarded-For": "192.0.2.55",
                    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X) Firefox/131.0",
                },
                json={},
            )
            self.assertEqual(res_b.status_code, 200)
            self.assertEqual(res_b.json()["browser_name"], "Firefox")
            self.assertEqual(res_b.json()["os_name"], "macOS")

            # 4. Save Continue Watching progress ONLY for Browser A
            cw_save = client.post(
                "/api/client/continue-watching",
                headers={"X-Client-Id": "browser-alpha-1111", "X-Forwarded-For": "198.51.100.77"},
                json={
                    "item_id": "vid-100",
                    "title": "Demo Movie",
                    "source_type": "library",
                    "position_seconds": 145.0,
                    "duration_seconds": 1200.0,
                },
            )
            self.assertEqual(cw_save.status_code, 200)
            self.assertEqual(cw_save.json()["count"], 1)

            # Browser A sees its Continue Watching item; Browser B sees none
            cw_a = client.get("/api/client/continue-watching", headers={"X-Client-Id": "browser-alpha-1111"}).json()
            cw_b = client.get("/api/client/continue-watching", headers={"X-Client-Id": "browser-beta-2222"}).json()
            self.assertEqual(cw_a["count"], 1)
            self.assertEqual(cw_a["items"][0]["item_id"], "vid-100")
            self.assertEqual(cw_b["count"], 0)
            self.assertEqual(cw_b["items"], [])

            # Sessions list shows both browser profiles
            sessions = client.get("/api/client/sessions").json()
            self.assertEqual(sessions["count"], 2)

            # Remove item from Browser A
            del_res = client.delete(
                "/api/client/continue-watching/vid-100",
                headers={"X-Client-Id": "browser-alpha-1111"},
            )
            self.assertEqual(del_res.status_code, 200)
            self.assertTrue(del_res.json()["removed"])
            self.assertEqual(del_res.json()["items"], [])

    def test_client_session_routes_require_auth_when_enabled(self):
        strict = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "strict_s"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "strict_r"),
            SPRITES_DIR=str(Path(self.tmp.name) / "strict_sp"),
            DISABLE_AUTH=False,
        )
        app = create_app(settings=strict, db=self.repo, testing=True)
        with TestClient(app) as client:
            self.assertEqual(client.post("/api/client/session", json={}).status_code, 401)
            self.assertEqual(client.get("/api/client/sessions").status_code, 401)
            self.assertEqual(client.get("/api/client/continue-watching").status_code, 401)

    def test_authenticated_scoped_client_ids_persist_in_index(self):
        strict = Settings(
            _env_file=None,
            STORAGE_DIR=str(Path(self.tmp.name) / "auth_idx_s"),
            HLS_RAM_DIR=str(Path(self.tmp.name) / "auth_idx_r"),
            SPRITES_DIR=str(Path(self.tmp.name) / "auth_idx_sp"),
            DISABLE_AUTH=False,
        )
        asyncio.run(
            self.repo.save_user(
                {"username": "admin", "password_hash": hash_password("secret123"), "role": "admin"}
            )
        )
        app = create_app(settings=strict, db=self.repo, testing=True)
        with TestClient(app) as client:
            adm_tok = client.post(
                "/api/auth/token", json={"username": "admin", "password": "secret123"}
            ).json()["access_token"]
            u1_tok = client.post(
                "/api/auth/register", json={"username": "alice_user", "password": "secret123"}
            ).json()["access_token"]
            u2_tok = client.post(
                "/api/auth/register", json={"username": "bob_user", "password": "secret123"}
            ).json()["access_token"]

            r1 = client.post(
                "/api/client/session",
                headers={"Authorization": f"Bearer {u1_tok}", "X-Client-Id": "web-device-1111"},
                json={},
            )
            r2 = client.post(
                "/api/client/session",
                headers={"Authorization": f"Bearer {u2_tok}", "X-Client-Id": "web-device-2222"},
                json={},
            )
            self.assertEqual(r1.status_code, 200)
            self.assertEqual(r2.status_code, 200)

            all_sess = client.get(
                "/api/client/sessions",
                headers={"Authorization": f"Bearer {adm_tok}"},
            ).json()
            ids = [s["client_id"] for s in all_sess["sessions"]]
            self.assertIn("alice_user:web-device-1111", ids)
            self.assertIn("bob_user:web-device-2222", ids)
            self.assertEqual(all_sess["count"], 2)


if __name__ == "__main__":
    unittest.main()
