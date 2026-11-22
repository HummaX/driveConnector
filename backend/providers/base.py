"""StorageProvider protocol and data models for virtual filesystem abstraction."""

from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import AsyncIterator, Callable, List, Optional, Protocol, runtime_checkable


@dataclass
class RemoteFileMetadata:
    """Metadata describing a file in storage."""
    id: str
    name: str
    size: int
    mime_type: str = "video/mp4"
    modified_time: Optional[datetime] = None
    md5_checksum: Optional[str] = None
    thumbnail_url: Optional[str] = None
    is_directory: bool = False
    drive_id: Optional[str] = None


@dataclass
class ConnectionStatus:
    """Status report for storage backend connectivity test."""
    connected: bool
    message: str
    latency_ms: float = 0.0
    storage_type: str = "unknown"
    details: dict = field(default_factory=dict)


@dataclass
class PageResult:
    """Paginated result of storage items."""
    items: List[RemoteFileMetadata]
    next_page_token: Optional[str] = None
    total_count: Optional[int] = None


@runtime_checkable
class StorageProvider(Protocol):
    """Protocol defining the VFS storage abstraction interface."""

    async def get_metadata(self, file_id: str) -> RemoteFileMetadata:
        """Fetch metadata for a file by its identifier."""
        ...

    async def read_range(
        self, file_id: str, start: int, end: int
    ) -> AsyncIterator[bytes]:
        """Yield bytes within the specified inclusive [start, end] range."""
        ...

    async def download_file(
        self,
        file_id: str,
        dest_path: Path,
        progress_cb: Optional[Callable[[int, int], None]] = None,
    ) -> int:
        """Download file to destination path, reporting progress if callback provided.

        Returns total bytes written.
        """
        ...

    async def list_items(
        self, folder_id: Optional[str] = None, page_token: Optional[str] = None
    ) -> PageResult:
        """List items within a folder, with optional pagination token."""
        ...

    async def test_connection(self) -> ConnectionStatus:
        """Test connectivity and authentication against the storage provider."""
        ...
