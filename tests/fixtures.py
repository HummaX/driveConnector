"""Test fixtures, pure-Python in-memory Mongo database, and Mock Google Drive service."""

import asyncio
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
import uuid

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import Settings
from backend.database import InMemoryMediaRepository
from backend.providers.mock import MockStorageProvider
from tests.memory_mongo import MemoryDatabase


class MockDriveRequest:
    """Simulates a Google API client executable request."""

    def __init__(self, result: Any):
        self._result = result

    def execute(self) -> Any:
        return self._result


class MockDriveService:
    """Mock Google Drive API v3 service for zero-dependency automated testing."""

    def __init__(self, initial_files: Optional[List[Dict[str, Any]]] = None):
        self._files: Dict[str, Dict[str, Any]] = {}
        self.should_fail: bool = False
        self.fail_status_code: int = 500

        if initial_files:
            for f in initial_files:
                self._files[f["id"]] = f
        else:
            self.add_file(
                file_id="mock-drive-vid-1",
                name="Test Video 1.mp4",
                size=10 * 1024 * 1024,
                mime_type="video/mp4",
            )
            self.add_file(
                file_id="mock-drive-vid-2",
                name="Test Video 2.mkv",
                size=25 * 1024 * 1024,
                mime_type="video/x-matroska",
            )

    def add_file(
        self,
        file_id: str,
        name: str,
        size: int = 1048576,
        mime_type: str = "video/mp4",
        thumbnail_link: Optional[str] = None,
        md5_checksum: Optional[str] = None,
        parent_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        doc = {
            "id": file_id,
            "name": name,
            "size": str(size),
            "mimeType": mime_type,
            "modifiedTime": datetime.utcnow().isoformat() + "Z",
            "thumbnailLink": thumbnail_link or f"https://mock.drive.google.com/thumb/{file_id}=s220",
            "md5Checksum": md5_checksum or "mock-md5-checksum-12345",
            "parents": [parent_id] if parent_id else [],
            "trashed": False,
        }
        self._files[file_id] = doc
        return doc

    def files(self):
        return self

    def list(
        self,
        q: Optional[str] = None,
        pageSize: int = 100,
        pageToken: Optional[str] = None,
        fields: Optional[str] = None,
        supportsAllDrives: bool = True,
        includeItemsFromAllDrives: bool = True,
    ):
        if self.should_fail:
            raise RuntimeError(f"Simulated Drive API error ({self.fail_status_code})")

        file_list = list(self._files.values())

        # Query mimeType filtering
        if q and "application/vnd.google-apps.folder" in q:
            file_list = [f for f in file_list if f.get("mimeType") == "application/vnd.google-apps.folder"]
        elif q and "video/" in q:
            file_list = [f for f in file_list if "video/" in f.get("mimeType", "")]

        # Query parents filtering
        if q and "parents" in q:
            import re
            m = re.search(r"'([a-zA-Z0-9_-]+)' in parents", q)
            if m:
                p_id = m.group(1)
                matched = [f for f in file_list if p_id in f.get("parents", [])]
                if matched:
                    file_list = matched

        # Simulate pagination
        offset = int(pageToken) if pageToken and pageToken.isdigit() else 0
        sliced = file_list[offset : offset + pageSize]
        next_token = str(offset + pageSize) if (offset + pageSize) < len(file_list) else None

        return MockDriveRequest({"files": sliced, "nextPageToken": next_token})

    def get(
        self,
        fileId: str,
        fields: Optional[str] = None,
        supportsAllDrives: bool = True,
    ):
        if self.should_fail:
            raise RuntimeError(f"Simulated Drive API error ({self.fail_status_code})")
        if fileId not in self._files:
            from googleapiclient.errors import HttpError
            from types import SimpleNamespace
            resp = SimpleNamespace(status=404, reason="Not Found")
            raise HttpError(resp, b'{"error":{"message":"File not found","code":404}}')
        return MockDriveRequest(self._files[fileId])

    def get_media(self, fileId: str):
        if fileId not in self._files:
            raise FileNotFoundError(f"Mock Drive file {fileId} not found")
        size = int(self._files[fileId].get("size", 1024))
        data = b"MOCK-STREAM-DATA" * (size // 16 + 1)
        return MockDriveRequest(data[:size])

    def about(self):
        class AboutService:
            def get(self, fields=None):
                return MockDriveRequest({"user": {"displayName": "Test User"}})
        return AboutService()


def get_test_client(
    initial_videos: Optional[List[Dict[str, Any]]] = None,
    initial_drive_files: Optional[List[Dict[str, Any]]] = None,
    storage_files: Optional[Dict[str, bytes]] = None,
) -> Tuple[TestClient, InMemoryMediaRepository, MockStorageProvider, MockDriveService]:
    """Factory creating isolated TestClient with memory repositories and mock storage."""
    repo = InMemoryMediaRepository()
    mock_drive = MockDriveService(initial_files=initial_drive_files)
    mock_storage = MockStorageProvider(initial_files=storage_files)

    # Seed initial videos
    if initial_videos:
        for v in initial_videos:
            asyncio.run(repo.create_video(v))

    test_settings = Settings(
        STORAGE_DIR="./storage_test",
        JWT_SECRET_KEY="test-suite-super-secret-key-at-least-32-chars",
        ADMIN_USERNAME="admin",
        ADMIN_DEFAULT_PASSWORD="admin_test_password",
        ENABLE_DRIVE_MOCK=True,
        DISABLE_AUTH=False,
    )

    app = create_app(
        settings=test_settings,
        db=repo,
        storage_provider=mock_storage,
        drive_client=mock_drive,
        testing=True,
    )

    client = TestClient(app)
    return client, repo, mock_storage, mock_drive
