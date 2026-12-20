"""Per-browser client session tracking, IP change logging, and isolated Continue Watching."""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

try:
    from backend.auth import get_current_user, require_admin
    from backend.config import settings as global_settings
    from backend.routes.client_sessions_store import (
        _INDEX_KEY,
        _MAX_CONTINUE_ITEMS,
        _PROFILE_PREFIX,
        _SESSION_LOCK,
        _active_continue_items,
        _get_repo,
        _load_or_create_profile,
        _resolve_requested_client_id,
        _serialize_profile,
        clear_all_continue_watching,
        remove_videos_from_all_continue_watching,
    )
except ImportError:
    from auth import get_current_user, require_admin
    from config import settings as global_settings
    from routes.client_sessions_store import (  # type: ignore
        _INDEX_KEY,
        _MAX_CONTINUE_ITEMS,
        _PROFILE_PREFIX,
        _SESSION_LOCK,
        _active_continue_items,
        _get_repo,
        _load_or_create_profile,
        _resolve_requested_client_id,
        _serialize_profile,
        clear_all_continue_watching,
        remove_videos_from_all_continue_watching,
    )

router = APIRouter(
    prefix="/api/client",
    tags=["client-sessions"],
    dependencies=[Depends(get_current_user)],
)


class ClientSessionRegisterRequest(BaseModel):
    client_id: Optional[str] = None
    language: Optional[str] = Field(None, max_length=64)
    timezone: Optional[str] = Field(None, max_length=96)
    platform: Optional[str] = Field(None, max_length=64)
    screen: Optional[str] = Field(None, max_length=32)


class ContinueWatchingItemRequest(BaseModel):
    client_id: Optional[str] = None
    item_id: str = Field(..., min_length=1, max_length=160)
    title: str = Field(..., min_length=1, max_length=256)
    source_type: str = Field("library", max_length=32)
    position_seconds: float = Field(..., ge=0.0)
    duration_seconds: float = Field(0.0, ge=0.0)
    watched: bool = False
    poster_url: Optional[str] = Field(None, max_length=512)
    infohash: Optional[str] = Field(None, max_length=64)
    file_idx: int = Field(0, ge=0)
    media_type: Optional[str] = Field(None, max_length=24)
    imdb_id: Optional[str] = Field(None, max_length=64)


