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


if __name__ == "__main__":
    unittest.main()
