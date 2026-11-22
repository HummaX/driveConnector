"""Automated verification for /api/media catalog routes, pagination, and deletion."""

import unittest

from tests.fixtures import get_test_client


class ApiMediaTests(unittest.TestCase):
    def setUp(self):
        sample_videos = [
            {
                "video_id": "test-vid-1",
                "title": "Planet Earth Episode 1",
                "file_size_bytes": 1000000,
                "status": "REMOTE_ONLY",
                "drive_file_id": "drive-file-1",
            },
            {
                "video_id": "test-vid-2",
                "title": "Cosmos Space Odyssey",
                "file_size_bytes": 2000000,
                "status": "LOCAL_READY",
                "local_path": "./storage_test/videos/test-vid-2.mp4",
            },
            {
                "video_id": "test-vid-3",
                "title": "Planet Earth Episode 2",
                "file_size_bytes": 1500000,
                "status": "REMOTE_ONLY",
                "drive_file_id": "drive-file-3",
            },
        ]
        self.client, self.repo, _, _ = get_test_client(initial_videos=sample_videos)

    def tearDown(self):
        self.client.close()

    def test_list_media_default_pagination(self):
        response = self.client.get("/api/media")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertEqual(data.get("page"), 1)
        self.assertEqual(data.get("total"), 3)
        self.assertEqual(len(data.get("items", [])), 3)

    def test_list_media_status_filter(self):
        response = self.client.get("/api/media?status=LOCAL_READY")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertEqual(data.get("total"), 1)
        items = data.get("items", [])
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["video_id"], "test-vid-2")

    def test_list_media_search_query(self):
        response = self.client.get("/api/media?search=Planet")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertEqual(data.get("total"), 2)
        titles = [i["title"] for i in data["items"]]
        self.assertTrue(all("Planet Earth" in t for t in titles))

    def test_get_media_detail_success(self):
        response = self.client.get("/api/media/test-vid-1")
        self.assertEqual(response.status_code, 200)

        data = response.json()
        self.assertEqual(data.get("video_id"), "test-vid-1")
        self.assertEqual(data.get("title"), "Planet Earth Episode 1")
        self.assertEqual(data.get("status"), "REMOTE_ONLY")

    def test_get_media_detail_not_found_returns_404(self):
        response = self.client.get("/api/media/nonexistent-id")
        self.assertEqual(response.status_code, 404)

    def test_get_media_detail_invalid_id_returns_400(self):
        response = self.client.get("/api/media/invalid..traversal..id")
        self.assertEqual(response.status_code, 400)

    def test_delete_media_removes_from_catalog(self):
        del_res = self.client.delete("/api/media/test-vid-1")
        self.assertEqual(del_res.status_code, 200)
        self.assertTrue(del_res.json().get("deleted"))

        # Verify subsequent GET returns 404
        get_res = self.client.get("/api/media/test-vid-1")
        self.assertEqual(get_res.status_code, 404)

    def test_delete_nonexistent_media_returns_404(self):
        del_res = self.client.delete("/api/media/nonexistent-id")
        self.assertEqual(del_res.status_code, 404)


if __name__ == "__main__":
    unittest.main()
