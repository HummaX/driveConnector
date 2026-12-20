"""Discover catalog browsing and series/movie metadata lookup routes."""

import asyncio
import sys
import time
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlparse

from fastapi import APIRouter, Depends, HTTPException, Query, Request
import httpx

try:
    from backend.auth import get_current_user
    from backend.media_enrichment import lookup_streaming_provider
except ImportError:
    from auth import get_current_user
    from media_enrichment import lookup_streaming_provider  # type: ignore

from .helpers import _dep, _get_settings, _safe_int

router = APIRouter()

_CATALOG_CACHE: Dict[str, tuple[float, List[Dict[str, Any]]]] = {}
_CATALOG_CACHE_TTL = 300.0
_CATALOG_CACHE_MAX = 128


def _store_catalog_cache(cache_key: str, now: float, items: List[Dict[str, Any]]) -> None:
    stale = [k for k, (ts, _) in _CATALOG_CACHE.items() if (now - ts) >= _CATALOG_CACHE_TTL]
    for k in stale:
        _CATALOG_CACHE.pop(k, None)
    while len(_CATALOG_CACHE) >= _CATALOG_CACHE_MAX:
        oldest_key = min(_CATALOG_CACHE, key=lambda k: _CATALOG_CACHE[k][0])
        _CATALOG_CACHE.pop(oldest_key, None)
    _CATALOG_CACHE[cache_key] = (now, items)


