"""Media catalog CRUD and RFC 9110 HTTP 206 Range streaming routes."""

import math
import os
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse, Response as PlainResponse, StreamingResponse

try:
    from backend.auth import get_current_user_flexible
    from backend.config import settings
    from backend.database import get_repository
    from backend.metadata import resolve_metadata_asset, validate_video_id
    from backend.streaming import (
        STREAM_BURST_CHUNK_SIZE_BYTES,
        STREAM_CHUNK_SIZE_BYTES,
        UnsatisfiableRange,
        format_content_range,
        get_media_mime_type,
        select_byte_range,
    )
except ImportError:
    from auth import get_current_user_flexible
    from config import settings
    from database import get_repository
    from metadata import resolve_metadata_asset, validate_video_id
    from streaming import (
        STREAM_BURST_CHUNK_SIZE_BYTES,
        STREAM_CHUNK_SIZE_BYTES,
        UnsatisfiableRange,
        format_content_range,
        get_media_mime_type,
        select_byte_range,
    )

router = APIRouter(prefix="/api/media", tags=["media"])


@router.get("")
async def list_media(
    request: Request,
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
) -> Dict[str, Any]:
    """List cataloged media items with pagination, status filtering, and search."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    skip = (page - 1) * limit
    items, total = await repo.list_videos(skip=skip, limit=limit, status=status, search=search)
    total_pages = math.ceil(total / limit) if total > 0 else 1

    return {
        "items": items,
        "page": page,
        "limit": limit,
        "total": total,
        "total_pages": total_pages,
    }


@router.get("/{video_id}")
async def get_media_detail(video_id: str, request: Request) -> Dict[str, Any]:
    """Retrieve detailed metadata for a single video item."""
    clean_id = validate_video_id(video_id)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Media item with ID '{clean_id}' was not found.",
        )
    return item


@router.delete("/{video_id}")
async def delete_media_item(video_id: str, request: Request) -> Dict[str, Any]:
    """Delete a media item and its associated metadata."""
    clean_id = validate_video_id(video_id)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Media item with ID '{clean_id}' was not found.",
        )

    # Delete from database
    await repo.delete_video(clean_id)

    # Clean up local video file if present
    if item.get("local_path"):
        try:
            p = Path(item["local_path"])
            if p.exists():
                p.unlink()
        except Exception:
            pass

    # Clean up metadata directory if present
    try:
        meta_dir = settings.get_video_metadata_dir(clean_id)
        if meta_dir.exists():
            import shutil
            shutil.rmtree(meta_dir, ignore_errors=True)
    except Exception:
        pass

    return {"deleted": True, "video_id": clean_id}


@router.api_route("/{video_id}/stream", methods=["GET", "HEAD"])
async def stream_media(
    video_id: str,
    request: Request,
) -> Response:
    """Stream media file using RFC 9110 HTTP Range progressive streaming.

    Supports both local files and transparent proxy streaming from cloud storage.
    """
    clean_id = validate_video_id(video_id)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Video '{clean_id}' not found.",
        )

    # Resolve local file if available
    local_path = None
    if video.get("local_path"):
        p = Path(video["local_path"])
        if p.is_file():
            local_path = p
    if not local_path:
        cand = settings.videos_dir / f"{clean_id}.mp4"
        if cand.is_file():
            local_path = cand

    range_header = request.headers.get("range") or request.headers.get("Range")

    # Local file streaming
    if local_path and local_path.is_file():
        file_size = local_path.stat().st_size
        mime_type = get_media_mime_type(local_path.name)

        # HEAD request: Return metadata with 0 body
        if request.method == "HEAD":
            return PlainResponse(
                content=b"",
                status_code=status.HTTP_200_OK,
                headers={
                    "Content-Type": mime_type,
                    "Content-Length": str(file_size),
                    "Accept-Ranges": "bytes",
                    "Cache-Control": "private, no-store",
                    "X-Content-Type-Options": "nosniff",
                },
            )

        # Empty file edge case
        if file_size == 0:
            if range_header:
                return PlainResponse(
                    status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                    headers={"Content-Range": "bytes */0"},
                )
            return PlainResponse(
                content=b"",
                status_code=status.HTTP_200_OK,
                headers={"Content-Type": mime_type, "Content-Length": "0"},
            )

        # Parse range header
        try:
            byte_range = select_byte_range(
                range_header, file_size, STREAM_BURST_CHUNK_SIZE_BYTES
            )
        except UnsatisfiableRange:
            return PlainResponse(
                status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                headers={"Content-Range": f"bytes */{file_size}"},
            )

        # Full content response (no Range header)
        if byte_range is None:
            async def full_reader():
                with open(local_path, "rb") as f:
                    while True:
                        chunk = f.read(STREAM_CHUNK_SIZE_BYTES)
                        if not chunk:
                            break
                        yield chunk

            return StreamingResponse(
                full_reader(),
                status_code=status.HTTP_200_OK,
                headers={
                    "Content-Type": mime_type,
                    "Content-Length": str(file_size),
                    "Accept-Ranges": "bytes",
                    "Cache-Control": "private, no-store",
                    "X-Content-Type-Options": "nosniff",
                },
            )

        # Partial content response (HTTP 206)
        start, end = byte_range
        content_length = end - start + 1

        async def range_reader():
            bytes_sent = 0
            with open(local_path, "rb") as f:
                f.seek(start)
                while bytes_sent < content_length:
                    to_read = min(STREAM_CHUNK_SIZE_BYTES, content_length - bytes_sent)
                    chunk = f.read(to_read)
                    if not chunk:
                        break
                    bytes_sent += len(chunk)
                    yield chunk

        return StreamingResponse(
            range_reader(),
            status_code=status.HTTP_206_PARTIAL_CONTENT,
            headers={
                "Content-Type": mime_type,
                "Content-Range": format_content_range(start, end, file_size),
                "Content-Length": str(content_length),
                "Accept-Ranges": "bytes",
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )

    # Cloud / StorageProvider proxy streaming
    storage_provider = getattr(request.app.state, "storage_provider", None)
    drive_file_id = video.get("drive_file_id")

    if storage_provider and drive_file_id:
        try:
            meta = await storage_provider.get_metadata(drive_file_id)
            file_size = meta.size
            mime_type = meta.mime_type or "video/mp4"

            if request.method == "HEAD":
                return PlainResponse(
                    content=b"",
                    status_code=status.HTTP_200_OK,
                    headers={
                        "Content-Type": mime_type,
                        "Content-Length": str(file_size),
                        "Accept-Ranges": "bytes",
                        "Cache-Control": "private, no-store",
                    },
                )

            if file_size == 0:
                if range_header:
                    return PlainResponse(
                        status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                        headers={"Content-Range": "bytes */0"},
                    )
                return PlainResponse(content=b"", status_code=status.HTTP_200_OK)

            try:
                byte_range = select_byte_range(
                    range_header, file_size, STREAM_BURST_CHUNK_SIZE_BYTES
                )
            except UnsatisfiableRange:
                return PlainResponse(
                    status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                    headers={"Content-Range": f"bytes */{file_size}"},
                )

            if byte_range is None:
                start = 0
                end = min(file_size - 1, STREAM_BURST_CHUNK_SIZE_BYTES - 1)
                status_code = status.HTTP_200_OK
                headers = {
                    "Content-Type": mime_type,
                    "Content-Length": str(file_size),
                    "Accept-Ranges": "bytes",
                }
            else:
                start, end = byte_range
                content_length = end - start + 1
                status_code = status.HTTP_206_PARTIAL_CONTENT
                headers = {
                    "Content-Type": mime_type,
                    "Content-Range": format_content_range(start, end, file_size),
                    "Content-Length": str(content_length),
                    "Accept-Ranges": "bytes",
                    "Cache-Control": "private, no-store",
                }

            async def cloud_stream():
                async for chunk in storage_provider.read_range(drive_file_id, start, end):
                    yield chunk

            return StreamingResponse(
                cloud_stream(),
                status_code=status_code,
                headers=headers,
            )
        except FileNotFoundError:
            raise HTTPException(status_code=404, detail="Remote media file not found")
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Failed to stream from cloud: {e}")

    # No file or provider available
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Media file for video '{clean_id}' is neither available locally nor reachable in cloud storage.",
    )


@router.get("/{video_id}/audio/{track_index}")
async def stream_audio_track(
    video_id: str,
    track_index: int,
    request: Request,
) -> Response:
    """Stream an isolated audio track for HTML5 multi-track companion audio sync."""
    clean_id = validate_video_id(video_id)
    if track_index < 0:
        raise HTTPException(status_code=400, detail="Invalid audio track index")

    audio_path = resolve_metadata_asset(clean_id, f"audio_track_{track_index}.m4a")
    if not audio_path.is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Audio track {track_index} for video '{clean_id}' not found.",
        )

    file_size = audio_path.stat().st_size
    range_header = request.headers.get("range") or request.headers.get("Range")

    if request.method == "HEAD":
        return PlainResponse(
            content=b"",
            status_code=200,
            headers={
                "Content-Type": "audio/mp4",
                "Content-Length": str(file_size),
                "Accept-Ranges": "bytes",
            },
        )

    try:
        byte_range = select_byte_range(range_header, file_size, STREAM_BURST_CHUNK_SIZE_BYTES)
    except UnsatisfiableRange:
        return PlainResponse(
            status_code=416, headers={"Content-Range": f"bytes */{file_size}"}
        )

    if byte_range is None:
        return FileResponse(audio_path, media_type="audio/mp4")

    start, end = byte_range
    content_length = end - start + 1

    async def audio_reader():
        with open(audio_path, "rb") as f:
            f.seek(start)
            sent = 0
            while sent < content_length:
                chunk = f.read(min(STREAM_CHUNK_SIZE_BYTES, content_length - sent))
                if not chunk:
                    break
                sent += len(chunk)
                yield chunk

    return StreamingResponse(
        audio_reader(),
        status_code=206,
        headers={
            "Content-Type": "audio/mp4",
            "Content-Range": format_content_range(start, end, file_size),
            "Content-Length": str(content_length),
            "Accept-Ranges": "bytes",
        },
    )


@router.get("/{video_id}/thumbnails.vtt")
async def get_thumbnails_vtt(video_id: str) -> Response:
    """Serve WebVTT seekbar scrub cues."""
    clean_id = validate_video_id(video_id)
    vtt_path = resolve_metadata_asset(clean_id, "thumbnails.vtt")
    if not vtt_path.is_file():
        return PlainResponse("WEBVTT\n", media_type="text/vtt")
    return PlainResponse(vtt_path.read_text(encoding="utf-8"), media_type="text/vtt")


@router.get("/{video_id}/sprites.jpg")
async def get_sprites_image(video_id: str) -> Response:
    """Serve seekbar sprite sheet image."""
    clean_id = validate_video_id(video_id)
    sprites_path = resolve_metadata_asset(clean_id, "sprites.jpg")
    if not sprites_path.is_file():
        raise HTTPException(status_code=404, detail="Sprites not found")
    return FileResponse(sprites_path, media_type="image/jpeg")
