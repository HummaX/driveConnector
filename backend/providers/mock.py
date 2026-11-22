"""In-memory mock implementation of StorageProvider protocol for automated testing."""

import asyncio
from datetime import datetime
from pathlib import Path
from typing import AsyncIterator, Callable, Dict, Optional

from backend.providers.base import ConnectionStatus, PageResult, RemoteFileMetadata


class MockStorageProvider:
    """Mock storage provider for zero-dependency unit and integration testing."""

    def __init__(self, initial_files: Optional[Dict[str, bytes]] = None):
        self._files: Dict[str, bytes] = {}
        self._metadata: Dict[str, RemoteFileMetadata] = {}
        self.connection_should_fail: bool = False
        self.chunk_size: int = 16 * 1024

        if initial_files:
            for fid, data in initial_files.items():
                self.add_file(fid, data)

    def add_file(
        self,
        file_id: str,
        data: bytes,
        name: Optional[str] = None,
        mime_type: str = "video/mp4",
        thumbnail_url: Optional[str] = None,
    ) -> RemoteFileMetadata:
        self._files[file_id] = data
        meta = RemoteFileMetadata(
            id=file_id,
            name=name or f"{file_id}.mp4",
            size=len(data),
            mime_type=mime_type,
            modified_time=datetime.utcnow(),
            thumbnail_url=thumbnail_url or f"https://mock.drive/thumb/{file_id}",
            is_directory=False,
            drive_id=file_id,
        )
        self._metadata[file_id] = meta
        return meta

    async def get_metadata(self, file_id: str) -> RemoteFileMetadata:
        if file_id not in self._metadata:
            raise FileNotFoundError(f"Mock file not found: {file_id}")
        return self._metadata[file_id]

    async def read_range(
        self, file_id: str, start: int, end: int
    ) -> AsyncIterator[bytes]:
        if file_id not in self._files:
            raise FileNotFoundError(f"Mock file not found: {file_id}")
        data = self._files[file_id]
        sliced = data[start : end + 1]

        for i in range(0, len(sliced), self.chunk_size):
            yield sliced[i : i + self.chunk_size]

    async def download_file(
        self,
        file_id: str,
        dest_path: Path,
        progress_cb: Optional[Callable[[int, int], None]] = None,
    ) -> int:
        if file_id not in self._files:
            raise FileNotFoundError(f"Mock file not found: {file_id}")
        dest_path = Path(dest_path).resolve()
        dest_path.parent.mkdir(parents=True, exist_ok=True)

        data = self._files[file_id]
        dest_path.write_bytes(data)
        if progress_cb:
            progress_cb(len(data), len(data))
        return len(data)

    async def list_items(
        self, folder_id: Optional[str] = None, page_token: Optional[str] = None
    ) -> PageResult:
        items = list(self._metadata.values())
        return PageResult(items=items, next_page_token=None, total_count=len(items))

    async def test_connection(self) -> ConnectionStatus:
        if self.connection_should_fail:
            return ConnectionStatus(
                connected=False,
                message="Mock connection failure simulated",
                latency_ms=1.5,
                storage_type="mock",
            )
        return ConnectionStatus(
            connected=True,
            message="Mock storage provider ready",
            latency_ms=0.5,
            storage_type="mock",
            details={"file_count": len(self._files)},
        )
