"""Media listing, folder summaries, bulk actions, and Drive local cache clearing."""

import math
import re
from typing import Any, Dict, List, Optional, Set
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request

try:
    from backend.auth import create_signed_media_params, get_current_user
    from backend.database import get_repository
    from backend.metadata import validate_storage_path, validate_video_id
    from backend.permissions import user_has_permission
    from backend.routes.client_sessions import remove_videos_from_all_continue_watching
    from backend.routes.health import invalidate_storage_cache
except ImportError:
    from auth import create_signed_media_params, get_current_user
    from database import get_repository
    from metadata import validate_storage_path, validate_video_id
    from permissions import user_has_permission
    from routes.client_sessions import remove_videos_from_all_continue_watching  # type: ignore
    from routes.health import invalidate_storage_cache  # type: ignore

from .file_helpers import _cleanup_video_disk_artifacts
from .helpers import _assert_can_write, _get_settings, _is_admin_user, _video_belongs_to_user
from .schemas import BulkActionRequest

router = APIRouter()


def sign_item_poster_url(item: Dict[str, Any], username: str) -> Dict[str, Any]:
    """Ensure local /metadata/{id}/poster.jpg URLs carry a signed query so Web/Mobile <img> tags never 401."""
    vid = str(item.get("video_id") or "").strip()
    if not vid or not username:
        return item
    raw_poster = str(item.get("poster_url") or "").strip()
    st = str(item.get("status") or "").upper()
    # Auto-assign on-demand poster endpoint for ready local videos that don't yet have poster_url stored
    if not raw_poster and (item.get("local_path") or st in ("LOCAL_READY", "READY")):
        raw_poster = f"/metadata/{vid}/poster.jpg"
    if raw_poster.startswith("/metadata/") and "sig=" not in raw_poster:
        sig = create_signed_media_params(vid, username, scope="media", ttl_seconds=3600)
        qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
        sep = "&" if "?" in raw_poster else "?"
        out = dict(item)
        out["poster_url"] = f"{raw_poster}{sep}{qs}"
        return out
    return item


async def list_media(
    request: Request,
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=500),
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    owner: Optional[str] = Query(None),
    include_hidden: bool = Query(False),
    only_hidden: bool = Query(False),
    exclude_source: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """List cataloged media items for the current user (or all users for admins)."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    skip = (page - 1) * limit
    is_admin = _is_admin_user(current_user, app_settings)
    if is_admin:
        filter_owner = owner.strip() if owner and owner.strip() else None
        include_unowned = True
    else:
        filter_owner = current_user["username"]
        include_unowned = False
    can_vault = is_admin or user_has_permission(current_user, "vault")
    effective_include_hidden = bool(include_hidden and can_vault)
    effective_only_hidden = bool(only_hidden and can_vault)
    if only_hidden and not can_vault:
        return {"items": [], "page": page, "limit": limit, "total": 0, "total_pages": 1}
    try:
        items, total = await repo.list_videos(
            skip=skip,
            limit=limit,
            status=status,
            search=search,
            owner_username=filter_owner,
            include_unowned=include_unowned,
            include_hidden=effective_include_hidden,
            only_hidden=effective_only_hidden,
            exclude_source=exclude_source,
        )
    except TypeError:
        items, total = await repo.list_videos(
            skip=skip,
            limit=limit,
            status=status,
            search=search,
            owner_username=filter_owner,
            include_unowned=include_unowned,
            include_hidden=effective_include_hidden,
            only_hidden=effective_only_hidden,
        )
        if exclude_source:
            ex_src = exclude_source.strip().upper()
            items = [v for v in items if str(v.get("source") or "").upper() != ex_src]
            total = len(items)

    uname = str(current_user.get("username") or "")
    items = [sign_item_poster_url(it, uname) for it in items]
    total_pages = math.ceil(total / limit) if total > 0 else 1

    return {
        "items": items,
        "page": page,
        "limit": limit,
        "total": total,
        "total_pages": total_pages,
    }


@router.get("/folders")
async def list_media_folders(
    request: Request,
    include_hidden: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return folder/collection summaries aggregated from the user's catalog."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = _is_admin_user(current_user, app_settings)
    if include_hidden and not is_admin:
        if not user_has_permission(current_user, "vault"):
            raise HTTPException(status_code=403, detail="Your account does not have Vault access.")
    items, _ = await repo.list_videos(
        skip=0,
        limit=5000,
        owner_username=None if is_admin else current_user["username"],
        include_unowned=is_admin,
        include_hidden=include_hidden,
    )
    folder_map: Dict[str, Dict[str, Any]] = {}
    internal_id_folder_re = re.compile(r"^(?:discover|stremio)-[0-9a-f]{8,}(?:-\d+)?$", re.IGNORECASE)
    for item in items:
        raw_fp = (item.get("folder_path") or "").strip().strip("/")
        if not raw_fp:
            continue
        first_seg = raw_fp.split("/")[0]
        fp = "Downloads" if (internal_id_folder_re.match(raw_fp) or internal_id_folder_re.match(first_seg)) else raw_fp
        if fp not in folder_map:
            folder_map[fp] = {
                "path": fp,
                "name": fp.split("/")[-1],
                "count": 0,
                "poster_url": item.get("poster_url"),
            }
        folder_map[fp]["count"] += 1
        if not folder_map[fp]["poster_url"] and item.get("poster_url"):
            folder_map[fp]["poster_url"] = item.get("poster_url")
    folders = sorted(folder_map.values(), key=lambda x: x["path"].lower())
    return {"folders": folders}


@router.post("/bulk")
async def bulk_media_action(
    payload: BulkActionRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Apply a batch action (favorite, watch_later, watched, delete, download) to selected videos."""
    from .cloud_download import download_cloud_media_to_local

    action = payload.action.strip().lower()
    allowed = {"delete", "favorite", "unfavorite", "watch_later", "unwatch_later", "watched", "unwatched", "download"}
    if action not in allowed:
        raise HTTPException(status_code=400, detail=f"Unsupported bulk action: {action}")
    if action in {"delete", "download"}:
        from .helpers import _assert_can_write as _assert_bulk_write
        _assert_bulk_write(current_user)

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    processed = 0
    failed: List[str] = []
    deleted_ids: Set[str] = set()

    for raw_id in payload.video_ids:
        try:
            clean_id = validate_video_id(raw_id)
            item = await repo.get_by_id(clean_id)
            if not item or not _video_belongs_to_user(item, current_user, app_settings):
                failed.append(raw_id)
                continue
            if action == "delete":
                await repo.delete_video(clean_id)
                _cleanup_video_disk_artifacts(app_settings, clean_id)
                if item.get("local_path"):
                    try:
                        p = validate_storage_path(item["local_path"], storage_dir=app_settings.storage_dir)
                        if p.is_file():
                            p.unlink()
                    except Exception:
                        pass
                deleted_ids.add(clean_id)
                processed += 1
            elif action in ("favorite", "unfavorite"):
                if await repo.update_video(clean_id, {"is_favorite": action == "favorite"}):
                    processed += 1
            elif action in ("watch_later", "unwatch_later"):
                if await repo.update_video(clean_id, {"watch_later": action == "watch_later"}):
                    processed += 1
            elif action in ("watched", "unwatched"):
                if await repo.update_video(clean_id, {"watched": action == "watched"}):
                    processed += 1
            elif action == "download":
                await download_cloud_media_to_local(clean_id, request, current_user=current_user)
                processed += 1
        except Exception:
            failed.append(raw_id)

    if deleted_ids:
        try:
            await remove_videos_from_all_continue_watching(repo, deleted_ids)
        except Exception:
            pass
        invalidate_storage_cache()

    return {"action": action, "processed": processed, "failed": failed}


