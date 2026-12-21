"""Catalog disk reconciliation and new-server auto-reset helpers."""

import asyncio
from datetime import datetime
import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Optional, Set
import uuid

try:
    from backend.routes.client_sessions import (
        clear_all_continue_watching,
        remove_videos_from_all_continue_watching,
    )
    from backend.routes.health import invalidate_storage_cache
except ImportError:
    from routes.client_sessions import (  # type: ignore
        clear_all_continue_watching,
        remove_videos_from_all_continue_watching,
    )
    from routes.health import invalidate_storage_cache  # type: ignore

from .file_helpers import _resolve_local_media_path

logger = logging.getLogger("driveconnector.media")

SERVER_INSTANCE_FILE = ".server_instance_id"
SERVER_INSTANCE_SETTING_KEY = "server_instance_fingerprint"


async def reconcile_catalog_with_disk(
    repo: Any,
    app_settings: Any,
    active_transfers: Optional[Dict[str, Any]] = None,
) -> Dict[str, int]:
    """Prune orphan non-Drive records missing on disk and downgrade missing Drive cache entries."""
    if repo is None:
        return {"pruned_orphans": 0, "downgraded_cloud": 0}

    active_statuses = {"DOWNLOADING", "PROCESSING", "UPLOADING", "QUEUED", "PAUSED"}
    active_ids: Set[str] = set()
    if isinstance(active_transfers, dict):
        for t in active_transfers.values():
            if not isinstance(t, dict):
                continue
            if str(t.get("status") or "").upper() in active_statuses:
                vid = str(t.get("video_id") or "").strip()
                if vid:
                    active_ids.add(vid)

    all_items: List[Dict[str, Any]] = []
    skip_idx = 0
    while True:
        try:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500, include_hidden=True)
        except TypeError:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500)
        if not page_items:
            break
        all_items.extend(page_items)
        skip_idx += len(page_items)
        if skip_idx >= int(total_cnt or 0) or len(page_items) < 500:
            break

    pruned_orphans = 0
    downgraded_cloud = 0
    removed_ids: Set[str] = set()

    for item in all_items:
        vid = str(item.get("video_id") or "").strip()
        if not vid or vid in active_ids:
            continue
        local_file = _resolve_local_media_path(item, app_settings)
        is_drive = bool(item.get("drive_file_id")) or str(item.get("source") or "").upper() == "GDRIVE"
        status_val = str(item.get("status") or "").upper()
        if is_drive:
            if local_file is None and (item.get("local_path") or status_val in {"LOCAL_READY", "READY"}):
                await repo.update_video(vid, {"status": "REMOTE_ONLY", "local_path": None})
                downgraded_cloud += 1
        else:
            has_declared_path = bool(str(item.get("local_path") or "").strip())
            if status_val in {"FAILED", "CANCELLED"} or (
                has_declared_path
                and local_file is None
                and status_val in {"LOCAL_READY", "READY", "DOWNLOADING", "PROCESSING"}
            ):
                if await repo.delete_video(vid):
                    pruned_orphans += 1
                    removed_ids.add(vid)

    if removed_ids:
        try:
            await remove_videos_from_all_continue_watching(repo, removed_ids)
        except Exception as exc:
            logger.debug("Continue Watching cleanup after reconcile skipped: %s", exc)

    if pruned_orphans > 0 or downgraded_cloud > 0:
        invalidate_storage_cache()

    return {"pruned_orphans": pruned_orphans, "downgraded_cloud": downgraded_cloud}


async def auto_reset_catalog_on_new_server(
    repo: Any,
    app_settings: Any,
    transfers: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Auto-reset the media catalog when a database moves to a new server, keeping users & Drive data."""
    if repo is None:
        return {"status": "unavailable", "reset": False, "deleted_videos": 0, "cleared_continue_watching": 0}

    storage_dir = Path(app_settings.storage_dir)
    marker_path = storage_dir / SERVER_INSTANCE_FILE

    def _read_or_create_marker() -> str:
        storage_dir.mkdir(parents=True, exist_ok=True)
        if marker_path.is_file():
            existing_id = marker_path.read_text(encoding="utf-8").strip()
            if existing_id:
                return existing_id
        new_id = uuid.uuid4().hex
        tmp_path = storage_dir / f"{SERVER_INSTANCE_FILE}.tmp"
        tmp_path.write_text(new_id, encoding="utf-8")
        os.replace(str(tmp_path), str(marker_path))
        return new_id

    local_id = await asyncio.to_thread(_read_or_create_marker)
    stored = await repo.get_setting(SERVER_INSTANCE_SETTING_KEY)
    prev_id = str(stored.get("instance_id") or "").strip() if isinstance(stored, dict) else ""

    if not prev_id:
        await repo.save_setting(
            SERVER_INSTANCE_SETTING_KEY,
            {
                "instance_id": local_id,
                "storage_dir": str(storage_dir.resolve()),
                "registered_at": datetime.utcnow().isoformat(),
            },
        )
        return {
            "status": "registered",
            "reset": False,
            "instance_id": local_id,
            "deleted_videos": 0,
            "cleared_continue_watching": 0,
        }

    if prev_id == local_id:
        return {
            "status": "unchanged",
            "reset": False,
            "instance_id": local_id,
            "deleted_videos": 0,
            "cleared_continue_watching": 0,
        }

    # Safety guard: refuse destructive catalog wipe unless explicitly opted in via ALLOW_AUTO_CATALOG_RESET=true
    if not getattr(app_settings, "ALLOW_AUTO_CATALOG_RESET", False):
        logger.warning(
            "Server instance ID changed (%s -> %s) but ALLOW_AUTO_CATALOG_RESET is false; preserving catalog.",
            prev_id[:8],
            local_id[:8],
        )
        return {
            "status": "mismatch_preserved",
            "reset": False,
            "instance_id": local_id,
            "previous_instance_id": prev_id,
            "deleted_videos": 0,
            "cleared_continue_watching": 0,
        }

    deleted_videos = 0
    if hasattr(repo, "videos_col") and repo.videos_col is not None:
        res = await repo.videos_col.delete_many({})
        deleted_videos = int(getattr(res, "deleted_count", 0) or 0)
    else:
        all_ids: List[str] = []
        skip_idx = 0
        while True:
            try:
                page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500, include_hidden=True)
            except TypeError:
                page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500)
            if not page_items:
                break
            for it in page_items:
                vid = str(it.get("video_id") or "").strip()
                if vid:
                    all_ids.append(vid)
            skip_idx += len(page_items)
            if skip_idx >= int(total_cnt or 0) or len(page_items) < 500:
                break
        for vid in all_ids:
            if await repo.delete_video(vid):
                deleted_videos += 1

    cw_cleared = await clear_all_continue_watching(repo)
    if transfers is not None:
        transfers.clear()
    invalidate_storage_cache()

    await repo.save_setting(
        SERVER_INSTANCE_SETTING_KEY,
        {
            "instance_id": local_id,
            "previous_instance_id": prev_id,
            "storage_dir": str(storage_dir.resolve()),
            "registered_at": str(stored.get("registered_at") or datetime.utcnow().isoformat())
            if isinstance(stored, dict)
            else datetime.utcnow().isoformat(),
            "migrated_at": datetime.utcnow().isoformat(),
            "last_reset_deleted_videos": deleted_videos,
        },
    )
    return {
        "status": "migrated_reset",
        "reset": True,
        "previous_instance_id": prev_id,
        "instance_id": local_id,
        "deleted_videos": deleted_videos,
        "cleared_continue_watching": cw_cleared,
    }
