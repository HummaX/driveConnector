"""Cloud-to-local download caching endpoint."""

from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
    from backend.metadata import validate_storage_path, validate_video_id
    from backend.transfer_jobs import run_download_drive_job
except ImportError:
    from auth import get_current_user
    from database import get_repository
    from metadata import validate_storage_path, validate_video_id
    from transfer_jobs import run_download_drive_job  # type: ignore

from .file_helpers import MEDIA_EXTENSIONS
from .helpers import (
    _dep,
    _ensure_ssd_reserve_available,
    _get_broker,
    _get_cloud_provider,
    _get_settings,
    _get_transfers,
    _must_run_locally,
    _video_belongs_to_user,
)

router = APIRouter()


@router.post("/{video_id}/download")
async def download_cloud_media_to_local(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Download a remote Drive video into local persistent storage for offline/fast playback."""
    from backend.auth import user_has_permission
    from .helpers import _assert_can_write

    _assert_can_write(current_user)
    if not (user_has_permission(current_user, "downloads") or user_has_permission(current_user, "drive")):
        raise HTTPException(status_code=403, detail="Downloads or Drive permission required.")
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    transfers = _get_transfers(request)

    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    existing_local: Optional[Path] = None
    if video.get("local_path"):
        try:
            cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
            if cand.is_file():
                existing_local = cand
        except HTTPException:
            existing_local = None
    if existing_local is None:
        for ext_cand in (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts"):
            cand = app_settings.videos_dir / f"{clean_id}{ext_cand}"
            if cand.is_file():
                existing_local = cand
                break
    if existing_local is not None and existing_local.is_file():
        if video.get("status") != "LOCAL_READY":
            await repo.update_video(clean_id, {"status": "LOCAL_READY", "local_path": str(existing_local)})
        return {"status": "already_ready", "video_id": clean_id}

    broker = _get_broker(request)
    existing_transfer = transfers.get(clean_id) or await broker.get_transfer(clean_id)
    if existing_transfer and existing_transfer.get("status") in ("DOWNLOADING", "PROCESSING"):
        return {"status": "already_downloading", "video_id": clean_id}

    _dep("_ensure_ssd_reserve_available", _ensure_ssd_reserve_available)(
        app_settings, incoming_bytes=int(video.get("file_size_bytes") or 0)
    )

    drive_file_id = video.get("drive_file_id")
    if not drive_file_id:
        raise HTTPException(status_code=400, detail="Video is not linked to a cloud file.")

    cloud_owner = (video.get("owner_username") or "").strip() or current_user["username"]
    provider = await _get_cloud_provider(
        request,
        username=cloud_owner,
        account_id=video.get("drive_account_id"),
        account_email=video.get("drive_account_email"),
    )
    if provider is None:
        raise HTTPException(status_code=400, detail="Google Drive credentials are not configured.")

    title = video.get("title", clean_id)
    ext = Path(title).suffix.lower()
    if ext not in MEDIA_EXTENSIONS:
        ext = ".mp4"
    dest_path = app_settings.videos_dir / f"{clean_id}{ext}"

    await repo.update_video(clean_id, {"status": "DOWNLOADING"})
    transfers[clean_id] = {
        "video_id": clean_id,
        "owner_username": current_user["username"],
        "title": title,
        "source": "GDRIVE",
        "is_hidden": bool(video.get("is_hidden", False)),
        "status": "DOWNLOADING",
        "stage": "Downloading from Google Drive",
        "downloaded_bytes": 0,
        "total_bytes": int(video.get("file_size_bytes") or 0),
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    await broker.set_transfer(clean_id, transfers[clean_id])
    download_job_payload = {
        "video_id": clean_id,
        "owner_username": cloud_owner,
        "drive_file_id": drive_file_id,
        "drive_account_id": video.get("drive_account_id"),
        "drive_account_email": video.get("drive_account_email"),
        "dest_path": str(dest_path),
        "title": title,
        "file_size_bytes": int(video.get("file_size_bytes") or 0),
    }
    await broker.enqueue_job(
        "download_drive",
        download_job_payload,
        local_runner=lambda: run_download_drive_job(
            repo, app_settings, broker, download_job_payload, provider_override=provider
        ),
        force_local=_must_run_locally(request),
    )
    return {"status": "queued", "video_id": clean_id}