@router.post("/clear-cache")
async def clear_cloud_local_cache(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Delete locally cached video payloads for GDRIVE items belonging to current user."""
    _assert_can_write(current_user)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = _is_admin_user(current_user, app_settings)
    try:
        items, _ = await repo.list_videos(
            skip=0,
            limit=5000,
            owner_username=None if is_admin else current_user["username"],
            include_unowned=is_admin,
            include_hidden=True,
        )
    except TypeError:
        items, _ = await repo.list_videos(
            skip=0,
            limit=5000,
            owner_username=None if is_admin else current_user["username"],
            include_unowned=is_admin,
        )

    cleared_count = 0
    freed_bytes = 0
    for item in items:
        if item.get("source") != "GDRIVE" or not item.get("local_path"):
            continue
        try:
            lp = validate_storage_path(item["local_path"], storage_dir=app_settings.storage_dir)
            if lp.is_file():
                freed_bytes += lp.stat().st_size
                lp.unlink()
            await repo.update_video(item["video_id"], {"status": "REMOTE_ONLY", "local_path": None})
            cleared_count += 1
        except Exception:
            pass

    if cleared_count > 0:
        invalidate_storage_cache()

    return {"cleared_count": cleared_count, "freed_bytes": freed_bytes}


@router.post("/vault/move-drive-to-vault", include_in_schema=False)
async def move_all_drive_videos_to_vault(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Move all currently public Google Drive videos into the Private Vault (is_hidden=True)."""
    app_settings = _get_settings(request)
    is_admin = _is_admin_user(current_user, app_settings)
    if not (is_admin or user_has_permission(current_user, "vault")):
        raise HTTPException(status_code=403, detail="Private Vault permission required.")
    repo = getattr(request.app.state, "repository", None) or get_repository()
    items, _ = await repo.list_videos(
        skip=0,
        limit=5000,
        owner_username=None if is_admin else current_user["username"],
        include_unowned=is_admin,
        include_hidden=False,
    )
    moved = 0
    for item in items:
        src = str(item.get("source") or "").upper()
        if src in ("GDRIVE", "DRIVE") or item.get("drive_file_id"):
            await repo.update_video(item["video_id"], {"is_hidden": True})
            moved += 1
    if moved > 0:
        invalidate_storage_cache()
    return {"moved_count": moved}
