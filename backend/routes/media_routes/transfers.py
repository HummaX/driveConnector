"""URL ingestion and live transfer management / SSE streaming routes."""

import asyncio
from datetime import datetime
from pathlib import Path
from typing import Any, Dict
from urllib.parse import unquote, urlparse
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse

try:
    from backend.auth import get_current_user, get_current_user_flexible
    from backend.database import VideoModel, get_repository
    from backend.downloader import get_media_extension, validate_external_url
    from backend.metadata import validate_video_id
    from backend.transfer_jobs import _sanitize_http_headers, run_download_url_job
except ImportError:
    from auth import get_current_user, get_current_user_flexible
    from database import VideoModel, get_repository
    from downloader import get_media_extension, validate_external_url
    from metadata import validate_video_id
    from transfer_jobs import _sanitize_http_headers, run_download_url_job  # type: ignore

from .helpers import (
    _assert_can_write,
    _dep,
    _ensure_ssd_reserve_available,
    _get_broker,
    _get_settings,
    _get_transfers,
    _is_admin_user,
    _must_run_locally,
    _video_belongs_to_user,
)
from .schemas import IngestUrlRequest

router = APIRouter()


@router.post("/ingest-url")
async def ingest_external_url(
    payload: IngestUrlRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Validate and download a direct media URL safely with redirect SSRF checks."""
    _assert_can_write(current_user)
    app_settings = _get_settings(request)
    if not getattr(app_settings, "ENABLE_EXTERNAL_URLS", True):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="External URL ingestion is disabled.")
    try:
        from backend.permissions import user_has_permission as _has_feat
    except ImportError:
        from permissions import user_has_permission as _has_feat
    if not _has_feat(current_user, "downloads"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Your account does not have Download access.")
    if payload.is_hidden and not _has_feat(current_user, "vault"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Your account does not have Vault access.")
    url = payload.url.strip()
    try:
        await asyncio.to_thread(_dep("validate_external_url", validate_external_url), url)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    _dep("_ensure_ssd_reserve_available", _ensure_ssd_reserve_available)(app_settings)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    transfers = _get_transfers(request)

    parsed_path = urlparse(url).path
    raw_name = unquote(parsed_path.split("/")[-1]) if parsed_path else ""
    title = (payload.title or (Path(raw_name).stem if raw_name else "") or "External Video").strip()
    ext = ".mp4" if parsed_path.lower().endswith(".m3u8") else get_media_extension(url)
    clean_headers = _sanitize_http_headers(payload.headers)
    video_id = str(uuid.uuid4())

    is_hidden = bool(payload.is_hidden)
    clean_folder = (payload.folder_path or "").strip()

    doc = VideoModel(
        video_id=video_id,
        title=title,
        source="URL",
        url=url,
        file_size_bytes=0,
        status="DOWNLOADING",
        owner_username=current_user["username"],
        is_hidden=is_hidden,
        folder_path=clean_folder,
    ).model_dump()
    created = await repo.create_video(doc)

    transfers[video_id] = {
        "video_id": video_id,
        "owner_username": current_user["username"],
        "title": title,
        "source": "URL",
        "is_hidden": is_hidden,
        "status": "DOWNLOADING",
        "stage": "Connecting to URL",
        "downloaded_bytes": 0,
        "total_bytes": 0,
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    broker = _get_broker(request)
    await broker.set_transfer(video_id, transfers[video_id])
    url_job_payload = {
        "video_id": video_id,
        "url": url,
        "dest_path": str(app_settings.videos_dir / f"{video_id}{ext}"),
        "title": title,
        "owner_username": current_user["username"],
        "headers": clean_headers,
        "is_hidden": is_hidden,
    }
    url_runner = _dep("run_download_url_job", run_download_url_job)
    await broker.enqueue_job(
        "download_url",
        url_job_payload,
        local_runner=lambda: url_runner(repo, app_settings, broker, url_job_payload),
        force_local=_must_run_locally(request),
    )
    return {"status": "queued", "video": created}


@router.get("/transfers/active")
async def get_active_transfers(
    request: Request,
    include_hidden: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return active and recent media transfers belonging to the current user."""
    try:
        from backend.routes.discover import refresh_torrent_transfers
    except ImportError:
        from routes.discover import refresh_torrent_transfers
    try:
        await refresh_torrent_transfers(request)
    except Exception:
        pass
    app_settings = _get_settings(request)
    is_admin = _is_admin_user(current_user, app_settings)
    from backend.auth import user_has_permission

    effective_hidden = bool(include_hidden and (is_admin or user_has_permission(current_user, "vault")))
    broker = _get_broker(request)
    visible = await broker.list_transfers(current_user["username"], is_admin, include_hidden=effective_hidden)
    return {"transfers": visible}


@router.get("/transfers/stream")
async def stream_transfers(
    request: Request,
    once: bool = Query(False),
    include_hidden: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> StreamingResponse:
    """Server-Sent Events stream of the current user's live transfer progress."""
    app_settings = _get_settings(request)
    is_admin = _is_admin_user(current_user, app_settings)
    from backend.auth import user_has_permission

    effective_hidden = bool(include_hidden and (is_admin or user_has_permission(current_user, "vault")))
    broker = _get_broker(request)

    async def _refresh() -> None:
        try:
            from backend.routes.discover import refresh_torrent_transfers
        except ImportError:  # pragma: no cover
            from routes.discover import refresh_torrent_transfers  # type: ignore
        await refresh_torrent_transfers(request)

    return StreamingResponse(
        broker.iter_sse_events(
            current_user["username"],
            is_admin,
            extra_refresh_fn=_refresh,
            once=once,
            include_hidden=effective_hidden,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/transfers/clear-finished")
async def clear_finished_transfers(
    request: Request,
    include_hidden: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove finished, failed, or stopped transfer cards for the current user."""
    app_settings = _get_settings(request)
    is_admin = _is_admin_user(current_user, app_settings)
    from backend.auth import user_has_permission

    effective_hidden = bool(include_hidden and (is_admin or user_has_permission(current_user, "vault")))
    broker = _get_broker(request)
    cleared, visible = await broker.clear_finished(
        current_user["username"],
        is_admin,
        include_hidden=effective_hidden,
    )
    return {"cleared": cleared, "transfers": visible}


async def _ensure_transfer_owner(request: Request, video_id: str, current_user: Dict[str, Any]) -> None:
    app_settings = _get_settings(request)
    if _is_admin_user(current_user, app_settings):
        return
    transfers = _get_transfers(request)
    entry = transfers.get(video_id)
    if entry is not None:
        if entry.get("owner_username") != current_user["username"]:
            raise HTTPException(status_code=404, detail=f"Transfer '{video_id}' not found.")
        return
    broker = _get_broker(request)
    b_entry = await broker.get_transfer(video_id) if broker is not None else None
    if b_entry is not None:
        if b_entry.get("owner_username") != current_user["username"]:
            raise HTTPException(status_code=404, detail=f"Transfer '{video_id}' not found.")
        return
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(video_id) if repo is not None else None
    if video is not None:
        if not _video_belongs_to_user(video, current_user, app_settings):
            raise HTTPException(status_code=404, detail=f"Transfer '{video_id}' not found.")
        return
    raise HTTPException(status_code=404, detail=f"Transfer '{video_id}' not found.")


@router.post("/transfers/{video_id}/pause")
async def pause_transfer_route(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Pause an active torrent transfer."""
    clean_id = validate_video_id(video_id)
    await _ensure_transfer_owner(request, clean_id, current_user)
    try:
        from backend.routes.discover import pause_torrent_transfer
    except ImportError:
        from routes.discover import pause_torrent_transfer
    return await pause_torrent_transfer(request, clean_id)


@router.post("/transfers/{video_id}/resume")
async def resume_transfer_route(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Resume a paused torrent transfer."""
    clean_id = validate_video_id(video_id)
    await _ensure_transfer_owner(request, clean_id, current_user)
    try:
        from backend.routes.discover import resume_torrent_transfer
    except ImportError:
        from routes.discover import resume_torrent_transfer
    return await resume_torrent_transfer(request, clean_id)


@router.delete("/transfers/{video_id}")
async def cancel_transfer_route(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Cancel an active transfer or dismiss a failed/stopped transfer and clean temp files."""
    clean_id = validate_video_id(video_id)
    await _ensure_transfer_owner(request, clean_id, current_user)
    try:
        from backend.routes.discover import cancel_torrent_transfer
    except ImportError:
        from routes.discover import cancel_torrent_transfer
    return await cancel_torrent_transfer(request, clean_id, current_user=current_user)
