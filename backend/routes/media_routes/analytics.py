"""Playback telemetry ingestion and Admin playback analytics routes."""

from pathlib import Path
from typing import Any, Dict

from fastapi import APIRouter, Depends, Request

try:
    from backend.analytics import playback_analytics
    from backend.auth import get_current_user, require_admin
    from backend.database import get_repository
except ImportError:
    from analytics import playback_analytics  # type: ignore
    from auth import get_current_user, require_admin
    from database import get_repository

from .helpers import _get_settings, _get_transfers
from .schemas import PlaybackTelemetryRequest

router = APIRouter()


@router.post("/telemetry/playback")
async def record_playback_telemetry(
    payload: PlaybackTelemetryRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Record client playback startup latency, rebuffer count, or errors for Admin analytics."""
    event = playback_analytics.record_event(
        username=str(current_user.get("username") or "user"),
        video_id=payload.video_id,
        startup_ms=payload.startup_ms,
        rebuffer_count=payload.rebuffer_count,
        error_message=payload.error_message,
        quality=payload.quality,
        platform=payload.platform,
    )
    return {"recorded": True, "event": event}


@router.get("/admin/analytics")
async def admin_playback_analytics(
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Return server playback health metrics, bandwidth, and per-user storage quotas."""
    hls_mgr = getattr(request.app.state, "hls_manager", None)
    active_hls = len(getattr(hls_mgr, "sessions", {}) or {})
    transfers = _get_transfers(request)
    summary = playback_analytics.summary(active_hls_streams=active_hls, transfers=transfers)

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    default_quota = int(getattr(app_settings, "USER_STORAGE_QUOTA_BYTES", 50 * 1024 * 1024 * 1024) or (50 * 1024**3))
    user_buckets: Dict[str, Dict[str, Any]] = {}
    try:
        try:
            items, _ = await repo.list_videos(skip=0, limit=5000, include_hidden=True)
        except TypeError:
            items, _ = await repo.list_videos(skip=0, limit=5000)
        for item in items:
            owner = str(item.get("owner_username") or "admin")
            bucket = user_buckets.setdefault(
                owner,
                {
                    "username": owner,
                    "video_count": 0,
                    "local_bytes": 0,
                    "cloud_bytes": 0,
                    "total_bytes": 0,
                    "quota_bytes": default_quota,
                },
            )
            lp = str(item.get("local_path") or "")
            has_local = bool(lp) and Path(lp).is_file()
            is_cloud = str(item.get("status") or "").upper() == "REMOTE_ONLY"
            if has_local:
                sz = max(0, int(item.get("file_size_bytes") or 0))
                bucket["video_count"] += 1
                bucket["local_bytes"] += sz
                bucket["total_bytes"] += sz
            elif is_cloud:
                sz = max(0, int(item.get("file_size_bytes") or 0))
                bucket["video_count"] += 1
                bucket["cloud_bytes"] += sz
                bucket["total_bytes"] += sz
    except Exception:
        pass

    user_storage = sorted(user_buckets.values(), key=lambda x: x["total_bytes"], reverse=True)
    return {**summary, "user_storage": user_storage}
