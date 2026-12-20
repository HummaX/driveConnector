"""MongoDB-backed weekly adblock feed & per-video timestamp bookmarks routes."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

try:
    from backend.adblock_feed import get_adblock_feed
    from backend.auth import get_current_user
    from backend.database import get_repository
except ImportError:
    from adblock_feed import get_adblock_feed  # type: ignore
    from auth import get_current_user  # type: ignore
    from database import get_repository  # type: ignore

router = APIRouter()

_VIDEO_KEY_RE = re.compile(r"[^a-zA-Z0-9_.:/-]+")


class TimestampBookmarkItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    timeSec: float = Field(..., ge=0.0, le=86400.0)
    label: str = Field(default="", max_length=120)
    createdAt: int = Field(default=0, ge=0, le=4611686018427387903)


class SaveVideoBookmarksPayload(BaseModel):
    video_key: str = Field(..., min_length=1, max_length=180)
    bookmarks: List[TimestampBookmarkItem] = Field(default_factory=list, max_length=50)


def _clean_video_key(raw: str) -> str:
    # Disallow dots so MongoDB dot-path `$set` (`videos.<key>`) cannot traverse nested fields
    cleaned = _VIDEO_KEY_RE.sub("", str(raw or "").strip()).replace(".", "_")[:160]
    return cleaned


def _safe_int(val: Any, upper: int = 4611686018427387903) -> int:
    try:
        return max(0, min(upper, int(val or 0)))
    except (TypeError, ValueError, OverflowError):
        return 0


def _sanitize_bookmarks(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        bid = str(item.get("id") or "").strip()[:64]
        try:
            t = max(0.0, min(86400.0, float(item.get("timeSec", 0))))
        except (TypeError, ValueError):
            continue
        if not bid or bid in seen:
            continue
        seen.add(bid)
        out.append({
            "id": bid,
            "timeSec": round(t, 2),
            "label": str(item.get("label") or "").strip()[:120],
            "createdAt": _safe_int(item.get("createdAt")),
        })
        if len(out) >= 50:
            break
    out.sort(key=lambda x: x["timeSec"])
    return out


@router.get("/adblock/feed", include_in_schema=False)
async def fetch_remote_adblock_feed(
    request: Request,
    since: str = Query(default="", max_length=64),
    _current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return weekly-updated ad/tracker domain feed from MongoDB (delta-checked via `since`)."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return await get_adblock_feed(repo, since_version=since.strip(), force=False)


@router.post("/adblock/refresh", include_in_schema=False)
async def force_refresh_adblock_feed(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Admin-only manual trigger to refresh remote EasyList/OISD/Peter Lowe blocklists."""
    if str(current_user.get("role", "")).lower() != "admin":
        raise HTTPException(status_code=403, detail="Admin privileges required")
    repo = getattr(request.app.state, "repository", None) or get_repository()
    feed = await get_adblock_feed(repo, since_version="", force=True)
    return {
        "version": feed.get("version", ""),
        "count": feed.get("count", 0),
        "sources": feed.get("sources", []),
        "refreshed_at": feed.get("refreshed_at", ""),
    }


@router.get("/video-bookmarks", include_in_schema=False)
async def get_user_video_bookmarks(
    request: Request,
    video_key: Optional[str] = Query(default=None, max_length=180),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return saved timestamp bookmarks from MongoDB (all or for a specific video_key)."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    key = f"user_video_bookmarks_{current_user['username']}"
    stored = await repo.get_setting(key)
    raw_map = stored.get("videos") if isinstance(stored, dict) and isinstance(stored.get("videos"), dict) else {}
    if video_key is not None:
        clean_vk = _clean_video_key(video_key)
        return {"video_key": clean_vk, "bookmarks": _sanitize_bookmarks(raw_map.get(clean_vk)) if clean_vk else []}
    sanitized = {
        _clean_video_key(k): _sanitize_bookmarks(v)
        for k, v in raw_map.items()
        if _clean_video_key(k)
    }
    return {"videos": sanitized}


@router.put("/video-bookmarks", include_in_schema=False)
async def save_user_video_bookmarks(
    payload: SaveVideoBookmarksPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Save timestamp bookmarks for a specific video directly into MongoDB."""
    clean_vk = _clean_video_key(payload.video_key)
    if not clean_vk:
        raise HTTPException(status_code=400, detail="Invalid video_key")
    repo = getattr(request.app.state, "repository", None) or get_repository()
    key = f"user_video_bookmarks_{current_user['username']}"
    cleaned_list = _sanitize_bookmarks([b.model_dump() for b in payload.bookmarks])
    if cleaned_list:
        await repo.update_setting_fields(key, set_fields={f"videos.{clean_vk}": cleaned_list})
    else:
        await repo.update_setting_fields(key, unset_fields=[f"videos.{clean_vk}"])
    return {"video_key": clean_vk, "bookmarks": cleaned_list}
