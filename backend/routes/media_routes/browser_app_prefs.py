"""MongoDB-persisted browser data and cross-device app preference endpoints."""

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, Request

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
except ImportError:
    from auth import get_current_user
    from database import get_repository

from .schemas import AppPrefsPayload, BrowserDataPayload

router = APIRouter()


def _sanitize_browser_bookmarks(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw[:200]:
        if not isinstance(entry, dict):
            continue
        url = str(entry.get("url") or "").strip()[:1024]
        if not url:
            continue
        out.append({
            "id": str(entry.get("id") or "")[:64] or f"bm-{len(out)}",
            "url": url,
            "title": str(entry.get("title") or "")[:200],
            "addedAt": int(entry.get("addedAt") or 0),
        })
    return out


def _sanitize_browser_history(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw[:150]:
        if not isinstance(entry, dict):
            continue
        url = str(entry.get("url") or "").strip()[:1024]
        if not url:
            continue
        out.append({
            "id": str(entry.get("id") or "")[:64] or f"h-{len(out)}",
            "url": url,
            "title": str(entry.get("title") or "")[:200],
            "visitedAt": int(entry.get("visitedAt") or 0),
        })
    return out


def _sanitize_browser_speed_dials(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw[:60]:
        if not isinstance(entry, dict):
            continue
        url = str(entry.get("url") or "").strip()[:1024]
        label = str(entry.get("label") or "").strip()[:80]
        if not url or not label:
            continue
        item: Dict[str, Any] = {
            "id": str(entry.get("id") or "")[:64] or f"dial-{len(out)}",
            "label": label,
            "url": url,
            "short": str(entry.get("short") or "")[:8],
            "color": str(entry.get("color") or "#6366f1")[:32],
        }
        folder = str(entry.get("folder") or "").strip()[:40]
        if folder:
            item["folder"] = folder
        out.append(item)
    return out


def _sanitize_browser_prefs(raw: Any) -> Dict[str, Any]:
    data = raw if isinstance(raw, dict) else {}
    return {
        "autoMute": bool(data.get("autoMute", True)),
        "autoSkipGates": bool(data.get("autoSkipGates", True)),
        "strictPopupLock": bool(data.get("strictPopupLock", True)),
        "searchEngine": str(data.get("searchEngine") or "ddg").strip()[:32] or "ddg",
    }


def _normalize_browser_doc(stored: Any) -> Dict[str, Any]:
    doc = stored if isinstance(stored, dict) else {}
    return {
        "has_saved": bool(doc.get("has_saved", False)),
        "bookmarks": _sanitize_browser_bookmarks(doc.get("bookmarks")),
        "history": _sanitize_browser_history(doc.get("history")),
        "speed_dials": _sanitize_browser_speed_dials(doc["speed_dials"]) if doc.get("speed_dials") is not None else None,
        "prefs": _sanitize_browser_prefs(doc["prefs"]) if isinstance(doc.get("prefs"), dict) else None,
        "lifetime_blocked": max(0, int(doc.get("lifetime_blocked") or 0)),
    }


def _normalize_app_prefs_doc(stored: Any) -> Dict[str, Any]:
    doc = stored if isinstance(stored, dict) else {}
    vm = str(doc.get("web_view_mode") or "grid").strip().lower()
    if vm not in {"grid", "list", "folders"}:
        vm = "grid"
    theme = str(doc.get("web_theme") or "dark").strip().lower()
    if theme not in {"dark", "light"}:
        theme = "dark"
    return {
        "has_saved": bool(doc.get("has_saved", False)),
        "rg_trans_focus": bool(doc.get("rg_trans_focus", True)),
        "web_view_mode": vm,
        "web_autoplay_next": bool(doc.get("web_autoplay_next", True)),
        "web_theme": theme,
        "dismissed_update_commit": str(doc.get("dismissed_update_commit") or "")[:128],
    }


@router.get("/user-prefs/browser", include_in_schema=False)
async def get_user_browser_data(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_browser_data_{current_user['username']}")
    return _normalize_browser_doc(stored)


@router.put("/user-prefs/browser", include_in_schema=False)
async def save_user_browser_data(
    payload: BrowserDataPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    key = f"user_browser_data_{current_user['username']}"
    current = _normalize_browser_doc(await repo.get_setting(key))
    if payload.bookmarks is not None:
        current["bookmarks"] = _sanitize_browser_bookmarks(payload.bookmarks)
    if payload.history is not None:
        current["history"] = _sanitize_browser_history(payload.history)
    if payload.speed_dials is not None:
        current["speed_dials"] = _sanitize_browser_speed_dials(payload.speed_dials)
    if payload.prefs is not None:
        current["prefs"] = _sanitize_browser_prefs(payload.prefs)
    if payload.lifetime_blocked is not None:
        current["lifetime_blocked"] = max(0, int(payload.lifetime_blocked))
    current["has_saved"] = True
    await repo.save_setting(key, current)
    return current


@router.get("/user-prefs/app", include_in_schema=False)
async def get_user_app_prefs(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_app_prefs_{current_user['username']}")
    return _normalize_app_prefs_doc(stored)


@router.put("/user-prefs/app", include_in_schema=False)
async def save_user_app_prefs(
    payload: AppPrefsPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    key = f"user_app_prefs_{current_user['username']}"
    current = _normalize_app_prefs_doc(await repo.get_setting(key))
    if payload.rg_trans_focus is not None:
        current["rg_trans_focus"] = bool(payload.rg_trans_focus)
    if payload.web_view_mode is not None:
        vm = str(payload.web_view_mode).strip().lower()
        current["web_view_mode"] = vm if vm in {"grid", "list", "folders"} else "grid"
    if payload.web_autoplay_next is not None:
        current["web_autoplay_next"] = bool(payload.web_autoplay_next)
    if payload.web_theme is not None:
        th = str(payload.web_theme).strip().lower()
        current["web_theme"] = th if th in {"dark", "light"} else "dark"
    if payload.dismissed_update_commit is not None:
        current["dismissed_update_commit"] = str(payload.dismissed_update_commit)[:128]
    current["has_saved"] = True
    await repo.save_setting(key, current)
    return current
