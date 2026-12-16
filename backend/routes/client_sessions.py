"""Per-browser client session tracking, IP change logging, and isolated Continue Watching."""

import asyncio
from datetime import datetime, timezone
import re
from typing import Any, Dict, List, Optional, Set
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

try:
    from backend.auth import extract_client_ip, get_current_user, require_admin
    from backend.config import settings as global_settings
    from backend.database import get_repository
except ImportError:
    from auth import extract_client_ip, get_current_user, require_admin
    from config import settings as global_settings
    from database import get_repository

router = APIRouter(
    prefix="/api/client",
    tags=["client-sessions"],
    dependencies=[Depends(get_current_user)],
)

_CLIENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_SCOPED_CLIENT_ID_RE = re.compile(r"^(?:[a-z0-9_.-]{3,32}:)?[A-Za-z0-9_-]{8,64}$", re.IGNORECASE)
_INDEX_KEY = "client_sessions_index"
_PROFILE_PREFIX = "client_profile:"
_MAX_PROFILES = 500
_MAX_IP_ENTRIES = 100
_MAX_CONTINUE_ITEMS = 30
_SESSION_LOCK = asyncio.Lock()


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


def _get_repo(request: Request) -> Any:
    return getattr(request.app.state, "repository", None) or get_repository()


def _sanitize_client_id(raw: Optional[str]) -> str:
    clean = (raw or "").strip()
    if _CLIENT_ID_RE.match(clean):
        return clean
    return str(uuid.uuid4())


def _resolve_requested_client_id(
    request: Request,
    body_id: Optional[str] = None,
    query_id: Optional[str] = None,
    current_user: Optional[Dict[str, Any]] = None,
) -> str:
    hdr_id = request.headers.get("X-Client-Id")
    base_id = _sanitize_client_id(hdr_id or body_id or query_id)
    app_state = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_state, "settings", global_settings) if app_state else global_settings
    if not getattr(current_settings, "DISABLE_AUTH", False) and current_user and current_user.get("username"):
        return f"{current_user['username']}:{base_id}"
    return base_id


def _extract_client_ip(request: Request) -> str:
    return extract_client_ip(request)


def _parse_user_agent(ua: str) -> tuple[str, str]:
    text = (ua or "").strip()
    if not text:
        return "Browser", "Unknown OS"

    if "Edg/" in text or "Edge/" in text:
        browser = "Edge"
    elif "OPR/" in text or "Opera" in text:
        browser = "Opera"
    elif "Brave" in text:
        browser = "Brave"
    elif "Firefox/" in text:
        browser = "Firefox"
    elif "Chrome/" in text or "CriOS/" in text:
        browser = "Chrome"
    elif "Safari/" in text:
        browser = "Safari"
    else:
        browser = "Browser"

    if "Windows" in text:
        os_name = "Windows"
    elif "Android" in text:
        os_name = "Android"
    elif "iPhone" in text or "iPad" in text or "iOS" in text:
        os_name = "iOS"
    elif "Mac OS X" in text or "Macintosh" in text:
        os_name = "macOS"
    elif "Linux" in text:
        os_name = "Linux"
    else:
        os_name = "Unknown OS"

    return browser, os_name


def _record_browser_ip(profile: Dict[str, Any], ip: str, now_iso: str) -> bool:
    """Record client IP visit and append IP change event when IP changes on same browser."""
    prev_ip = profile.get("current_ip")
    ip_updated = bool(prev_ip and prev_ip != ip)

    change_log = list(profile.get("ip_change_log") or [])
    if not prev_ip:
        change_log.append({"event": "initial", "previous_ip": None, "ip": ip, "changed_at": now_iso})
    elif ip_updated:
        change_log.append({"event": "ip_changed", "previous_ip": prev_ip, "ip": ip, "changed_at": now_iso})
    if len(change_log) > _MAX_IP_ENTRIES:
        change_log = change_log[-_MAX_IP_ENTRIES:]

    ip_history = list(profile.get("ip_history") or [])
    existing = next((entry for entry in ip_history if entry.get("ip") == ip), None)
    if existing is not None:
        existing["last_seen"] = now_iso
        existing["seen_count"] = int(existing.get("seen_count") or 0) + 1
    else:
        ip_history.append({"ip": ip, "first_seen": now_iso, "last_seen": now_iso, "seen_count": 1})
        if len(ip_history) > _MAX_IP_ENTRIES:
            ip_history = ip_history[-_MAX_IP_ENTRIES:]

    profile["current_ip"] = ip
    profile["ip_change_log"] = change_log
    profile["ip_history"] = ip_history
    return ip_updated


