"""Single-item media detail, deletion, progress, flags, and track probing routes."""

from pathlib import Path
import shutil
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException, Request, status

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
    from backend.hls_manager import is_direct_play_compatible
    from backend.metadata import validate_storage_path, validate_video_id
    from backend.permissions import user_has_permission
    from backend.routes.client_sessions import remove_videos_from_all_continue_watching
    from backend.routes.health import invalidate_storage_cache
except ImportError:
    from auth import get_current_user
    from database import get_repository
    from hls_manager import is_direct_play_compatible
    from metadata import validate_storage_path, validate_video_id
    from permissions import user_has_permission
    from routes.client_sessions import remove_videos_from_all_continue_watching  # type: ignore
    from routes.health import invalidate_storage_cache  # type: ignore

from .file_helpers import MEDIA_EXTENSIONS
from .helpers import _assert_can_write, _dep, _get_settings, _video_belongs_to_user
from .recovery import _extract_and_save_metadata
from .schemas import MediaFlagsRequest, WatchProgressRequest

router = APIRouter()


@router.get("/{video_id}")
async def get_media_detail(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Retrieve detailed metadata for a single video item."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item or not _video_belongs_to_user(item, current_user, app_settings):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Media item with ID '{clean_id}' was not found.",
        )
    from .library import sign_item_poster_url
    enriched = sign_item_poster_url(dict(item), str(current_user.get("username") or ""))
    enriched["direct_play_compatible"] = is_direct_play_compatible(enriched)
    return enriched


@router.delete("/{video_id}")
async def delete_media_item(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Delete a media item and its associated metadata."""
    _assert_can_write(current_user)
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item or not _video_belongs_to_user(item, current_user, app_settings):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Media item with ID '{clean_id}' was not found.",
        )

    await repo.delete_video(clean_id)

    if item.get("local_path"):
        try:
            p = validate_storage_path(item["local_path"], storage_dir=app_settings.storage_dir)
            if p.is_file():
                p.unlink()
        except Exception:
            pass

    try:
        meta_dir = app_settings.metadata_dir / clean_id
        validate_storage_path(meta_dir, storage_dir=app_settings.storage_dir)
        if meta_dir.exists():
            shutil.rmtree(meta_dir, ignore_errors=True)
    except Exception:
        pass

    try:
        await remove_videos_from_all_continue_watching(repo, {clean_id})
    except Exception:
        pass
    invalidate_storage_cache()

    return {"deleted": True, "video_id": clean_id}


@router.post("/{video_id}/progress")
async def save_watch_progress(
    video_id: str,
    payload: WatchProgressRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Persist playback resume position and watched flag for a video."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item or not _video_belongs_to_user(item, current_user, app_settings):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Media item with ID '{clean_id}' was not found.",
        )

    pos = max(0.0, float(payload.position_seconds))
    duration = float(payload.duration_seconds) if payload.duration_seconds is not None else float(item.get("duration_seconds") or 0.0)
    watched = payload.watched
    if watched is None:
        watched = bool(duration > 0 and pos >= duration * 0.92)

    updates: Dict[str, Any] = {"last_position_seconds": round(pos, 2), "watched": watched}
    if duration > 0 and not item.get("duration_seconds"):
        updates["duration_seconds"] = round(duration, 2)

    updated = await repo.update_video(clean_id, updates)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Media item with ID '{clean_id}' was not found.")
    return {
        "video_id": clean_id,
        "last_position_seconds": updated.get("last_position_seconds", pos),
        "watched": updated.get("watched", watched),
        "duration_seconds": updated.get("duration_seconds", duration),
    }


@router.post("/{video_id}/flags")
async def update_media_flags(
    video_id: str,
    payload: MediaFlagsRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Update favorite, watch_later, watched, or folder_path flags."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item or not _video_belongs_to_user(item, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Media item with ID '{clean_id}' was not found.")
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        return item
    if "is_hidden" in updates:
        if not user_has_permission(current_user, "vault"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Private Vault permission required to change visibility.",
            )
        updates["is_hidden"] = bool(updates["is_hidden"])
        invalidate_storage_cache()

    updated = await repo.update_video(clean_id, updates)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Media item with ID '{clean_id}' was not found.")
    return updated


@router.post("/{video_id}/probe")
async def probe_and_extract_tracks(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Re-probe a local media file and extract audio/subtitle tracks & sprites."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    local_path = None
    if video.get("local_path"):
        cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
        if cand.is_file():
            local_path = cand
    if not local_path:
        for ext in MEDIA_EXTENSIONS:
            cand = app_settings.videos_dir / f"{clean_id}{ext}"
            if cand.is_file():
                local_path = cand
                break

    if not local_path:
        raise HTTPException(
            status_code=400,
            detail="Track probing requires a locally downloaded file. Save the video locally first.",
        )

    await _dep("_extract_and_save_metadata", _extract_and_save_metadata)(repo, app_settings, clean_id, local_path)
    updated = await repo.get_by_id(clean_id)
    return updated or video
