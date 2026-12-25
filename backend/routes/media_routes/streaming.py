"""HTTP RFC 9110 Range progressive local and cloud media streaming route."""

from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import Response as PlainResponse, StreamingResponse

try:
    from backend.auth import get_current_user_flexible
    from backend.database import get_repository
    from backend.drive_stream_cache import drive_stream_accelerator
    from backend.metadata import validate_storage_path, validate_video_id
    from backend.streaming import (
        STREAM_BURST_CHUNK_SIZE_BYTES,
        UnsatisfiableRange,
        format_content_range,
        get_media_mime_type,
        select_byte_range,
    )
except ImportError:
    from auth import get_current_user_flexible
    from database import get_repository
    from drive_stream_cache import drive_stream_accelerator  # type: ignore
    from metadata import validate_storage_path, validate_video_id
    from streaming import (
        STREAM_BURST_CHUNK_SIZE_BYTES,
        UnsatisfiableRange,
        format_content_range,
        get_media_mime_type,
        select_byte_range,
    )

from .file_helpers import (
    CLOUD_STREAM_BURST_BYTES,
    _async_file_reader,
    _build_download_disposition,
)
from .helpers import _get_cloud_provider, _get_settings, _video_belongs_to_user

router = APIRouter()


def _stream_local_file(
    clean_id: str,
    video: Dict[str, Any],
    local_path: Path,
    method: str,
    range_header: Optional[str],
    download: bool,
) -> Response:
    file_size = local_path.stat().st_size
    mime_type = get_media_mime_type(local_path.name)
    cache_control = "no-store" if download else "private, max-age=3600"
    base_headers: Dict[str, str] = {
        "Content-Type": mime_type,
        "Accept-Ranges": "bytes",
        "Cache-Control": cache_control,
        "ETag": f'"{clean_id}-{file_size}"',
        "X-Content-Type-Options": "nosniff",
    }
    if download:
        base_headers["Content-Disposition"] = _build_download_disposition(
            video, local_path=local_path, mime_type=mime_type
        )

    if method == "HEAD":
        return PlainResponse(
            content=b"",
            status_code=status.HTTP_200_OK,
            headers={**base_headers, "Content-Length": str(file_size)},
        )

    if file_size == 0:
        if range_header:
            return PlainResponse(
                status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                headers={"Content-Range": "bytes */0"},
            )
        return PlainResponse(
            content=b"",
            status_code=status.HTTP_200_OK,
            headers={**base_headers, "Content-Length": "0"},
        )

    try:
        byte_range = select_byte_range(
            range_header,
            file_size,
            file_size if download else STREAM_BURST_CHUNK_SIZE_BYTES,
        )
    except UnsatisfiableRange:
        return PlainResponse(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    if byte_range is None:
        return StreamingResponse(
            _async_file_reader(local_path, start=0, length=None),
            status_code=status.HTTP_200_OK,
            headers={**base_headers, "Content-Length": str(file_size)},
        )

    start, end = byte_range
    content_length = end - start + 1
    return StreamingResponse(
        _async_file_reader(local_path, start=start, length=content_length),
        status_code=status.HTTP_206_PARTIAL_CONTENT,
        headers={
            **base_headers,
            "Content-Range": format_content_range(start, end, file_size),
            "Content-Length": str(content_length),
        },
    )


async def _stream_cloud_file(
    clean_id: str,
    video: Dict[str, Any],
    storage_provider: Any,
    drive_file_id: str,
    method: str,
    range_header: Optional[str],
    download: bool,
) -> Response:
    meta = await drive_stream_accelerator.get_metadata_cached(storage_provider, drive_file_id)
    file_size = meta.size
    mime_type = meta.mime_type or "video/mp4"
    cache_control = "no-store" if download else "private, max-age=3600"
    cloud_base_headers: Dict[str, str] = {
        "Content-Type": mime_type,
        "Accept-Ranges": "bytes",
        "Cache-Control": cache_control,
        "ETag": f'"{clean_id}-{file_size}"',
        "X-Content-Type-Options": "nosniff",
        "X-Cloud-Stream": "gdrive",
    }
    if download:
        cloud_base_headers["Content-Disposition"] = _build_download_disposition(
            video, local_path=None, mime_type=mime_type
        )

    if method == "HEAD":
        return PlainResponse(
            content=b"",
            status_code=status.HTTP_200_OK,
            headers={**cloud_base_headers, "Content-Length": str(file_size)},
        )

    if file_size == 0:
        if range_header:
            return PlainResponse(
                status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                headers={"Content-Range": "bytes */0"},
            )
        return PlainResponse(
            content=b"",
            status_code=status.HTTP_200_OK,
            headers={**cloud_base_headers, "Content-Length": "0"},
        )

    try:
        byte_range = select_byte_range(range_header, file_size, CLOUD_STREAM_BURST_BYTES)
    except UnsatisfiableRange:
        return PlainResponse(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    if byte_range is None:
        start = 0
        end = file_size - 1
        status_code = status.HTTP_200_OK
        headers = {
            **cloud_base_headers,
            "X-Stream-Cache": (
                "hit" if drive_stream_accelerator.is_range_cached(storage_provider, drive_file_id, start) else "miss"
            ),
            "Content-Length": str(file_size),
        }
    else:
        start, end = byte_range
        content_length = end - start + 1
        status_code = status.HTTP_206_PARTIAL_CONTENT
        headers = {
            **cloud_base_headers,
            "X-Stream-Cache": (
                "hit" if drive_stream_accelerator.is_range_cached(storage_provider, drive_file_id, start) else "miss"
            ),
            "Content-Range": format_content_range(start, end, file_size),
            "Content-Length": str(content_length),
        }

    async def cloud_stream():
        async for chunk in drive_stream_accelerator.stream_range_fast(
            storage_provider,
            drive_file_id,
            start,
            end,
            file_size,
            video_id=clean_id,
        ):
            yield chunk

    return StreamingResponse(cloud_stream(), status_code=status_code, headers=headers)


@router.api_route("/{video_id}/stream", methods=["GET", "HEAD"])
async def stream_media(
    video_id: str,
    request: Request,
    download: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Stream media file using RFC 9110 HTTP Range progressive streaming."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Video '{clean_id}' not found.")

    local_path = None
    if video.get("local_path"):
        try:
            p = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
            if p.is_file():
                local_path = p
        except HTTPException:
            local_path = None
    if not local_path:
        for ext in (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts"):
            cand = app_settings.videos_dir / f"{clean_id}{ext}"
            if cand.is_file():
                local_path = cand
                break

    range_header = request.headers.get("range") or request.headers.get("Range")
    if local_path and local_path.is_file():
        return _stream_local_file(clean_id, video, local_path, request.method, range_header, download)

    cloud_owner = (video.get("owner_username") or "").strip() or current_user["username"]
    storage_provider = await _get_cloud_provider(
        request,
        username=cloud_owner,
        account_id=video.get("drive_account_id"),
        account_email=video.get("drive_account_email"),
    )
    drive_file_id = video.get("drive_file_id")

    if storage_provider and drive_file_id:
        try:
            return await _stream_cloud_file(
                clean_id, video, storage_provider, drive_file_id, request.method, range_header, download
            )
        except FileNotFoundError:
            raise HTTPException(status_code=404, detail="Remote media file not found")
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Failed to stream from cloud: {e}")

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Media file for video '{clean_id}' is neither available locally nor reachable in cloud storage.",
    )
