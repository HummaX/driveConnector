"""Automated unit and integration tests for Google Drive mock ingestion and storage."""

import asyncio
from pathlib import Path
import unittest

from backend.drive_catalog import extract_drive_id, mask_api_key, sync_drive_catalog
from backend.providers.gdrive import GoogleDriveProvider
from backend.providers.mock import MockStorageProvider
from tests.fixtures import MockDriveService, get_test_client


class DriveMockTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.mock_drive = MockDriveService()
        self.client, self.repo, self.mock_storage, _ = get_test_client()

    def test_extract_drive_id_various_formats(self):
        cases = [
            ("1fK29xABCDEF", "1fK29xABCDEF"),
            ("https://drive.google.com/drive/folders/1fK29xABCDEF", "1fK29xABCDEF"),
            ("https://drive.google.com/drive/u/0/folders/1fK29xABCDEF", "1fK29xABCDEF"),
            ("https://drive.google.com/open?id=1fK29xABCDEF", "1fK29xABCDEF"),
            ("https://drive.google.com/file/d/1fK29xABCDEF/view", "1fK29xABCDEF"),
            ("https://drive.google.com/drive/my-drive", "root"),
            ("", None),
            (None, None),
            ("https://invalid-non-drive-domain.com/path", None),
        ]
        for raw, expected in cases:
            with self.subTest(raw=raw):
                self.assertEqual(extract_drive_id(raw), expected)

    def test_mask_api_key(self):
        self.assertEqual(mask_api_key("AIzaSyA1B2C3D4E5F6G7H8"), "AIzaSy...G7H8")
        self.assertEqual(mask_api_key("short"), "****")
        self.assertIsNone(mask_api_key(None))

    async def test_drive_catalog_sync_with_mock_service(self):
        result = await sync_drive_catalog(
            folder_id="mock_folder",
            service_override=self.mock_drive,
            repo_override=self.repo,
        )
        self.assertEqual(result.get("status"), "success")
        self.assertEqual(result.get("total_cataloged"), 2)

        items, total = await self.repo.list_videos()
        self.assertEqual(total, 2)
        item1 = next(i for i in items if i["drive_file_id"] == "mock-drive-vid-1")
        self.assertEqual(item1["title"], "Test Video 1.mp4")
        self.assertEqual(item1["status"], "REMOTE_ONLY")

    async def test_mock_storage_provider_read_range(self):
        data = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        self.mock_storage.add_file("mock-f1", data)

        meta = await self.mock_storage.get_metadata("mock-f1")
        self.assertEqual(meta.size, len(data))

        # Read range [5, 15]
        chunks = []
        async for chunk in self.mock_storage.read_range("mock-f1", 5, 15):
            chunks.append(chunk)

        result = b"".join(chunks)
        self.assertEqual(result, data[5:16])

    async def test_mock_storage_provider_download_file(self):
        data = b"SAMPLE-PAYLOAD-FOR-DOWNLOAD-TEST"
        self.mock_storage.add_file("mock-dl", data)

        tmp_dest = Path("./storage_test/downloaded_test.bin")
        try:
            bytes_written = await self.mock_storage.download_file("mock-dl", tmp_dest)
            self.assertEqual(bytes_written, len(data))
            self.assertEqual(tmp_dest.read_bytes(), data)
        finally:
            if tmp_dest.exists():
                tmp_dest.unlink()

    async def test_gdrive_provider_with_mock_service(self):
        provider = GoogleDriveProvider(drive_service=self.mock_drive)
        status = await provider.test_connection()
        self.assertTrue(status.connected)

        meta = await provider.get_metadata("mock-drive-vid-1")
        self.assertEqual(meta.id, "mock-drive-vid-1")
        self.assertEqual(meta.name, "Test Video 1.mp4")


if __name__ == "__main__":
    unittest.main()
