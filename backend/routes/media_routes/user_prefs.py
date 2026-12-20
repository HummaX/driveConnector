"""Per-user privacy, vault, RG favorites, and followed creators endpoints."""

import time
from typing import Any, Dict, List, Optional, Set

from fastapi import APIRouter, Depends, Request

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
except ImportError:
    from auth import get_current_user
    from database import get_repository

from .helpers import _assert_can_write, _get_settings
from .schemas import FollowedCreatorsPayload, PrivacyPrefsPayload, RgFavoritesPayload

router = APIRouter()


def _sanitize_rg_favorite_item(raw: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    gif_id = str(raw.get("id") or "").strip()
    hd_url = str(raw.get("hdUrl") or raw.get("hd_url") or "").strip()
    sd_url = str(raw.get("sdUrl") or raw.get("sd_url") or "").strip()
    if not gif_id or (not hd_url and not sd_url):
        return None
    tags_raw = raw.get("tags")
    tags = [str(t).strip()[:40] for t in tags_raw[:10] if str(t).strip()] if isinstance(tags_raw, list) else []
    return {
        "id": gif_id[:64],
        "hdUrl": hd_url[:512],
        "sdUrl": sd_url[:512],
        "posterUrl": str(raw.get("posterUrl") or "")[:512],
        "thumbnailUrl": str(raw.get("thumbnailUrl") or "")[:512],
        "duration": float(raw.get("duration") or 0),
        "views": int(raw.get("views") or 0),
        "likes": int(raw.get("likes") or 0),
        "hasAudio": bool(raw.get("hasAudio")),
        "userName": str(raw.get("userName") or "")[:80],
        "tags": tags,
        "niches": [str(n).strip()[:40] for n in (raw.get("niches") or [])[:6] if str(n).strip()],
        "createdAt": int(raw.get("createdAt") or 0),
    }


@router.get("/vault-info", include_in_schema=False)
async def get_secret_vault_info(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return the configured secret web vault route path for authenticated clients."""
    _assert_can_write(current_user)
    app_settings = _get_settings(request)
    slug = (getattr(app_settings, "SECRET_VAULT_SLUG", "vault-9x7k") or "vault-9x7k").strip() or "vault-9x7k"
    return {"vault_path": f"/v/{slug}"}


@router.get("/privacy-prefs", include_in_schema=False)
async def get_user_privacy_prefs(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_privacy_{current_user['username']}")
    if not isinstance(stored, dict):
        return PrivacyPrefsPayload().model_dump()
    return {
        "lock_enabled": bool(stored.get("lock_enabled", False)),
        "pin_hash": str(stored.get("pin_hash") or ""),
        "biometric_enabled": bool(stored.get("biometric_enabled", False)),
        "recents_blackout": bool(stored.get("recents_blackout", False)),
        "panic_enabled": bool(stored.get("panic_enabled", True)),
    }


@router.put("/privacy-prefs", include_in_schema=False)
async def save_user_privacy_prefs(
    payload: PrivacyPrefsPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    doc = {
        "lock_enabled": bool(payload.lock_enabled),
        "pin_hash": str(payload.pin_hash or "")[:128],
        "biometric_enabled": bool(payload.biometric_enabled),
        "recents_blackout": bool(payload.recents_blackout),
        "panic_enabled": bool(payload.panic_enabled),
    }
    await repo.save_setting(f"user_privacy_{current_user['username']}", doc)
    return doc


@router.get("/rg-favorites", include_in_schema=False)
async def get_user_rg_favorites(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_rg_favorites_{current_user['username']}")
    raw_items = stored.get("items") if isinstance(stored, dict) else []
    items = []
    if isinstance(raw_items, list):
        for entry in raw_items:
            clean = _sanitize_rg_favorite_item(entry)
            if clean is not None:
                items.append(clean)
    return {"items": items, "count": len(items)}


@router.put("/rg-favorites", include_in_schema=False)
async def save_user_rg_favorites(
    payload: RgFavoritesPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    seen_ids: Set[str] = set()
    cleaned: List[Dict[str, Any]] = []
    for entry in (payload.items or [])[:300]:
        clean = _sanitize_rg_favorite_item(entry)
        if clean is None or clean["id"] in seen_ids:
            continue
        seen_ids.add(clean["id"])
        cleaned.append(clean)
    await repo.save_setting(f"user_rg_favorites_{current_user['username']}", {"items": cleaned})
    return {"items": cleaned, "count": len(cleaned)}


@router.get("/followed-creators", include_in_schema=False)
async def get_followed_creators(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_followed_creators_{current_user['username']}")
    raw = stored.get("creators") if isinstance(stored, dict) else []
    clean: List[Dict[str, Any]] = []
    if isinstance(raw, list):
        for entry in raw:
            if not isinstance(entry, dict):
                continue
            handle = str(entry.get("handle") or "").strip().lstrip("@")
            src = str(entry.get("source") or "rg").strip().lower()
            if handle:
                clean.append({
                    "handle": handle[:80],
                    "source": src[:20],
                    "added_at": int(entry.get("added_at") or 0),
                })
    return {"creators": clean}


@router.put("/followed-creators", include_in_schema=False)
async def save_followed_creators(
    payload: FollowedCreatorsPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    seen: Set[str] = set()
    cleaned: List[Dict[str, Any]] = []
    for entry in (payload.creators or [])[:100]:
        if not isinstance(entry, dict):
            continue
        handle = str(entry.get("handle") or "").strip().lstrip("@")
        src = str(entry.get("source") or "rg").strip().lower() or "rg"
        key = f"{src}:{handle.lower()}"
        if not handle or key in seen:
            continue
        seen.add(key)
        cleaned.append({
            "handle": handle[:80],
            "source": src[:20],
            "added_at": int(entry.get("added_at") or int(time.time() * 1000)),
        })
    await repo.save_setting(f"user_followed_creators_{current_user['username']}", {"creators": cleaned})
    return {"creators": cleaned, "count": len(cleaned)}
