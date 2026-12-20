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

_MAX_SAFE_INT = 4611686018427387903


def _safe_int(val: Any) -> int:
    try:
        return max(0, min(_MAX_SAFE_INT, int(val or 0)))
    except (TypeError, ValueError, OverflowError):
        return 0


def _sanitize_http_url(raw: Any) -> str:
    url = str(raw or "").strip()[:1024]
    if not url or not url.lower().startswith(("http://", "https://")):
        return ""
    return url


def _sanitize_browser_bookmarks(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw[:200]:
        if not isinstance(entry, dict):
            continue
        url = _sanitize_http_url(entry.get("url"))
        if not url:
            continue
        out.append({
            "id": str(entry.get("id") or "")[:64] or f"bm-{len(out)}",
            "url": url,
            "title": str(entry.get("title") or "")[:200],
            "addedAt": _safe_int(entry.get("addedAt")),
        })
    return out


def _sanitize_browser_history(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw[:150]:
        if not isinstance(entry, dict):
            continue
        url = _sanitize_http_url(entry.get("url"))
        if not url:
            continue
        out.append({
            "id": str(entry.get("id") or "")[:64] or f"h-{len(out)}",
            "url": url,
            "title": str(entry.get("title") or "")[:200],
            "visitedAt": _safe_int(entry.get("visitedAt")),
        })
    return out


def _sanitize_browser_speed_dials(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw[:60]:
        if not isinstance(entry, dict):
            continue
        url = _sanitize_http_url(entry.get("url"))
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


def _sanitize_host_token(raw: Any) -> str:
    s = str(raw or "").strip().lower()
    if "://" in s:
        s = s.split("://", 1)[1]
    s = s.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0].split(":", 1)[0]
    if s.startswith("www."):
        s = s[4:]
    if not s or "." not in s or len(s) > 120:
        return ""
    return s


def _sanitize_browser_prefs(raw: Any) -> Dict[str, Any]:
    data = raw if isinstance(raw, dict) else {}
    excluded_raw = data.get("appPlayerExcludedHosts")
    excluded: List[str] = []
    if isinstance(excluded_raw, list):
        seen = set()
        for entry in excluded_raw[:100]:
            h = _sanitize_host_token(entry)
            if h and h not in seen:
                seen.add(h)
                excluded.append(h)
    return {
        "autoMute": bool(data.get("autoMute", True)),
        "autoSkipGates": bool(data.get("autoSkipGates", True)),
        "strictPopupLock": bool(data.get("strictPopupLock", True)),
        "useAppPlayer": bool(data.get("useAppPlayer", True)),
        "appPlayerExcludedHosts": excluded,
        "searchEngine": str(data.get("searchEngine") or "ddg").strip()[:32] or "ddg",
    }


def _sanitize_custom_ad_rules(raw: Any) -> Dict[str, Any]:
    data = raw if isinstance(raw, dict) else {}
    domains: List[str] = []
    seen_domains = set()
    raw_domains = data.get("domains")
    if isinstance(raw_domains, list):
        for entry in raw_domains[:500]:
            h = _sanitize_host_token(entry)
            if h and h not in seen_domains:
                seen_domains.add(h)
                domains.append(h)

    cosmetic: Dict[str, List[str]] = {}
    raw_cosmetic = data.get("cosmetic")
    if isinstance(raw_cosmetic, dict):
        for host_key, sels in list(raw_cosmetic.items())[:200]:
            h = _sanitize_host_token(host_key)
            if not h or not isinstance(sels, list):
                continue
            clean_sels: List[str] = []
            seen_sels = set()
            for sel in sels[:60]:
                s = str(sel or "").strip()[:240]
                if not s or any(ch in s for ch in ("{", "}", "<", ">", "\n", "\r")):
                    continue
                if s not in seen_sels:
                    seen_sels.add(s)
                    clean_sels.append(s)
            if clean_sels:
                cosmetic[h] = clean_sels

    return {"domains": domains, "cosmetic": cosmetic}


def _normalize_browser_doc(stored: Any) -> Dict[str, Any]:
    doc = stored if isinstance(stored, dict) else {}
    return {
        "has_saved": bool(doc.get("has_saved", False)),
        "bookmarks": _sanitize_browser_bookmarks(doc.get("bookmarks")),
        "history": _sanitize_browser_history(doc.get("history")),
        "speed_dials": _sanitize_browser_speed_dials(doc["speed_dials"]) if doc.get("speed_dials") is not None else None,
        "prefs": _sanitize_browser_prefs(doc["prefs"]) if isinstance(doc.get("prefs"), dict) else None,
        "lifetime_blocked": max(0, int(doc.get("lifetime_blocked") or 0)),
        "custom_ad_rules": _sanitize_custom_ad_rules(doc.get("custom_ad_rules")),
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
    patch: Dict[str, Any] = {"has_saved": True}
    if payload.bookmarks is not None:
        patch["bookmarks"] = _sanitize_browser_bookmarks(payload.bookmarks)
    if payload.history is not None:
        patch["history"] = _sanitize_browser_history(payload.history)
    if payload.speed_dials is not None:
        patch["speed_dials"] = _sanitize_browser_speed_dials(payload.speed_dials)
    if payload.prefs is not None:
        patch["prefs"] = _sanitize_browser_prefs(payload.prefs)
    if payload.lifetime_blocked is not None:
        patch["lifetime_blocked"] = _safe_int(payload.lifetime_blocked)
    if payload.custom_ad_rules is not None:
        patch["custom_ad_rules"] = _sanitize_custom_ad_rules(payload.custom_ad_rules)
    updated = await repo.update_setting_fields(key, set_fields=patch)
    return _normalize_browser_doc(updated)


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
    patch: Dict[str, Any] = {"has_saved": True}
    if payload.rg_trans_focus is not None:
        patch["rg_trans_focus"] = bool(payload.rg_trans_focus)
    if payload.web_view_mode is not None:
        vm = str(payload.web_view_mode).strip().lower()
        patch["web_view_mode"] = vm if vm in {"grid", "list", "folders"} else "grid"
    if payload.web_autoplay_next is not None:
        patch["web_autoplay_next"] = bool(payload.web_autoplay_next)
    if payload.web_theme is not None:
        th = str(payload.web_theme).strip().lower()
        patch["web_theme"] = th if th in {"dark", "light"} else "dark"
    if payload.dismissed_update_commit is not None:
        patch["dismissed_update_commit"] = str(payload.dismissed_update_commit)[:128]
    updated = await repo.update_setting_fields(key, set_fields=patch)
    return _normalize_app_prefs_doc(updated)