def _active_continue_items(profile: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = list(profile.get("continue_watching") or [])
    active = [
        item for item in raw
        if not item.get("watched") and float(item.get("position_seconds") or 0.0) > 5.0
    ]
    active.sort(key=lambda item: str(item.get("updated_at") or ""), reverse=True)
    return active[:_MAX_CONTINUE_ITEMS]


async def remove_videos_from_all_continue_watching(repo: Any, video_ids: Set[str]) -> int:
    """Strip deleted video IDs from every client profile's Continue Watching list."""
    if not video_ids or repo is None:
        return 0
    removed_entries = 0
    async with _SESSION_LOCK:
        idx_doc = await repo.get_setting(_INDEX_KEY) or {}
        client_ids = list(idx_doc.get("client_ids") or [])
        for cid in client_ids:
            profile = await repo.get_setting(f"{_PROFILE_PREFIX}{cid}")
            if not isinstance(profile, dict):
                continue
            raw = list(profile.get("continue_watching") or [])
            if not raw:
                continue
            kept = [entry for entry in raw if str(entry.get("item_id") or "") not in video_ids]
            diff = len(raw) - len(kept)
            if diff > 0:
                updated = dict(profile)
                updated["continue_watching"] = kept
                await repo.save_setting(f"{_PROFILE_PREFIX}{cid}", updated)
                removed_entries += diff
    return removed_entries


async def clear_all_continue_watching(repo: Any) -> int:
    """Clear all Continue Watching entries across every recorded browser profile."""
    if repo is None:
        return 0
    cleared_entries = 0
    async with _SESSION_LOCK:
        idx_doc = await repo.get_setting(_INDEX_KEY) or {}
        client_ids = list(idx_doc.get("client_ids") or [])
        for cid in client_ids:
            profile = await repo.get_setting(f"{_PROFILE_PREFIX}{cid}")
            if not isinstance(profile, dict):
                continue
            raw = list(profile.get("continue_watching") or [])
            if not raw:
                continue
            cleared_entries += len(raw)
            updated = dict(profile)
            updated["continue_watching"] = []
            await repo.save_setting(f"{_PROFILE_PREFIX}{cid}", updated)
    return cleared_entries


async def _load_or_create_profile(
    repo: Any,
    client_id: str,
    request: Request,
    meta: Optional[ClientSessionRegisterRequest] = None,
    count_visit: bool = False,
) -> tuple[Dict[str, Any], bool, bool]:
    now_iso = datetime.now(timezone.utc).isoformat()
    ua = (request.headers.get("User-Agent") or "").strip()
    browser_name, os_name = _parse_user_agent(ua)
    ip = _extract_client_ip(request)

    stored = await repo.get_setting(f"{_PROFILE_PREFIX}{client_id}")
    is_new = stored is None
    if is_new:
        profile: Dict[str, Any] = {
            "client_id": client_id,
            "browser_name": browser_name,
            "os_name": os_name,
            "user_agent": ua[:320],
            "language": (meta.language if meta else None) or "",
            "timezone": (meta.timezone if meta else None) or "",
            "platform": (meta.platform if meta else None) or "",
            "screen": (meta.screen if meta else None) or "",
            "current_ip": None,
            "ip_history": [],
            "ip_change_log": [],
            "continue_watching": [],
            "first_seen": now_iso,
            "last_seen": now_iso,
            "visit_count": 0,
        }
    else:
        profile = dict(stored)
        profile.pop("_id", None)
        profile["browser_name"] = browser_name or profile.get("browser_name") or "Browser"
        profile["os_name"] = os_name or profile.get("os_name") or "Unknown OS"
        if ua:
            profile["user_agent"] = ua[:320]
        if meta:
            if meta.language:
                profile["language"] = meta.language
            if meta.timezone:
                profile["timezone"] = meta.timezone
            if meta.platform:
                profile["platform"] = meta.platform
            if meta.screen:
                profile["screen"] = meta.screen

    ip_updated = _record_browser_ip(profile, ip, now_iso)
    profile["last_seen"] = now_iso
    if is_new or count_visit:
        profile["visit_count"] = int(profile.get("visit_count") or 0) + 1

    await repo.save_setting(f"{_PROFILE_PREFIX}{client_id}", profile)

    idx_doc = await repo.get_setting(_INDEX_KEY) or {}
    ids = [str(cid) for cid in (idx_doc.get("client_ids") or []) if _SCOPED_CLIENT_ID_RE.match(str(cid))]
    if client_id in ids:
        ids.remove(client_id)
    ids.append(client_id)
    if len(ids) > _MAX_PROFILES:
        ids = ids[-_MAX_PROFILES:]
    await repo.save_setting(_INDEX_KEY, {"client_ids": ids})

    return profile, is_new, ip_updated


def _serialize_profile(profile: Dict[str, Any], include_continue: bool = True) -> Dict[str, Any]:
    cw = _active_continue_items(profile)
    out = {
        "client_id": profile.get("client_id"),
        "browser_name": profile.get("browser_name") or "Browser",
        "os_name": profile.get("os_name") or "Unknown OS",
        "language": profile.get("language") or "",
        "timezone": profile.get("timezone") or "",
        "platform": profile.get("platform") or "",
        "screen": profile.get("screen") or "",
        "current_ip": profile.get("current_ip") or "unknown",
        "visit_count": int(profile.get("visit_count") or 1),
        "first_seen": profile.get("first_seen"),
        "last_seen": profile.get("last_seen"),
        "ip_history": list(profile.get("ip_history") or []),
        "ip_change_log": list(profile.get("ip_change_log") or []),
        "continue_watching_count": len(cw),
    }
    if include_continue:
        out["continue_watching"] = cw
    return out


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
    async with _SESSION_LOCK:
        profile, is_new, ip_updated = await _load_or_create_profile(
            repo, client_id, request, meta=payload, count_visit=True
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
        if doc:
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

    async with _SESSION_LOCK:
        profile, _, _ = await _load_or_create_profile(repo, resolved_id, request, count_visit=False)
        items = [
            entry for entry in (profile.get("continue_watching") or [])
            if entry.get("item_id") != payload.item_id
        ]
        if not is_finished and payload.position_seconds > 5.0:
            items.append(
                {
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
                }
            )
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
