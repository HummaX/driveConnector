"""Unit and integration tests for Redis worker queue, broker, and SSE streaming live updates."""

import asyncio
from pathlib import Path
import unittest

import yaml

from backend.auth import hash_password, rate_limiter
from backend.redis_queue import TransferJobBroker
from tests.fixtures import get_test_client


class RedisQueueAndSSETests(unittest.TestCase):
    def setUp(self):
        self.client, self.repo, _, _ = get_test_client()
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
        token_resp = self.client.post(
            "/api/auth/token",
            json={"username": "admin", "password": "admin_test_password"},
        )
        self.assertEqual(token_resp.status_code, 200)
        self.token = token_resp.json()["access_token"]
        self.client.headers["Authorization"] = f"Bearer {self.token}"

    def tearDown(self):
        self.client.close()

    def test_broker_memory_fallback_and_progress_flow(self):
        transfers = {}
        broker = TransferJobBroker(redis_url="", transfers_mirror=transfers, local_concurrency=2)
        asyncio.run(broker.connect())

        # Set progress
        asyncio.run(
            broker.set_transfer(
                "job-101",
                {
                    "id": "job-101",
                    "status": "processing",
                    "progress": 45.0,
                    "filename": "movie.mp4",
                },
            )
        )
        self.assertIn("job-101", transfers)
        self.assertEqual(transfers["job-101"]["progress"], 45.0)

        snapshot = asyncio.run(broker.list_transfers())
        self.assertTrue(any(t.get("id") == "job-101" for t in snapshot))

        # Clear finished
        asyncio.run(
            broker.set_transfer(
                "job-101",
                {
                    "id": "job-101",
                    "status": "completed",
                    "progress": 100.0,
                    "filename": "movie.mp4",
                    "username": "admin",
                },
            )
        )
        cleared_count, _ = asyncio.run(broker.clear_finished(username="admin", is_admin=True))
        self.assertEqual(cleared_count, 1)
        self.assertNotIn("job-101", transfers)

        asyncio.run(broker.close())

    def test_sse_transfers_stream_endpoint_returns_snapshot(self):
        # Using once=1 to verify initial SSE frame and content-type without infinite blocking
        resp = self.client.get("/api/media/transfers/stream?once=1")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("text/event-stream", resp.headers.get("content-type", ""))
        self.assertIn("event: snapshot", resp.text)
        self.assertIn("data: ", resp.text)

    def test_health_endpoint_reports_queue_mode(self):
        resp = self.client.get("/api/health")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("queue", data)
        self.assertIn("backend", data["queue"])
        self.assertIn("redis_connected", data["queue"])

    def test_docker_compose_includes_redis_and_worker(self):
        compose_path = Path(__file__).resolve().parents[1] / "docker-compose.yml"
        self.assertTrue(compose_path.is_file())
        with open(compose_path, "r", encoding="utf-8") as f:
            cfg = yaml.safe_load(f)
        services = cfg.get("services", {})
        self.assertIn("redis", services)
        self.assertIn("redis-worker", services)
        env_list = services["backend"]["environment"]
        self.assertTrue(any("REDIS_URL" in item for item in env_list))


if __name__ == "__main__":
    unittest.main()