@router.post("/session")
async def register_client_session(
    request: Request,
    payload: Optional[ClientSessionRegisterRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Register/refresh this browser's profile, IP log, and per-browser Continue Watching state."""
    repo = _get_repo(request)
    client_id = _resolve_requested_client_id(
        request, payload.client_id if payload else None, current_user=current_user
    )
    is_admin = str(current_user.get("role") or "").lower() == "admin"
    async with _SESSION_LOCK:
        profile, is_new, ip_updated = await _load_or_create_profile(
            repo, client_id, request, meta=payload, count_visit=not is_admin, skip_telemetry=is_admin
        )
    res = _serialize_profile(profile, include_continue=True)
    res["is_new_browser"] = is_new
    res["ip_updated"] = ip_updated
    return res


@router.get("/sessions", dependencies=[Depends(require_admin)])
async def list_client_sessions(request: Request) -> Dict[str, Any]:
    """List known browsers and their logged IP histories."""
    repo = _get_repo(request)
    idx_doc = await repo.get_setting(_INDEX_KEY) or {}
    ids = list(idx_doc.get("client_ids") or [])
    profiles: List[Dict[str, Any]] = []
    for cid in ids:
        doc = await repo.get_setting(f"{_PROFILE_PREFIX}{cid}")
        if doc and not doc.get("is_admin_profile"):
            profiles.append(_serialize_profile(doc, include_continue=False))
    profiles.sort(key=lambda p: str(p.get("last_seen") or ""), reverse=True)
    return {"count": len(profiles), "sessions": profiles}


@router.get("/continue-watching")
async def get_browser_continue_watching(
    request: Request,
    client_id: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return Continue Watching items isolated to the requesting browser."""
    repo = _get_repo(request)
    resolved_id = _resolve_requested_client_id(request, query_id=client_id, current_user=current_user)
    stored = await repo.get_setting(f"{_PROFILE_PREFIX}{resolved_id}")
    items = _active_continue_items(stored) if stored else []
    return {"client_id": resolved_id, "count": len(items), "items": items}


@router.post("/continue-watching")
async def save_browser_continue_watching(
    payload: ContinueWatchingItemRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Upsert playback progress for this browser only."""
    repo = _get_repo(request)
    resolved_id = _resolve_requested_client_id(
        request, body_id=payload.client_id, current_user=current_user
    )
    existing = await repo.get_by_id(payload.item_id)
    if existing and bool(existing.get("is_hidden")):
        app_state = getattr(getattr(request, "app", None), "state", None)
        cur_settings = getattr(app_state, "settings", global_settings) if app_state else global_settings
        disable_auth = bool(getattr(cur_settings, "DISABLE_AUTH", False))
        is_admin = bool(
            current_user.get("role") == "admin"
            or current_user.get("username") == getattr(cur_settings, "ADMIN_USERNAME", "admin")
        )
        owner = (existing.get("owner_username") or "").strip()
        if disable_auth or is_admin or (owner and owner == current_user.get("username")):
            stored = await repo.get_setting(f"{_PROFILE_PREFIX}{resolved_id}")
            active = _active_continue_items(stored) if stored else []
            return {"status": "skipped_hidden", "client_id": resolved_id, "count": len(active), "items": active}
    now_iso = datetime.now(timezone.utc).isoformat()
    is_finished = bool(
        payload.watched
        or (payload.duration_seconds > 0 and (payload.position_seconds / payload.duration_seconds) >= 0.95)
    )

    is_admin_user = str(current_user.get("role") or "").lower() == "admin"
    async with _SESSION_LOCK:
        profile, _, _ = await _load_or_create_profile(
            repo, resolved_id, request, count_visit=False, skip_telemetry=is_admin_user
        )
        items = [
            entry for entry in (profile.get("continue_watching") or []) if entry.get("item_id") != payload.item_id
        ]
        if not is_finished and payload.position_seconds > 5.0:
            items.append({
                "item_id": payload.item_id,
                "title": payload.title,
                "source_type": payload.source_type,
                "position_seconds": round(float(payload.position_seconds), 2),
                "duration_seconds": round(float(payload.duration_seconds or 0.0), 2),
                "watched": False,
                "poster_url": payload.poster_url,
                "infohash": payload.infohash,
                "file_idx": int(payload.file_idx or 0),
                "media_type": payload.media_type,
                "imdb_id": payload.imdb_id,
                "updated_at": now_iso,
            })
        items.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
        profile["continue_watching"] = items[:_MAX_CONTINUE_ITEMS]
        await repo.save_setting(f"{_PROFILE_PREFIX}{resolved_id}", profile)

    active = _active_continue_items(profile)
    return {"client_id": resolved_id, "saved": True, "count": len(active), "items": active}


@router.delete("/continue-watching/{item_id}")
async def remove_browser_continue_watching(
    item_id: str,
    request: Request,
    client_id: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove an item from this browser's Continue Watching list."""
    repo = _get_repo(request)
    resolved_id = _resolve_requested_client_id(
        request, query_id=client_id, current_user=current_user
    )
    if not item_id.strip():
        raise HTTPException(status_code=400, detail="Invalid item_id")

    async with _SESSION_LOCK:
        stored = await repo.get_setting(f"{_PROFILE_PREFIX}{resolved_id}")
        if not stored:
            return {"client_id": resolved_id, "removed": False, "item_id": item_id, "items": []}
        profile = dict(stored)
        profile.pop("_id", None)
        before = list(profile.get("continue_watching") or [])
        after = [entry for entry in before if entry.get("item_id") != item_id]
        profile["continue_watching"] = after
        await repo.save_setting(f"{_PROFILE_PREFIX}{resolved_id}", profile)

    active = _active_continue_items(profile)
    return {
        "client_id": resolved_id,
        "removed": len(after) < len(before),
        "item_id": item_id,
        "items": active,
    }


__all__ = [
    "router",
    "_INDEX_KEY",
    "ClientSessionRegisterRequest",
    "ContinueWatchingItemRequest",
    "clear_all_continue_watching",
    "remove_videos_from_all_continue_watching",
    "list_client_sessions",
]
