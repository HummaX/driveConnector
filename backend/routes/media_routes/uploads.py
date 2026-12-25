"""Direct upload to server storage and upload-to-Google-Drive routes."""

import asyncio
from datetime import datetime
import os
from pathlib import Path
from typing import Any, Dict, Optional
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

try:
    from backend.auth import get_current_user
    from backend.database import VideoModel, get_repository
    import backend.drive_catalog as drive_catalog
    from backend.media_enrichment import parse_media_filename
    from backend.metadata import validate_storage_path, validate_video_id
    from backend.transfer_jobs import run_extract_metadata_job, run_upload_drive_job
except ImportError:
    from auth import get_current_user
    from database import VideoModel, get_repository
    import drive_catalog
    from media_enrichment import parse_media_filename  # type: ignore
    from metadata import validate_storage_path, validate_video_id
    from transfer_jobs import run_extract_metadata_job, run_upload_drive_job  # type: ignore

from .file_helpers import MEDIA_EXTENSIONS
from .helpers import (
    _assert_can_write,
    _dep,
    _ensure_ssd_reserve_available,
    _get_broker,
    _get_cloud_provider,
    _get_settings,
    _get_transfers,
    _must_run_locally,
    _video_belongs_to_user,
)
from .schemas import UploadToDriveRequest

router = APIRouter()


