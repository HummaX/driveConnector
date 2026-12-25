"""Pause, resume, and cancel handlers for Discover torrent transfers."""

import asyncio
from datetime import datetime, timezone
import shutil
from typing import Any, Dict, Optional

from fastapi import HTTPException, Request
import httpx

try:
    from backend.database import get_repository
    from backend.torrent_client import (
        delete_torrent,
        effective_torrent_client_url,
        pause_torrent,
        resume_torrent,
        set_torrent_file_priority,
    )
except ImportError:
    from database import get_repository
    from torrent_client import (
        delete_torrent,
        effective_torrent_client_url,
        pause_torrent,
        resume_torrent,
        set_torrent_file_priority,
    )

from .helpers import (
    _dep,
    _effective_stream_engine_url,
    _get_download_tasks,
    _get_settings,
    _get_transfers,
    _is_admin_user,
)
from .torrent_paths import _active_torrent_siblings
from .torrent_watcher import _spawn_torrent_watcher


async def pause_torrent_transfer(request: Request, video_id: str) -> Dict[str, Any]:
    """Pause an active torrent transfer."""
    transfers = _get_transfers(request)
    entry = transfers.get(video_id)
    if not entry:
        raise HTTPException(status_code=404, detail="Transfer not found.")
    if entry.get("engine") not in {"torrent_client", "qbittorrent"} or not entry.get("infohash"):
        raise HTTPException(status_code=400, detail="This download cannot be paused.")
    torrent_url = effective_torrent_client_url(_get_settings(request))
    if not torrent_url or not await _dep("pause_torrent", pause_torrent)(torrent_url, entry["infohash"]):
        raise HTTPException(status_code=502, detail="Failed to pause download.")
    entry.update({
        "status": "PAUSED",
        "stage": "Paused",
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    })
    return {"paused": True, "transfer": entry}


async def resume_torrent_transfer(request: Request, video_id: str) -> Dict[str, Any]:
    """Resume a paused torrent transfer and ensure its watcher is active."""
    transfers = _get_transfers(request)
    entry = transfers.get(video_id)
    if not entry:
        raise HTTPException(status_code=404, detail="Transfer not found.")
    if entry.get("engine") not in {"torrent_client", "qbittorrent"} or not entry.get("infohash"):
        raise HTTPException(status_code=400, detail="This download cannot be resumed.")
    app_settings = _get_settings(request)
    torrent_url = effective_torrent_client_url(app_settings)
    if not torrent_url or not await _dep("resume_torrent", resume_torrent)(torrent_url, entry["infohash"]):
        raise HTTPException(status_code=502, detail="Failed to resume download.")
    entry.update({
        "status": "DOWNLOADING",
        "stage": "Resuming download...",
        "updated_at": datetime.now(timezone.utc).isoformat(),
    })
    tasks = _get_download_tasks(request)
    existing_task = tasks.pop(video_id, None)
    if existing_task is not None and not existing_task.done():
        existing_task.cancel()
    repo = getattr(request.app.state, "repository", None) or get_repository()
    _dep("_spawn_torrent_watcher", _spawn_torrent_watcher)(
        request,
        repo,
        app_settings,
        transfers,
        torrent_url,
        video_id,
        entry["infohash"],
        int(entry.get("file_idx") or 0),
        poster_url=entry.get("poster_url"),
    )
    return {"resumed": True, "transfer": entry}


async def cancel_torrent_transfer(
    request: Request,
    video_id: str,
    current_user: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Cancel an active transfer, remove torrent/temp files, and clean unfinished DB record."""
    transfers = _get_transfers(request)
    app_settings = _get_settings(request)
    entry = transfers.get(video_id)
    tasks = _get_download_tasks(request)
    task = tasks.pop(video_id, None)

    infohash = (entry or {}).get("infohash")
    engine = (entry or {}).get("engine")
    if not infohash and video_id.startswith(("discover-", "stremio-")) and len(video_id.split("-")) >= 2:
        infohash = None

    if entry is not None:
        entry["status"] = "CANCELLED"
    if task is not None and not task.done():
        task.cancel()

    if infohash:
        torrent_url = effective_torrent_client_url(app_settings)
        if engine in {"torrent_client", "qbittorrent"} and torrent_url:
            other_active = _active_torrent_siblings(transfers, infohash, exclude_video_id=video_id)
            if other_active:
                await _dep("set_torrent_file_priority", set_torrent_file_priority)(
                    torrent_url,
                    infohash,
                    [int((entry or {}).get("file_idx") or 0)],
                    0,
                )
            else:
                await _dep("delete_torrent", delete_torrent)(torrent_url, infohash, delete_files=True)
        elif engine not in {"torrent_client", "qbittorrent"}:
            try:
                engine_base = _dep("_effective_stream_engine_url", _effective_stream_engine_url)(app_settings)
                async with _dep("httpx", httpx).AsyncClient(timeout=2.0, follow_redirects=True) as client:
                    await client.get(f"{engine_base}/{infohash}/remove")
            except Exception:
                pass

    for part_file in app_settings.videos_dir.glob(f"{video_id}.*.part"):
        try:
            part_file.unlink()
        except Exception:
            pass
    job_dir = app_settings.videos_dir / video_id
    if job_dir.is_dir():
        await asyncio.to_thread(shutil.rmtree, str(job_dir), True)

    transfers.pop(video_id, None)
    broker = getattr(request.app.state, "transfer_broker", None)
    if broker is not None and hasattr(broker, "delete_transfer"):
        try:
            await broker.delete_transfer(video_id)
        except Exception:
            pass

    repo = getattr(request.app.state, "repository", None) or get_repository()
    existing_doc = await repo.get_by_id(video_id)
    if existing_doc and existing_doc.get("status") != "LOCAL_READY":
        try:
            await repo.delete_video(video_id)
        except Exception:
            pass

    is_admin = current_user is None or _is_admin_user(current_user, app_settings)
    from backend.auth import user_has_permission

    can_vault = bool(is_admin or (current_user is not None and user_has_permission(current_user, "vault")))
    if broker is not None and hasattr(broker, "list_transfers") and current_user is not None:
        visible = await broker.list_transfers(current_user.get("username") or "", is_admin, include_hidden=can_vault)
    elif is_admin:
        visible = list(transfers.values())
    else:
        uname = current_user.get("username") if current_user else ""
        visible = [
            v
            for v in transfers.values()
            if v.get("owner_username") == uname and (can_vault or not v.get("is_hidden"))
        ]

    return {"cancelled": True, "video_id": video_id, "transfers": visible}