@router.get("/api/discover/catalog")
async def list_discover_catalog(
    request: Request,
    type: str = Query("movie", pattern="^(movie|series)$"),
    search: Optional[str] = Query(None, max_length=120),
    limit: int = Query(24, ge=1, le=60),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Fetch popular or searched titles for the Discover grid."""
    app_settings = _get_settings(request)
    raw_base = (
        getattr(app_settings, "CATALOG_PROVIDER_URL", "")
        or getattr(app_settings, "STREMIO_CATALOG_URL", "")
        or "https://v3-cinemeta.strem.io"
    ).strip().rstrip("/")
    parsed = urlparse(raw_base)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return {"type": type, "search": search or "", "count": 0, "items": [], "error": "Invalid CATALOG_PROVIDER_URL"}

    q = (search or "").strip()
    cache_key = f"{raw_base}|{type}|{q.lower()}"
    now = time.monotonic()
    cached = _CATALOG_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _CATALOG_CACHE_TTL:
        items = cached[1][:limit]
        return {"type": type, "search": q, "count": len(items), "items": items, "error": None}

    if q:
        target_url = f"{raw_base}/catalog/{type}/top/search={quote(q, safe='')}.json"
    else:
        target_url = f"{raw_base}/catalog/{type}/top.json"

    httpx_mod = _dep("httpx", httpx)
    try:
        async with httpx_mod.AsyncClient(timeout=8.0, follow_redirects=True) as client:
            resp = await client.get(target_url, headers={"Accept": "application/json"})
            if resp.status_code != 200:
                return {
                    "type": type,
                    "search": q,
                    "count": 0,
                    "items": [],
                    "error": f"Catalog upstream returned HTTP {resp.status_code}",
                }
            data = resp.json()
    except Exception as exc:
        return {"type": type, "search": q, "count": 0, "items": [], "error": str(exc) or "Catalog unreachable"}

    normalized: List[Dict[str, Any]] = []
    for meta in data.get("metas") or []:
        mid = str(meta.get("id") or "").strip()
        name = str(meta.get("name") or "").strip()
        if not mid or not name:
            continue
        normalized.append({
            "id": mid,
            "type": str(meta.get("type") or type),
            "name": name,
            "poster": meta.get("poster") or None,
            "release_info": str(meta.get("releaseInfo") or meta.get("year") or "").strip(),
            "imdb_rating": str(meta.get("imdbRating") or "").strip(),
            "genres": list(meta.get("genres") or [])[:3],
            "description": str(meta.get("description") or "").strip(),
            "network": None,
        })

    if "unittest" not in sys.modules and normalized:
        sem = asyncio.Semaphore(6)

        async def _tag_entry(entry: Dict[str, Any], pclient: Any) -> None:
            async with sem:
                poster_url = entry.get("poster")

                async def _check_provider() -> None:
                    try:
                        entry["network"] = await asyncio.wait_for(
                            lookup_streaming_provider(
                                entry["name"],
                                media_type=entry["type"],
                                imdb_id=entry["id"],
                            ),
                            timeout=2.5,
                        )
                    except Exception:
                        pass

                async def _check_poster() -> None:
                    if not poster_url or "metahub.space" not in str(poster_url):
                        return
                    try:
                        pr = await pclient.head(str(poster_url), timeout=1.5)
                        if pr.status_code >= 400:
                            entry["poster"] = None
                    except Exception:
                        pass

                await asyncio.gather(_check_provider(), _check_poster())

        async with httpx_mod.AsyncClient(follow_redirects=True) as pclient:
            await asyncio.gather(*(_tag_entry(it, pclient) for it in normalized[:limit]))

    _store_catalog_cache(cache_key, now, normalized)
    items = normalized[:limit]
    return {"type": type, "search": q, "count": len(items), "items": items, "error": None}


@router.get("/api/discover/meta/{type}/{id}")
async def get_discover_meta(
    type: str,
    id: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Fetch title metadata and season/episode list for movies or series."""
    if type not in ("movie", "series"):
        raise HTTPException(status_code=400, detail="type must be 'movie' or 'series'")
    clean_id = (id or "").strip().split(":")[0]
    if not clean_id:
        raise HTTPException(status_code=400, detail="Invalid media identifier")

    app_settings = _get_settings(request)
    raw_base = (
        getattr(app_settings, "CATALOG_PROVIDER_URL", "")
        or getattr(app_settings, "STREMIO_CATALOG_URL", "")
        or "https://v3-cinemeta.strem.io"
    ).strip().rstrip("/")
    target_url = f"{raw_base}/meta/{type}/{quote(clean_id, safe='')}.json"

    httpx_mod = _dep("httpx", httpx)
    try:
        async with httpx_mod.AsyncClient(timeout=10.0, follow_redirects=True) as client:
            resp = await client.get(target_url, headers={"Accept": "application/json"})
            if resp.status_code != 200:
                return {"id": clean_id, "type": type, "name": clean_id, "seasons": [], "episodes": [], "error": f"HTTP {resp.status_code}"}
            data = resp.json()
    except Exception as exc:
        return {"id": clean_id, "type": type, "name": clean_id, "seasons": [], "episodes": [], "error": str(exc)}

    meta = data.get("meta") or {}
    episodes: List[Dict[str, Any]] = []
    seasons_set = set()
    for vid in meta.get("videos") or []:
        ep_id = str(vid.get("id") or "").strip()
        if not ep_id:
            continue
        season_num = _safe_int(vid.get("season"), 1)
        ep_num = _safe_int(vid.get("episode"), 1)
        if season_num < 0:
            continue
        seasons_set.add(season_num)
        episodes.append({
            "id": ep_id,
            "season": season_num,
            "episode": ep_num,
            "title": str(vid.get("title") or vid.get("name") or f"Episode {ep_num}").strip(),
            "released": str(vid.get("released") or "")[:10],
        })
    episodes.sort(key=lambda e: (e["season"], e["episode"]))
    seasons = sorted(seasons_set)
    network: Optional[str] = None
    if "unittest" not in sys.modules:
        try:
            network = await asyncio.wait_for(
                lookup_streaming_provider(
                    str(meta.get("name") or clean_id),
                    media_type=type,
                    imdb_id=clean_id,
                ),
                timeout=2.5,
            )
        except Exception:
            network = None
    return {
        "id": clean_id,
        "type": type,
        "name": str(meta.get("name") or clean_id),
        "poster": meta.get("poster"),
        "release_info": str(meta.get("releaseInfo") or ""),
        "description": str(meta.get("description") or ""),
        "network": network,
        "seasons": seasons,
        "episodes": episodes,
        "videos": episodes,
        "error": None,
    }
