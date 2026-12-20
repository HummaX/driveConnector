"""File path, streaming reader, audio validation, and download header helpers."""

import asyncio
from pathlib import Path
import re
import shutil
from typing import Any, AsyncIterator, Dict, Optional
from urllib.parse import quote

from fastapi import HTTPException

try:
    from backend.metadata import is_corrupt_mp4_file, validate_storage_path
    from backend.streaming import STREAM_CHUNK_SIZE_BYTES
except ImportError:
    from metadata import is_corrupt_mp4_file, validate_storage_path
    from streaming import STREAM_CHUNK_SIZE_BYTES

MEDIA_EXTENSIONS = {".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".ts"}
CLOUD_STREAM_BURST_BYTES: int = 64 * 1024 * 1024  # 64 MB max burst per cloud Drive range request
AUDIO_STREAM_BURST_BYTES: int = 2 * 1024 * 1024  # 2 MB max burst per audio range request
AUDIO_READ_CHUNK_BYTES: int = 256 * 1024          # 256 KB read chunks for companion audio
_AUDIO_EXTRACT_LOCKS: Dict[str, asyncio.Lock] = {}
_VALIDATED_M4A_CACHE: Dict[str, tuple[int, int, bool]] = {}


async def _is_audio_m4a_corrupt(audio_path: Path) -> bool:
    if not audio_path.is_file():
        return True
    try:
        st = await asyncio.to_thread(audio_path.stat)
    except OSError:
        return True
    if st.st_size == 0:
        return True
    cache_key = str(audio_path)
    cached = _VALIDATED_M4A_CACHE.get(cache_key)
    if cached and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
        return cached[2]
    corrupt = await asyncio.to_thread(is_corrupt_mp4_file, audio_path)
    if len(_VALIDATED_M4A_CACHE) >= 1024:
        _VALIDATED_M4A_CACHE.clear()
    _VALIDATED_M4A_CACHE[cache_key] = (st.st_mtime_ns, st.st_size, corrupt)
    return corrupt


def _cleanup_video_disk_artifacts(app_settings: Any, video_id: str) -> None:
    try:
        meta_dir = validate_storage_path(app_settings.metadata_dir / video_id, storage_dir=app_settings.storage_dir)
        shutil.rmtree(meta_dir, ignore_errors=True)
    except Exception:
        pass
    try:
        sp_dir = validate_storage_path(app_settings.sprites_dir / video_id, storage_dir=app_settings.storage_dir)
        shutil.rmtree(sp_dir, ignore_errors=True)
    except Exception:
        pass


async def _async_file_reader(
    file_path: Path,
    start: int = 0,
    length: Optional[int] = None,
    chunk_size: int = STREAM_CHUNK_SIZE_BYTES,
) -> AsyncIterator[bytes]:
    """Stream local file bytes without blocking the asyncio event loop."""

    def _open_file():
        f = open(file_path, "rb")
        if start > 0:
            f.seek(start)
        return f

    f = await asyncio.to_thread(_open_file)
    bytes_sent = 0
    try:
        while length is None or bytes_sent < length:
            to_read = chunk_size if length is None else min(chunk_size, length - bytes_sent)
            chunk = await asyncio.to_thread(f.read, to_read)
            if not chunk:
                break
            bytes_sent += len(chunk)
            yield chunk
    finally:
        await asyncio.to_thread(f.close)


def _is_internal_media_title(raw: Optional[str]) -> bool:
    """Return True when a catalog title is just an internal auto-generated ID or bare hash."""
    s = Path(str(raw or "").strip()).stem.strip()
    if not s:
        return True
    if re.fullmatch(r"(?:discover|stremio)-[0-9a-zA-Z_-]{8,}", s, re.IGNORECASE):
        return True
    if re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", s, re.IGNORECASE):
        return True
    if re.fullmatch(r"[0-9a-f]{16,}", s, re.IGNORECASE):
        return True
    return False


def _resolve_local_media_path(video: Dict[str, Any], app_settings: Any) -> Optional[Path]:
    """Locate the verified local media file for a catalog video if present on disk."""
    clean_id = str(video.get("video_id") or "").strip()
    local_path: Optional[Path] = None
    if video.get("local_path"):
        try:
            cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
            if cand.is_file():
                local_path = cand
        except HTTPException:
            local_path = None
    if local_path is None and clean_id:
        for ext in MEDIA_EXTENSIONS:
            cand = app_settings.videos_dir / f"{clean_id}{ext}"
            if cand.is_file():
                local_path = cand
                break
    return local_path


def _build_download_disposition(
    video: Dict[str, Any],
    local_path: Optional[Path] = None,
    mime_type: str = "video/mp4",
) -> str:
    """Build an RFC 5987 safe Content-Disposition attachment header for device downloads."""
    raw_name = str(video.get("title") or video.get("video_id") or "video").strip()
    clean_name = re.sub(r'[\\/:*?"<>|\r\n]+', "_", raw_name).strip(" .") or "video"

    valid_exts = (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts")
    lower = clean_name.lower()
    if not any(lower.endswith(ext) for ext in valid_exts):
        if local_path is not None and local_path.suffix.lower() in valid_exts:
            ext = local_path.suffix.lower()
        else:
            mime_map = {
                "video/x-matroska": ".mkv",
                "video/webm": ".webm",
                "video/quicktime": ".mov",
                "video/x-msvideo": ".avi",
                "video/mp2t": ".ts",
                "video/x-m4v": ".m4v",
            }
            ext = mime_map.get((mime_type or "").lower().split(";")[0].strip(), ".mp4")
        clean_name = f"{clean_name}{ext}"

    ascii_fallback = clean_name.encode("ascii", "ignore").decode("ascii").replace('"', "_") or "video.mp4"
    quoted_utf8 = quote(clean_name, safe="")
    return f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quoted_utf8}'