@router.post("/upload")
async def upload_local_media(
    request: Request,
    file: UploadFile = File(...),
    folder_path: str = Form(""),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Upload a video file directly from browser drag-and-drop into local storage."""
    _assert_can_write(current_user)
    app_settings = _get_settings(request)
    try:
        content_len = max(0, int(request.headers.get("content-length") or 0))
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid Content-Length header.") from exc
    _dep("_ensure_ssd_reserve_available", _ensure_ssd_reserve_available)(app_settings, incoming_bytes=content_len)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    transfers = _get_transfers(request)

    raw_name = Path(file.filename or "uploaded_video.mp4").name
    ext = Path(raw_name).suffix.lower()
    if ext not in MEDIA_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported media extension '{ext}'. Allowed: {', '.join(sorted(MEDIA_EXTENSIONS))}",
        )

    clean_folder = "/".join(
        seg.strip()
        for seg in str(folder_path or "").replace("\\", "/").split("/")
        if seg.strip() and seg.strip() not in (".", "..")
    )
    target_dir = (app_settings.videos_dir / clean_folder) if clean_folder else app_settings.videos_dir
    validate_storage_path(target_dir, storage_dir=app_settings.storage_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    video_id = str(uuid.uuid4())
    dest_path = target_dir / f"{video_id}{ext}"
    part_path = target_dir / f"{video_id}.{uuid.uuid4().hex}.part"

    transfers[video_id] = {
        "video_id": video_id,
        "owner_username": current_user["username"],
        "title": Path(raw_name).stem,
        "source": "UPLOAD",
        "status": "DOWNLOADING",
        "stage": "Receiving uploaded file",
        "downloaded_bytes": 0,
        "total_bytes": 0,
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    written = 0
    next_reserve_check = 16 * 1024 * 1024
    reserve_fn = _dep("_ensure_ssd_reserve_available", _ensure_ssd_reserve_available)
    try:
        fh = await asyncio.to_thread(open, part_path, "wb")
        try:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                await asyncio.to_thread(fh.write, chunk)
                written += len(chunk)
                if written >= next_reserve_check:
                    reserve_fn(app_settings, incoming_bytes=0)
                    next_reserve_check = written + 16 * 1024 * 1024
                transfers[video_id]["downloaded_bytes"] = written
        finally:
            await asyncio.to_thread(fh.close)

        await asyncio.to_thread(os.replace, str(part_path), str(dest_path))
    except Exception as exc:
        if part_path.exists():
            part_path.unlink(missing_ok=True)
        transfers[video_id].update({"status": "FAILED", "error": str(exc)})
        raise HTTPException(status_code=500, detail=f"Upload failed: {exc}") from exc

    raw_stem = Path(raw_name).stem
    parsed_meta = parse_media_filename(raw_stem)
    doc = VideoModel(
        video_id=video_id,
        title=raw_stem,
        source="LOCAL",
        local_path=str(dest_path),
        file_size_bytes=written,
        status="LOCAL_READY",
        folder_path=clean_folder,
        owner_username=current_user["username"],
        media_type=parsed_meta.get("media_type"),
        series_name=parsed_meta.get("series_name"),
        season_number=parsed_meta.get("season_number"),
        episode_number=parsed_meta.get("episode_number"),
        release_year=parsed_meta.get("release_year"),
    ).model_dump()
    created = await repo.create_video(doc)

    broker = _get_broker(request)
    await broker.set_transfer(video_id, transfers[video_id])
    meta_job_payload = {
        "video_id": video_id,
        "local_path": str(dest_path),
        "owner_username": current_user["username"],
        "title": raw_stem,
        "source": "UPLOAD",
    }
    await broker.enqueue_job(
        "extract_metadata",
        meta_job_payload,
        local_runner=lambda: run_extract_metadata_job(repo, app_settings, broker, meta_job_payload),
        force_local=_must_run_locally(request),
    )
    return {"status": "uploaded", "video": created}


@router.post("/{video_id}/upload-drive")
async def upload_local_video_to_drive(
    video_id: str,
    request: Request,
    payload: Optional[UploadToDriveRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Stream a local video file to the current user's Google Drive folder."""
    from backend.auth import user_has_permission

    _assert_can_write(current_user)
    if not user_has_permission(current_user, "drive"):
        raise HTTPException(status_code=403, detail="Google Drive access required.")
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found")

    local_path: Optional[Path] = None
    if video.get("local_path"):
        try:
            cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
            if cand.is_file():
                local_path = cand
        except HTTPException:
            local_path = None
    if local_path is None:
        for ext in MEDIA_EXTENSIONS:
            cand = app_settings.videos_dir / f"{clean_id}{ext}"
            if cand.is_file():
                local_path = cand
                break
    if local_path is None or not local_path.is_file():
        raise HTTPException(status_code=400, detail="Local video file not available for upload.")

    username = current_user["username"]
    dc_mod = _dep("drive_catalog", drive_catalog)
    cfg = await dc_mod.get_drive_config(username=username)
    auth_type = str(cfg.get("auth_type") or "").strip().lower()
    if auth_type == "api_key":
        raise HTTPException(
            status_code=400,
            detail="Active auth mode is API Key (read-only). Connect Google Sign-In in Google Drive first.",
        )

    req_acct = (payload.account_id or "").strip() if payload and payload.account_id else ""
    if req_acct:
        try:
            from backend import drive_accounts as _da
        except ImportError:
            import drive_accounts as _da  # type: ignore
        try:
            acct = await _da.get_drive_account(repo, username, req_acct)
            provider = _da.build_provider_for_account(acct)
        except (KeyError, PermissionError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    else:
        provider = await _get_cloud_provider(request, username=username)
    if provider is None or not hasattr(provider, "upload_file"):
        raise HTTPException(
            status_code=400,
            detail="Google Drive is not configured. Open Google Drive and sign in first.",
        )

    req_folder = payload.folder_id if payload else None
    delete_local = bool(payload.delete_local) if payload else False
    target_folder = dc_mod.extract_drive_id(req_folder) if req_folder and str(req_folder).strip().lower() != "root" else None
    if not target_folder and not req_acct and not (req_folder and str(req_folder).strip().lower() == "root"):
        target_folder = (cfg.get("folder_id") or "").strip() or None
        if not target_folder:
            folders = cfg.get("drive_folders") or []
            if folders and isinstance(folders[0], dict):
                target_folder = (folders[0].get("folder_id") or "").strip() or None

    file_size = local_path.stat().st_size
    ext = local_path.suffix or ".mp4"
    raw_title = str(video.get("title") or clean_id).strip()
    upload_name = raw_title if raw_title.lower().endswith(ext.lower()) else f"{raw_title}{ext}"

    transfers = _get_transfers(request)
    transfer_key = f"gdrive-up-{clean_id}"
    if transfers.get(transfer_key, {}).get("status") == "DOWNLOADING":
        return {
            "status": "uploading",
            "video_id": clean_id,
            "transfer_id": transfer_key,
            "folder_id": target_folder or "root",
        }

    transfers[transfer_key] = {
        "video_id": transfer_key,
        "owner_username": username,
        "title": f"Drive Upload · {raw_title}",
        "source": "GDRIVE_UPLOAD",
        "is_hidden": bool(video.get("is_hidden", False)),
        "status": "DOWNLOADING",
        "stage": "Starting Google Drive upload...",
        "downloaded_bytes": 0,
        "total_bytes": file_size,
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    broker = _get_broker(request)
    await broker.set_transfer(transfer_key, transfers[transfer_key])
    run_locally = _must_run_locally(request) or not getattr(broker, "use_redis", False)
    if not run_locally and req_acct and provider is not None and hasattr(provider, "close"):
        try:
            await provider.close()
        except Exception:
            pass
    upload_job_payload = {
        "video_id": clean_id,
        "transfer_id": transfer_key,
        "owner_username": username,
        "account_id": req_acct,
        "is_hidden": bool(video.get("is_hidden", False)),
        "close_provider_override": bool(req_acct and run_locally),
        "local_path": str(local_path),
        "file_size_bytes": file_size,
        "upload_name": upload_name,
        "folder_id": target_folder,
        "delete_local": delete_local,
        "title": raw_title,
    }
    await broker.enqueue_job(
        "upload_drive",
        upload_job_payload,
        local_runner=lambda: run_upload_drive_job(
            repo, app_settings, broker, upload_job_payload, provider_override=provider if run_locally else None
        ),
        force_local=_must_run_locally(request),
    )
    return {
        "status": "uploading",
        "video_id": clean_id,
        "transfer_id": transfer_key,
        "folder_id": target_folder or "root",
    }
