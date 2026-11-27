"""Automated contract verification for /api/health endpoint."""

import unittest

from tests.fixtures import get_test_client


class ApiHealthTests(unittest.TestCase):
    def setUp(self):
        self.client, self.repo, _, _ = get_test_client()

    def tearDown(self):
        self.client.close()

    def test_health_check_returns_ok_and_metadata(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertEqual(data.get("status"), "healthy")
        self.assertEqual(data.get("version"), "2.1.0")
        self.assertIn("uptime_seconds", data)
        self.assertGreaterEqual(data["uptime_seconds"], 0.0)
        self.assertEqual(data.get("database"), "connected")

        # Storage capacity verification
        self.assertIn("storage", data)
        storage = data["storage"]
        self.assertIn("total_bytes", storage)
        self.assertIn("free_bytes", storage)
        self.assertIn("percent_free", storage)

        # Build / GitHub metadata verification
        self.assertIn("build", data)
        build = data["build"]
        self.assertEqual(build.get("repo_name"), "HummaX/driveConnector")
        self.assertIn("github.com/HummaX/driveConnector", build.get("repo_url", ""))
        self.assertTrue(build.get("git_commit"))
        self.assertTrue(build.get("last_updated"))

    def test_health_check_allows_head_method(self):
        response = self.client.head("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b"")


if __name__ == "__main__":
    unittest.main()
