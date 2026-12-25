"""Travel pack manifest and curated VPN-proxied adult feed routes."""

import re
from typing import Any, Dict, List, Set

from fastapi import APIRouter, Depends, HTTPException, Query, Request
import httpx

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
except ImportError:
    from auth import get_current_user
    from database import get_repository

from .helpers import _dep, _get_settings, _is_admin_user
from .user_prefs import _sanitize_rg_favorite_item

router = APIRouter()

_ALLOWED_REDDIT_SUBS = {
    "tgirls": "Tgirls",
    "transporn": "transporn",
    "transonfemale": "TransOnFemale",
    "transonmale": "TransOnMale",
    "shemales": "shemales",
    "traps": "traps",
}
_RG_ID_EXTRACT_RE = re.compile(
    r"redgifs\.com/(?:watch|ifr)/([a-z0-9]+)|thumbs\d*\.redgifs\.com/([A-Za-z0-9_-]+?)(?:-\w+)?\.(?:mp4|jpg|webp)",
    re.IGNORECASE,
)


@router.get("/travel-pack-manifest", include_in_schema=False)
async def get_travel_pack_manifest(
    request: Request,
    limit: int = Query(40, ge=1, le=80),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return prioritized server RG favorites + ready hidden vault videos for offline caching."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    username = current_user["username"]
    is_admin = _is_admin_user(current_user, app_settings)

    from backend.auth import user_has_permission

    can_rg = user_has_permission(current_user, "rg")
    can_vault = user_has_permission(current_user, "vault")

    manifest: List[Dict[str, Any]] = []
    seen_keys = set()

    stored_favs = await repo.get_setting(f"user_rg_favorites_{username}") if can_rg else None
    raw_favs = stored_favs.get("items") if isinstance(stored_favs, dict) else []
    if isinstance(raw_favs, list):
        for raw in raw_favs:
            clean = _sanitize_rg_favorite_item(raw)
            if clean is None:
                continue
            key = f"rg:{clean['id']}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            stream_url = clean["hdUrl"] or clean["sdUrl"]
            fallback_url = clean["sdUrl"] or clean["hdUrl"]
            manifest.append({
                "id": clean["id"],
                "source": "rg",
                "title": f"@{clean['userName']}" if clean["userName"] else f"RG {clean['id']}",
                "url": stream_url,
                "fallback_url": fallback_url,
                "poster_url": clean.get("posterUrl") or clean.get("thumbnailUrl") or "",
                "duration": float(clean.get("duration") or 0),
                "user_name": clean.get("userName") or "",
                "tags": clean.get("tags") or [],
                "needs_auth": False,
            })
            if len(manifest) >= limit:
                return {"items": manifest, "count": len(manifest), "max_items": limit}

    hidden_items, _ = (
        await repo.list_videos(
            skip=0,
            limit=200,
            owner_username=None if is_admin else username,
            include_unowned=is_admin,
            only_hidden=True,
        )
        if can_vault
        else ([], 0)
    )
    ready_hidden = [v for v in hidden_items if str(v.get("status") or "").upper() in ("LOCAL_READY", "READY")]
    ready_hidden.sort(key=lambda v: (int(v.get("file_size_bytes") or 0) or 10**12))
    for v in ready_hidden:
        vid = str(v.get("video_id") or "").strip()
        if not vid:
            continue
        key = f"vault:{vid}"
        if key in seen_keys:
            continue
        seen_keys.add(key)
        manifest.append({
            "id": vid,
            "source": "vault",
            "title": str(v.get("title") or "Vault Video"),
            "url": f"/api/media/{vid}/stream?download=1",
            "fallback_url": f"/api/media/{vid}/stream",
            "poster_url": str(v.get("poster_url") or ""),
            "duration": float(v.get("duration_seconds") or 0),
            "user_name": "vault",
            "tags": ["vault"],
            "needs_auth": True,
        })
        if len(manifest) >= limit:
            break

    return {"items": manifest, "count": len(manifest), "max_items": limit}


@router.get("/adult-feeds/eporner", include_in_schema=False)
async def fetch_eporner_trans_feed(
    query: str = Query("trans"),
    page: int = Query(1, ge=1, le=50),
    per_page: int = Query(24, ge=6, le=40),
    order: str = Query("top-weekly"),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Fetch trans-focused HD/4K videos via Eporner's official v2 JSON API (through server/VPN)."""
    from backend.auth import user_has_permission

    if not user_has_permission(current_user, "rg"):
        raise HTTPException(status_code=403, detail="Adult/RG feed access required.")
    clean_q = (query or "trans").strip()[:120] or "trans"
    if "trans" not in clean_q.lower() and "shemale" not in clean_q.lower() and "ts" not in clean_q.lower().split():
        clean_q = f"trans {clean_q}"
    safe_order = order if order in {"top-weekly", "top-monthly", "latest", "longest", "most-popular"} else "top-weekly"

    httpx_mod = _dep("httpx", httpx)
    try:
        async with httpx_mod.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(
                "https://www.eporner.com/api/v2/video/search/",
                params={
                    "query": clean_q,
                    "per_page": per_page,
                    "page": page,
                    "thumbsize": "big",
                    "order": safe_order,
                    "gay": 1,
                    "lq": 0,
                    "format": "json",
                },
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36"},
            )
            if resp.status_code != 200:
                raise HTTPException(status_code=502, detail=f"Eporner upstream HTTP {resp.status_code}")
            data = resp.json()
    except HTTPException:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"Eporner feed unavailable: {exc}") from exc

    videos = data.get("videos") if isinstance(data, dict) else []
    items: List[Dict[str, Any]] = []
    for v in videos or []:
        if not isinstance(v, dict) or not v.get("id") or not v.get("url"):
            continue
        def_thumb = (v.get("default_thumb") or {}).get("src") if isinstance(v.get("default_thumb"), dict) else ""
        kw = str(v.get("keywords") or "")
        tags = [t.strip() for t in kw.split(",") if t.strip()][:6]
        items.append({
            "id": str(v.get("id")),
            "title": str(v.get("title") or "Eporner Video"),
            "duration_sec": int(v.get("length_sec") or 0),
            "views": int(v.get("views") or 0),
            "rate": str(v.get("rate") or ""),
            "poster": str(def_thumb or ""),
            "embed_url": str(v.get("embed") or ""),
            "url": str(v.get("url")),
            "tags": tags,
        })
    return {
        "items": items,
        "page": page,
        "total_pages": int(data.get("total_pages") or 1) if isinstance(data, dict) else 1,
    }


@router.get("/adult-feeds/reddit", include_in_schema=False)
async def fetch_reddit_trans_feed(
    sub: str = Query("Tgirls"),
    sort: str = Query("hot"),
    limit: int = Query(30, ge=5, le=60),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    from backend.auth import user_has_permission

    if not user_has_permission(current_user, "rg"):
        raise HTTPException(status_code=403, detail="Adult/RG feed access required.")
    """Fetch & deduplicate trans clips from curated Reddit communities via server/VPN."""
    _ = current_user
    clean_sub = _ALLOWED_REDDIT_SUBS.get((sub or "Tgirls").strip().lower())
    if not clean_sub:
        raise HTTPException(status_code=400, detail="Unsupported subreddit selection.")
    safe_sort = sort if sort in {"hot", "top", "new"} else "hot"
    params: Dict[str, Any] = {"limit": limit, "raw_json": 1}
    if safe_sort == "top":
        params["t"] = "week"

    httpx_mod = _dep("httpx", httpx)
    try:
        async with httpx_mod.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(
                f"https://www.reddit.com/r/{clean_sub}/{safe_sort}.json",
                params=params,
                headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
                    "Accept": "application/json",
                },
            )
            if resp.status_code != 200:
                raise HTTPException(status_code=502, detail=f"Reddit upstream HTTP {resp.status_code}")
            data = resp.json()
    except HTTPException:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"Reddit feed unavailable: {exc}") from exc

    children = ((data.get("data") or {}).get("children") or []) if isinstance(data, dict) else []
    seen_canon: Set[str] = set()
    items: List[Dict[str, Any]] = []
    for child in children:
        post = child.get("data") if isinstance(child, dict) else None
        if not isinstance(post, dict) or post.get("stickied"):
            continue
        post_url = str(post.get("url_overridden_by_dest") or post.get("url") or "").strip()
        rg_match = _RG_ID_EXTRACT_RE.search(post_url)
        rg_id = (rg_match.group(1) or rg_match.group(2) or "").lower() if rg_match else ""

        reddit_video = (post.get("secure_media") or {}).get("reddit_video") or {}
        fallback_mp4 = str(reddit_video.get("fallback_url") or "").strip() if isinstance(reddit_video, dict) else ""
        direct_mp4 = post_url if re.search(r"\.(?:mp4|webm|m4v)(?:[?#]|$)", post_url, re.I) else ""
        media_url = fallback_mp4 or direct_mp4
        if not rg_id and not media_url:
            continue

        canon_key = f"rg:{rg_id}" if rg_id else re.sub(r"[?#].*$", "", media_url)
        if canon_key in seen_canon:
            continue
        seen_canon.add(canon_key)

        poster = ""
        preview = post.get("preview")
        if isinstance(preview, dict):
            imgs = preview.get("images")
            if isinstance(imgs, list) and imgs and isinstance(imgs[0], dict):
                poster = str((imgs[0].get("source") or {}).get("url") or "")
        if not poster:
            thumb = str(post.get("thumbnail") or "")
            if thumb.startswith("http"):
                poster = thumb

        items.append({
            "id": str(post.get("id") or canon_key),
            "canonical_key": canon_key,
            "source": "reddit",
            "title": str(post.get("title") or clean_sub),
            "author": str(post.get("author") or "reddit"),
            "subreddit": clean_sub,
            "score": int(post.get("score") or 0),
            "url": f"https://www.reddit.com{post.get('permalink', '')}",
            "media_url": media_url,
            "poster_url": poster,
            "rg_id": rg_id,
            "is_video": True,
        })

    return {"items": items, "subreddit": clean_sub, "count": len(items)}
