"""Local filesystem implementation of StorageProvider protocol."""

import asyncio
from datetime import datetime
import mimetypes
import os
from pathlib import Path
import shutil
import time
from typing import AsyncIterator, Callable, Optional

from backend.providers.base import ConnectionStatus, PageResult, RemoteFileMetadata


class LocalFileSystemProvider:
    """StorageProvider implementation backed by a local directory."""

    def __init__(self, root_dir: Path, chunk_size: int = 64 * 1024):
        self.root_dir = Path(root_dir).resolve()
        self.chunk_size = chunk_size
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def _resolve_safe_path(self, file_id: str) -> Path:
        """Resolve a file_id to a path safely strictly within root_dir."""
        # Sanitize path: eliminate traversal
        clean_name = Path(file_id).name
        target = (self.root_dir / clean_name).resolve()
        if not str(target).startswith(str(self.root_dir)):
            raise ValueError(f"Path traversal detected: {file_id}")
        return target

    async def get_metadata(self, file_id: str) -> RemoteFileMetadata:
        path = self._resolve_safe_path(file_id)
        if not path.is_file():
            raise FileNotFoundError(f"File not found: {file_id}")
        stat = await asyncio.to_thread(path.stat)
        mime, _ = mimetypes.guess_type(str(path))
        return RemoteFileMetadata(
            id=file_id,
            name=path.name,
            size=stat.st_size,
            mime_type=mime or "video/mp4",
            modified_time=datetime.fromtimestamp(stat.st_mtime),
            is_directory=False,
        )

    async def read_range(
        self, file_id: str, start: int, end: int
    ) -> AsyncIterator[bytes]:
        path = self._resolve_safe_path(file_id)
        if not path.is_file():
            raise FileNotFoundError(f"File not found: {file_id}")

        total_to_read = end - start + 1
        bytes_yielded = 0

        def _open_and_seek():
            f = open(path, "rb")
            f.seek(start)
            return f

        f = await asyncio.to_thread(_open_and_seek)
        try:
            while bytes_yielded < total_to_read:
                chunk_len = min(self.chunk_size, total_to_read - bytes_yielded)
                chunk = await asyncio.to_thread(f.read, chunk_len)
                if not chunk:
                    break
                bytes_yielded += len(chunk)
                yield chunk
        finally:
            await asyncio.to_thread(f.close)

    async def download_file(
        self,
        file_id: str,
        dest_path: Path,
        progress_cb: Optional[Callable[[int, int], None]] = None,
    ) -> int:
        src = self._resolve_safe_path(file_id)
        if not src.is_file():
            raise FileNotFoundError(f"Source file not found: {file_id}")

        dest_path = Path(dest_path).resolve()
        dest_path.parent.mkdir(parents=True, exist_ok=True)

        meta = await self.get_metadata(file_id)
        total_size = meta.size
        bytes_copied = 0

        def _copy_with_progress():
            nonlocal bytes_copied
            with open(src, "rb") as fin, open(dest_path, "wb") as fout:
                while True:
                    chunk = fin.read(self.chunk_size)
                    if not chunk:
                        break
                    fout.write(chunk)
                    bytes_copied += len(chunk)
                    if progress_cb:
                        progress_cb(bytes_copied, total_size)
            return bytes_copied

        return await asyncio.to_thread(_copy_with_progress)

    async def list_items(
        self, folder_id: Optional[str] = None, page_token: Optional[str] = None
    ) -> PageResult:
        target_dir = self.root_dir
        if folder_id:
            target_dir = (self.root_dir / folder_id).resolve()
            if not str(target_dir).startswith(str(self.root_dir)):
                raise ValueError("Path traversal detected")

        if not target_dir.exists():
            return PageResult(items=[], next_page_token=None, total_count=0)

        def _scan():
            items = []
            for entry in os.scandir(target_dir):
                if entry.is_file():
                    stat = entry.stat()
                    mime, _ = mimetypes.guess_type(entry.name)
                    items.append(
                        RemoteFileMetadata(
                            id=entry.name,
                            name=entry.name,
                            size=stat.st_size,
                            mime_type=mime or "application/octet-stream",
                            modified_time=datetime.fromtimestamp(stat.st_mtime),
                            is_directory=False,
                        )
                    )
                elif entry.is_dir():
                    items.append(
                        RemoteFileMetadata(
                            id=entry.name,
                            name=entry.name,
                            size=0,
                            mime_type="inode/directory",
                            is_directory=True,
                        )
                    )
            return items

        items = await asyncio.to_thread(_scan)
        return PageResult(items=items, next_page_token=None, total_count=len(items))

    async def test_connection(self) -> ConnectionStatus:
        t0 = time.perf_counter()
        is_ok = self.root_dir.exists() and os.access(self.root_dir, os.R_OK | os.W_OK)
        latency = (time.perf_counter() - t0) * 1000.0
        return ConnectionStatus(
            connected=is_ok,
            message="Local filesystem accessible" if is_ok else "Directory not accessible",
            latency_ms=latency,
            storage_type="local",
            details={"path": str(self.root_dir)},
        )
