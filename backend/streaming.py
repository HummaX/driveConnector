"""RFC 9110 HTTP Range streaming helpers, byte math, and MIME resolution."""

import mimetypes
from pathlib import Path
import re
from typing import Optional, Tuple

# RFC 9110 Streaming constants
STREAM_BURST_CHUNK_SIZE_BYTES: int = 16 * 1024 * 1024  # 16 MB max chunk
STREAM_CHUNK_SIZE_BYTES: int = 4 * 1024 * 1024        # 4 MB read chunks

# MIME mapping for common media container formats
MIME_MAP = {
    ".mp4": "video/mp4",
    ".mkv": "video/x-matroska",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".avi": "video/x-msvideo",
    ".m4v": "video/x-m4v",
    ".flv": "video/x-flv",
    ".ts": "video/mp2t",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".mp3": "audio/mpeg",
    ".vtt": "text/vtt",
    ".srt": "text/plain",
}


class UnsatisfiableRange(ValueError):
    """The requested byte range cannot be represented for this resource."""


def select_byte_range(
    header: Optional[str], size: int, max_range: int
) -> Optional[Tuple[int, int]]:
    """Return an inclusive range (start, end), or None when no Range header was supplied.

    The server supports a single byte range only. Open-ended and explicitly
    bounded requests are capped from the start; suffix requests are capped
    from the end so that the selected bytes always include the end of file.
    Raises UnsatisfiableRange on invalid/out-of-bounds ranges.
    """
    if size < 0 or max_range <= 0:
        raise ValueError("Invalid stream size or range limit")
    if header is None:
        return None
    if len(header) > 128:
        raise UnsatisfiableRange("Invalid byte range")
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", header.strip(), re.IGNORECASE)
    if not match or size == 0:
        raise UnsatisfiableRange("Invalid or unsatisfiable byte range")
    first, last = match.groups()
    if not first and not last:
        raise UnsatisfiableRange("Invalid byte range")
    if not first:
        suffix = int(last)
        if suffix <= 0:
            raise UnsatisfiableRange("Invalid suffix byte range")
        return max(0, size - min(suffix, max_range)), size - 1
    start = int(first)
    if start >= size:
        raise UnsatisfiableRange("Range starts beyond the resource")
    end = min(int(last), size - 1) if last else size - 1
    if end < start:
        raise UnsatisfiableRange("Range end precedes start")
    return start, min(end, start + max_range - 1)


def format_content_range(start: int, end: int, total: int) -> str:
    """Format RFC 9110 Content-Range header value."""
    return f"bytes {start}-{end}/{total}"


def get_media_mime_type(filename_or_path: str) -> str:
    """Resolve Content-Type header dynamically from filename or extension."""
    ext = Path(filename_or_path).suffix.lower()
    if ext in MIME_MAP:
        return MIME_MAP[ext]
    mime, _ = mimetypes.guess_type(filename_or_path)
    return mime or "video/mp4"
