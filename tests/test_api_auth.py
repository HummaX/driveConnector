"""Automated verification for /api/auth endpoints, token lifecycle, and brute-force defenses."""

import asyncio
import unittest

from backend.auth import hash_password, rate_limiter
from tests.fixtures import get_test_client


class ApiAuthTests(unittest.TestCase):
    def setUp(self):
        self.client, self.repo, _, _ = get_test_client()
        # Seed an admin user
        asyncio.run(
            self.repo.save_user({
                "username": "admin",
                "password_hash": hash_password("admin_test_password"),
                "role": "admin",
                "created_at": "2026-11-22T10:00:00Z",
            })
        )
        rate_limiter.reset("testclient")
        rate_limiter.reset("127.0.0.1")

    def tearDown(self):
        self.client.close()

    def test_successful_login_returns_jwt_token_and_cookie(self):
        payload = {"username": "admin", "password": "admin_test_password"}
        response = self.client.post("/api/auth/token", json=payload)
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertIn("access_token", data)
        self.assertEqual(data.get("token_type"), "bearer")
        self.assertGreater(data.get("expires_in", 0), 0)

        # Verify access_token cookie was set
        self.assertIn("access_token", response.cookies)

    def test_login_with_incorrect_password_fails_401(self):
        payload = {"username": "admin", "password": "wrong_password"}
        response = self.client.post("/api/auth/token", json=payload)
        self.assertEqual(response.status_code, 401)
        self.assertIn("Incorrect username or password", response.json().get("detail", ""))

    def test_login_with_nonexistent_user_fails_401(self):
        payload = {"username": "nobody", "password": "any_password"}
        response = self.client.post("/api/auth/token", json=payload)
        self.assertEqual(response.status_code, 401)

    def test_missing_credentials_returns_400(self):
        response = self.client.post("/api/auth/token", json={"username": ""})
        self.assertEqual(response.status_code, 400)

    def test_rate_limiter_blocks_brute_force_after_max_attempts(self):
        client_ip = "192.168.100.5"
        limiter = rate_limiter
        limiter.reset(client_ip)

        for _ in range(10):
            limiter.record_attempt(client_ip)

        self.assertFalse(limiter.is_allowed(client_ip))

    def test_read_users_me_with_valid_bearer_token(self):
        # 1. Login
        login_res = self.client.post(
            "/api/auth/token",
            json={"username": "admin", "password": "admin_test_password"},
        )
        token = login_res.json()["access_token"]

        # 2. Query /api/auth/me
        headers = {"Authorization": f"Bearer {token}"}
        me_res = self.client.get("/api/auth/me", headers=headers)
        self.assertEqual(me_res.status_code, 200)

        data = me_res.json()
        self.assertEqual(data.get("username"), "admin")
        self.assertEqual(data.get("role"), "admin")

    def test_read_users_me_without_token_fails_401(self):
        # Client without authorization header or cookie
        client, _, _, _ = get_test_client()
        me_res = client.get("/api/auth/me")
        self.assertEqual(me_res.status_code, 401)
        client.close()

    def test_read_users_me_with_tampered_token_fails_401(self):
        headers = {"Authorization": "Bearer invalid.jwt.token"}
        me_res = self.client.get("/api/auth/me", headers=headers)
        self.assertEqual(me_res.status_code, 401)

    def test_register_logout_status_and_multi_user_isolation(self):
        from backend.database import VideoModel

        status_res = self.client.get("/api/auth/status")
        self.assertEqual(status_res.status_code, 200)
        self.assertTrue(status_res.json()["auth_required"])

        # Reject invalid username or short password
        self.assertEqual(
            self.client.post("/api/auth/register", json={"username": "a", "password": "secret123"}).status_code,
            400,
        )
        self.assertEqual(
            self.client.post("/api/auth/register", json={"username": "alice", "password": "123"}).status_code,
            400,
        )

        # Register Alice & Bob
        alice_reg = self.client.post(
            "/api/auth/register",
            json={"username": "alice", "password": "alice_password", "display_name": "Alice"},
        )
        self.assertEqual(alice_reg.status_code, 200)
        self.assertEqual(alice_reg.json()["role"], "user")
        self.assertEqual(alice_reg.json()["display_name"], "Alice")
        alice_hdrs = {"Authorization": f"Bearer {alice_reg.json()['access_token']}"}

        # Duplicate registration rejected with 409
        dup = self.client.post(
            "/api/auth/register",
            json={"username": "alice", "password": "alice_password"},
        )
        self.assertEqual(dup.status_code, 409)

        bob_reg = self.client.post(
            "/api/auth/register",
            json={"username": "bob", "password": "bob_password"},
        )
        self.assertEqual(bob_reg.status_code, 200)
        bob_hdrs = {"Authorization": f"Bearer {bob_reg.json()['access_token']}"}

        # Seed one video owned by Bob
        asyncio.run(
            self.repo.create_video(
                VideoModel(
                    video_id="bob-priv-1",
                    title="Bob Private Clip",
                    source="LOCAL",
                    status="LOCAL_READY",
                    owner_username="bob",
                ).model_dump()
            )
        )

        # Alice cannot see, fetch, or delete Bob's video
        self.assertEqual(self.client.get("/api/media", headers=alice_hdrs).json()["total"], 0)
        self.assertEqual(self.client.get("/api/media/bob-priv-1", headers=alice_hdrs).status_code, 404)
        self.assertEqual(self.client.delete("/api/media/bob-priv-1", headers=alice_hdrs).status_code, 404)

        # Bob sees his own video
        self.assertEqual(self.client.get("/api/media", headers=bob_hdrs).json()["total"], 1)
        self.assertEqual(self.client.get("/api/media/bob-priv-1", headers=bob_hdrs).status_code, 200)

        # Playlists & Drive configs are isolated per user
        self.client.post("/api/playlists", json={"name": "Alice List"}, headers=alice_hdrs)
        self.assertEqual(len(self.client.get("/api/playlists", headers=bob_hdrs).json()["playlists"]), 0)
        self.assertEqual(len(self.client.get("/api/playlists", headers=alice_hdrs).json()["playlists"]), 1)

        self.client.post(
            "/api/sync/config",
            json={"auth_type": "api_key", "api_key": "AIzaAliceOnlyKey"},
            headers=alice_hdrs,
        )
        self.assertFalse(self.client.get("/api/sync/config", headers=bob_hdrs).json()["configured"])
        self.assertTrue(self.client.get("/api/sync/config", headers=alice_hdrs).json()["configured"])

        # Non-admin Alice is blocked (403) from admin-only endpoints
        self.assertEqual(self.client.get("/api/client/sessions", headers=alice_hdrs).status_code, 403)
        self.assertEqual(self.client.get("/api/health/storage-breakdown", headers=alice_hdrs).status_code, 403)
        self.assertEqual(self.client.get("/api/vpn/wireguard", headers=alice_hdrs).status_code, 403)
        self.assertEqual(self.client.post("/api/media/scan-local", headers=alice_hdrs).status_code, 403)

        # Logout clears cookie
        out = self.client.post("/api/auth/logout", headers=alice_hdrs)
        self.assertEqual(out.status_code, 200)
        self.assertTrue(out.json()["logged_out"])

    def test_admin_can_view_and_manage_user_movies_and_transfers(self):
        from pathlib import Path
        from backend.database import VideoModel
        from backend.app import create_app
        from fastapi.testclient import TestClient
        import tempfile
        from backend.config import Settings
        from backend.database import InMemoryMediaRepository

        with tempfile.TemporaryDirectory() as tmpdir:
            cfg = Settings(STORAGE_ROOT=tmpdir, JWT_SECRET="unit-test-secret-key-at-least-32-chars", DISABLE_AUTH=False)
            repo = InMemoryMediaRepository()
            app = create_app(settings=cfg, db=repo, testing=True)
            with TestClient(app) as client:
                asyncio.run(
                    repo.save_user({
                        "username": "admin",
                        "password_hash": hash_password("admin_test_pw"),
                        "role": "admin",
                    })
                )
                alice_reg = client.post(
                    "/api/auth/register",
                    json={"username": "alice", "password": "alice_password", "display_name": "Alice"},
                )
                self.assertEqual(alice_reg.status_code, 200)
                alice_hdrs = {"Authorization": f"Bearer {alice_reg.json()['access_token']}"}

                bob_reg = client.post(
                    "/api/auth/register",
                    json={"username": "bob", "password": "bob_password"},
                )
                self.assertEqual(bob_reg.status_code, 200)
                bob_hdrs = {"Authorization": f"Bearer {bob_reg.json()['access_token']}"}

                admin_login = client.post(
                    "/api/auth/token",
                    json={"username": "admin", "password": "admin_test_pw"},
                )
                self.assertEqual(admin_login.status_code, 200)
                admin_hdrs = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

                alice_file = Path(cfg.videos_dir) / "alice-vid-1.mp4"
                alice_file.write_bytes(b"ALICE-VIDEO-DATA-123456")
                bob_file = Path(cfg.videos_dir) / "bob-vid-1.mp4"
                bob_file.write_bytes(b"BOB-VIDEO-DATA-654321")
                poster_dir = Path(cfg.metadata_dir) / "alice-vid-1"
                poster_dir.mkdir(parents=True, exist_ok=True)
                (poster_dir / "poster.jpg").write_bytes(b"\xff\xd8\xff\xe0POSTER")

                asyncio.run(
                    repo.create_video(
                        VideoModel(
                            video_id="alice-vid-1",
                            title="Alice Movie",
                            source="UPLOAD",
                            status="LOCAL_READY",
                            local_path=str(alice_file),
                            poster_url="/metadata/alice-vid-1/poster.jpg",
                            file_size_bytes=alice_file.stat().st_size,
                            owner_username="alice",
                        ).model_dump()
                    )
                )
                asyncio.run(
                    repo.create_video(
                        VideoModel(
                            video_id="bob-vid-1",
                            title="Bob Movie",
                            source="LOCAL",
                            status="LOCAL_READY",
                            local_path=str(bob_file),
                            file_size_bytes=bob_file.stat().st_size,
                            owner_username="bob",
                        ).model_dump()
                    )
                )

                # Inject an active transfer owned by alice
                app.state.transfers["alice-task-1"] = {
                    "video_id": "alice-task-1",
                    "owner_username": "alice",
                    "title": "Alice Upload Task",
                    "source": "UPLOAD",
                    "status": "DOWNLOADING",
                    "stage": "Uploading",
                    "percentage": 50.0,
                }

                # Admin sees BOTH alice and bob movies, can filter by ?owner=alice, inspect poster, and download
                all_media = client.get("/api/media", headers=admin_hdrs)
                self.assertEqual(all_media.status_code, 200)
                self.assertEqual(all_media.json()["total"], 2)

                alice_only = client.get("/api/media?owner=alice", headers=admin_hdrs)
                self.assertEqual(alice_only.status_code, 200)
                self.assertEqual(alice_only.json()["total"], 1)
                self.assertEqual(alice_only.json()["items"][0]["owner_username"], "alice")

                self.assertEqual(client.get("/api/media/alice-vid-1", headers=admin_hdrs).status_code, 200)
                self.assertEqual(client.get("/metadata/alice-vid-1/poster.jpg", headers=admin_hdrs).status_code, 200)
                dl = client.get("/api/media/alice-vid-1/stream?download=1", headers=admin_hdrs)
                self.assertEqual(dl.status_code, 200)
                self.assertEqual(dl.content, b"ALICE-VIDEO-DATA-123456")

                # Admin sees alice's transfer and can manage it
                admin_tr = client.get("/api/media/transfers/active", headers=admin_hdrs)
                self.assertEqual(admin_tr.status_code, 200)
                self.assertEqual(len(admin_tr.json()["transfers"]), 1)
                self.assertEqual(admin_tr.json()["transfers"][0]["owner_username"], "alice")

                # Non-admin bob still cannot see alice's video, metadata, or transfers
                self.assertEqual(client.get("/api/media", headers=bob_hdrs).json()["total"], 1)
                self.assertEqual(client.get("/api/media/alice-vid-1", headers=bob_hdrs).status_code, 404)
                self.assertEqual(client.get("/metadata/alice-vid-1/poster.jpg", headers=bob_hdrs).status_code, 404)
                self.assertEqual(len(client.get("/api/media/transfers/active", headers=bob_hdrs).json()["transfers"]), 0)
                self.assertEqual(len(client.get("/api/media/transfers/active", headers=alice_hdrs).json()["transfers"]), 1)

    def test_admin_user_role_management_and_viewer_enforcement(self):
        admin_login = self.client.post(
            "/api/auth/token",
            json={"username": "admin", "password": "admin_test_password"},
        )
        self.assertEqual(admin_login.status_code, 200)
        admin_hdrs = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

        # Admin creates member and viewer users
        r_member = self.client.post(
            "/api/auth/admin/users",
            headers=admin_hdrs,
            json={"username": "alice", "password": "alice_password", "display_name": "Alice", "role": "member"},
        )
        self.assertEqual(r_member.status_code, 200)
        self.assertEqual(r_member.json()["role"], "member")
        self.assertNotIn("password_hash", r_member.json())

        r_viewer = self.client.post(
            "/api/auth/admin/users",
            headers=admin_hdrs,
            json={"username": "bob", "password": "bob_password", "role": "viewer"},
        )
        self.assertEqual(r_viewer.status_code, 200)
        self.assertEqual(r_viewer.json()["role"], "viewer")

        # List all users
        listed = self.client.get("/api/auth/admin/users", headers=admin_hdrs)
        self.assertEqual(listed.status_code, 200)
        usernames = [u["username"] for u in listed.json()["users"]]
        self.assertEqual(usernames, ["admin", "alice", "bob"])

        # Non-admin cannot access admin users endpoints
        alice_token = self.client.post("/api/auth/token", json={"username": "alice", "password": "alice_password"}).json()["access_token"]
        self.assertEqual(
            self.client.get("/api/auth/admin/users", headers={"Authorization": f"Bearer {alice_token}"}).status_code,
            403,
        )

        # Viewer role can read media but cannot upload or ingest URLs
        bob_token = self.client.post("/api/auth/token", json={"username": "bob", "password": "bob_password"}).json()["access_token"]
        bob_hdrs = {"Authorization": f"Bearer {bob_token}"}
        self.assertEqual(self.client.get("/api/media", headers=bob_hdrs).status_code, 200)
        self.assertEqual(
            self.client.post("/api/media/upload", headers=bob_hdrs, files={"file": ("x.mp4", b"123", "video/mp4")}).status_code,
            403,
        )
        self.assertEqual(
            self.client.post("/api/media/ingest-url", headers=bob_hdrs, json={"url": "https://example.com/a.mp4"}).status_code,
            403,
        )

        # Disable bob -> login & active token rejected with 403
        dis = self.client.patch("/api/auth/admin/users/bob", headers=admin_hdrs, json={"disabled": True})
        self.assertEqual(dis.status_code, 200)
        self.assertTrue(dis.json()["disabled"])
        self.assertEqual(self.client.post("/api/auth/token", json={"username": "bob", "password": "bob_password"}).status_code, 403)
        self.assertEqual(self.client.get("/api/auth/me", headers=bob_hdrs).status_code, 403)

        # Guards: cannot delete self or demote last active admin
        self.assertEqual(self.client.delete("/api/auth/admin/users/admin", headers=admin_hdrs).status_code, 400)
        self.assertEqual(self.client.patch("/api/auth/admin/users/admin", headers=admin_hdrs, json={"role": "viewer"}).status_code, 400)

        # Delete bob cleanly
        deleted = self.client.delete("/api/auth/admin/users/bob", headers=admin_hdrs)
        self.assertEqual(deleted.status_code, 200)
        self.assertTrue(deleted.json()["deleted"])

    def test_web_login_code_generate_verify_and_policy_toggle(self):
        import tempfile
        from fastapi.testclient import TestClient
        from backend.app import create_app
        from backend.config import Settings
        from backend.database import InMemoryMediaRepository

        rate_limiter.reset("webcode:testclient")
        rate_limiter.reset("webcode:127.0.0.1")

        with tempfile.TemporaryDirectory() as tmp:
            cfg = Settings(
                STORAGE_DIR=tmp,
                DISABLE_AUTH=True,
                REQUIRE_WEB_CODE=False,
                ADMIN_USERNAME="admin",
                ADMIN_DEFAULT_PASSWORD="admin_password_123",
            )
            repo = InMemoryMediaRepository()
            asyncio.run(repo.save_user({
                "username": "admin",
                "password_hash": hash_password("admin_password_123"),
                "role": "admin",
            }))
            asyncio.run(repo.save_user({
                "username": "alice",
                "display_name": "Alice Mobile",
                "password_hash": hash_password("alice_pass_123"),
                "role": "member",
            }))
            app = create_app(settings=cfg, db=repo, testing=True)
            with TestClient(app) as client:
                # /api/auth/me?strict=1 must require a real session even with DISABLE_AUTH=True
                self.assertEqual(client.get("/api/auth/me?strict=1").status_code, 401)

                # Mobile app signs in as alice and generates a 6-digit code
                mob_login = client.post("/api/auth/token", json={"username": "alice", "password": "alice_pass_123"})
                self.assertEqual(mob_login.status_code, 200)
                mob_hdrs = {"Authorization": f"Bearer {mob_login.json()['access_token']}"}

                gen = client.post("/api/auth/web-code/generate", headers=mob_hdrs)
                self.assertEqual(gen.status_code, 200)
                code = gen.json()["code"]
                self.assertRegex(code, r"^\d{6}$")

                # Browser enters 6-digit code and receives session + cookies
                ver = client.post("/api/auth/web-code/verify", json={"code": code})
                self.assertEqual(ver.status_code, 200)
                self.assertEqual(ver.json()["username"], "alice")
                self.assertEqual(ver.json()["role"], "member")
                self.assertIn("access_token", ver.cookies)

                # Replaying same single-use code or invalid code fails 401
                self.assertEqual(client.post("/api/auth/web-code/verify", json={"code": code}).status_code, 401)
                self.assertEqual(client.post("/api/auth/web-code/verify", json={"code": "000000"}).status_code, 401)

                # Non-admin alice cookie cannot toggle policy (403); admin Bearer toggles Website App-Code Gate ON
                self.assertEqual(client.post("/api/auth/admin/policy", json={"web_code_required": True}).status_code, 403)
                adm_login = client.post("/api/auth/token", json={"username": "admin", "password": "admin_password_123"})
                self.assertEqual(adm_login.status_code, 200)
                adm_hdrs = {"Authorization": f"Bearer {adm_login.json()['access_token']}"}
                pol = client.post("/api/auth/admin/policy", headers=adm_hdrs, json={"web_code_required": True})
                self.assertEqual(pol.status_code, 200)
                self.assertTrue(pol.json()["web_code_required"])
                st = client.get("/api/auth/status")
                self.assertEqual(st.status_code, 200)
                self.assertTrue(st.json()["web_code_required"])


if __name__ == "__main__":
    unittest.main()
