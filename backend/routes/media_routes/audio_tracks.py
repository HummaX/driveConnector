"""Isolated companion audio track streaming endpoint."""

import asyncio
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse, Response as PlainResponse, StreamingResponse

try:
    from backend.auth import get_current_user_flexible
    from backend.database import get_repository
    from backend.metadata import extract_single_audio_track, resolve_metadata_asset, validate_storage_path, validate_video_id
    from backend.streaming import UnsatisfiableRange, format_content_range, select_byte_range
except ImportError:
    from auth import get_current_user_flexible
    from database import get_repository
    from metadata import extract_single_audio_track, resolve_metadata_asset, validate_storage_path, validate_video_id
    from streaming import UnsatisfiableRange, format_content_range, select_byte_range

from .file_helpers import (
    AUDIO_READ_CHUNK_BYTES,
    AUDIO_STREAM_BURST_BYTES,
    MEDIA_EXTENSIONS,
    _AUDIO_EXTRACT_LOCKS,
    _VALIDATED_M4A_CACHE,
    _async_file_reader,
    _is_audio_m4a_corrupt,
)
from .helpers import _get_settings, _is_admin_user, _video_belongs_to_user

router = APIRouter()


@router.api_route("/{video_id}/audio/{track_index}", methods=["GET", "HEAD"])
async def stream_audio_track(
    video_id: str,
    track_index: int,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Stream an isolated audio track for HTML5 multi-track companion audio sync."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    if track_index < 0:
        raise HTTPException(status_code=400, detail="Invalid audio track index")

    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id) if repo is not None else None
    if video is not None and not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")
    if video is None and not getattr(app_settings, "DISABLE_AUTH", False) and not _is_admin_user(current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    audio_path = resolve_metadata_asset(
        clean_id, f"audio_track_{track_index}.m4a", storage_dir=app_settings.storage_dir
    )
    if await _is_audio_m4a_corrupt(audio_path):
        lock_key = f"{clean_id}:{track_index}"
        lock = _AUDIO_EXTRACT_LOCKS.setdefault(lock_key, asyncio.Lock())
        try:
            async with lock:
                if await _is_audio_m4a_corrupt(audio_path):
                    if audio_path.is_file():
                        try:
                            audio_path.unlink()
                            _VALIDATED_M4A_CACHE.pop(str(audio_path), None)
                        except OSError:
                            pass
                    if video is None and repo is not None:
                        video = await repo.get_by_id(clean_id)
                    local_video: Optional[Path] = None
                    if video and video.get("local_path"):
                        try:
                            cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
                            if cand.is_file():
                                local_video = cand
                        except HTTPException:
                            local_video = None
                    if local_video is None:
                        for ext in MEDIA_EXTENSIONS:
                            cand = app_settings.videos_dir / f"{clean_id}{ext}"
                            if cand.is_file():
                                local_video = cand
                                break
                    if local_video is not None and video:
                        tracks = video.get("audio_tracks") or []
                        codec = str(tracks[track_index].get("codec") or "") if 0 <= track_index < len(tracks) else ""
                        await extract_single_audio_track(local_video, audio_path.parent, track_index, codec=codec)
                        _VALIDATED_M4A_CACHE.pop(str(audio_path), None)
        finally:
            if not lock.locked() and _AUDIO_EXTRACT_LOCKS.get(lock_key) is lock:
                _AUDIO_EXTRACT_LOCKS.pop(lock_key, None)

    if await _is_audio_m4a_corrupt(audio_path):
        raise HTTPException(
            status_code=404,
            detail=f"Audio track {track_index} for video '{clean_id}' not found.",
        )

    file_size = audio_path.stat().st_size
    etag = f'"{clean_id}-a{track_index}-{file_size}"'
    range_header = request.headers.get("range") or request.headers.get("Range")

    if request.method == "HEAD":
        return PlainResponse(
            content=b"",
            status_code=200,
            headers={
                "Content-Type": "audio/mp4",
                "Content-Length": str(file_size),
                "Accept-Ranges": "bytes",
                "Cache-Control": "private, max-age=3600",
                "ETag": etag,
            },
        )

    try:
        byte_range = select_byte_range(range_header, file_size, AUDIO_STREAM_BURST_BYTES)
    except UnsatisfiableRange:
        return PlainResponse(status_code=416, headers={"Content-Range": f"bytes */{file_size}"})

    if byte_range is None:
        return FileResponse(
            audio_path,
            media_type="audio/mp4",
            headers={
                "Accept-Ranges": "bytes",
                "Cache-Control": "private, max-age=3600",
                "ETag": etag,
            },
        )

    start, end = byte_range
    content_length = end - start + 1
    return StreamingResponse(
        _async_file_reader(audio_path, start=start, length=content_length, chunk_size=AUDIO_READ_CHUNK_BYTES),
        status_code=206,
        headers={
            "Content-Type": "audio/mp4",
            "Content-Range": format_content_range(start, end, file_size),
            "Content-Length": str(content_length),
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=3600",
            "ETag": etag,
        },
    )
