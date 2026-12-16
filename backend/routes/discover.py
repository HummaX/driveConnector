"""Catalog discovery, torrent streaming, RAM-backed HLS session control, and WebP sprite routes."""

import asyncio
from datetime import datetime, timezone
import hashlib
import ipaddress
import json
import logging
import os
from pathlib import Path
import re
import shutil
import socket
import sys
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote, urlencode, urlparse
import uuid

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse, Response as PlainResponse
import httpx
from pydantic import BaseModel

try:
    from backend.auth import create_signed_media_params, get_current_user, get_current_user_flexible, require_admin
    from backend.config import settings as global_settings
    from backend.database import get_repository
    from backend.downloader import validate_external_url
    from backend.hls_manager import (
        HLSSessionManager,
        validate_hls_filename,
        validate_infohash,
        validate_session_id,
    )
    from backend.media_enrichment import (
        detect_provider_from_filename,
        lookup_streaming_provider,
        normalize_streaming_provider,
    )
    from backend.metadata import validate_storage_path, validate_video_id
    from backend.torrent_client import (
        add_magnet,
        apply_torrent_speed_preferences,
        build_magnet_uri,
        delete_torrent,
        effective_torrent_client_url,
        get_torrent_files,
        get_torrent_transfer_stats,
        get_torrents,
        is_torrent_client_available,
        normalize_torrent_transfer,
        pause_torrent,
        prioritize_single_video_file,
        prioritize_torrent_files,
        resolve_downloaded_video_file,
        resume_torrent,
        select_target_file_index,
        set_torrent_file_priority,
    )
    from backend.sprite_worker import AnimatedSpriteQueue, validate_media_key
    from backend.torrent_parser import parse_torrent_filename
except ImportError:
    from auth import create_signed_media_params, get_current_user, get_current_user_flexible, require_admin
    from config import settings as global_settings
    from database import get_repository
    from downloader import validate_external_url
    from hls_manager import (
        HLSSessionManager,
        validate_hls_filename,
        validate_infohash,
        validate_session_id,
    )
    from media_enrichment import (  # type: ignore
        detect_provider_from_filename,
        lookup_streaming_provider,
        normalize_streaming_provider,
    )
    from metadata import validate_storage_path, validate_video_id
    from torrent_client import (
        add_magnet,
        apply_torrent_speed_preferences,
        build_magnet_uri,
        delete_torrent,
        effective_torrent_client_url,
        get_torrent_files,
        get_torrent_transfer_stats,
        get_torrents,
        is_torrent_client_available,
        normalize_torrent_transfer,
        pause_torrent,
        prioritize_single_video_file,
        prioritize_torrent_files,
        resolve_downloaded_video_file,
        resume_torrent,
        select_target_file_index,
        set_torrent_file_priority,
    )
    from sprite_worker import AnimatedSpriteQueue, validate_media_key
    from torrent_parser import parse_torrent_filename

router = APIRouter(tags=["discover", "hls", "sprites"])
logger = logging.getLogger(__name__)

MEDIA_EXTENSIONS = (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts")


class HLSStartRequest(BaseModel):
    infohash: Optional[str] = None
    file_idx: int = 0
    video_id: Optional[str] = None
    start_sec: float = 0.0
    title: Optional[str] = None
    sources: Optional[List[str]] = None


class HLSSeekRequest(BaseModel):
    start: float = 0.0


class SpriteEnqueueRequest(BaseModel):
    infohash: Optional[str] = None
    file_idx: int = 0
    video_id: Optional[str] = None


class DiscoverDownloadRequest(BaseModel):
    infohash: str
    file_idx: int = 0
    title: Optional[str] = None
    filename: Optional[str] = None
    poster_url: Optional[str] = None
    imdb_id: Optional[str] = None
    media_type: Optional[str] = None
    series_name: Optional[str] = None
    season_number: Optional[int] = None
    episode_number: Optional[int] = None
    pack_id: Optional[str] = None
    pack_title: Optional[str] = None
    network: Optional[str] = None
    sources: Optional[List[str]] = None
    force: bool = False


class SeasonPackDownloadRequest(BaseModel):
    imdb_id: str
    series_name: str
    season: int = 1
    poster_url: Optional[str] = None
    max_episodes: int = 24


def _get_settings(request: Request) -> Any:
    return getattr(request.app.state, "settings", None) or global_settings


def _effective_stream_engine_url(app_settings: Any) -> str:
    """Route loopback STREAM_ENGINE_URL to the Gluetun service host when running in Docker Compose."""
    raw = (
        getattr(app_settings, "STREAM_ENGINE_URL", "")
        or getattr(app_settings, "STREMIO_SERVER_URL", "")
        or "http://127.0.0.1:11470"
    ).strip().rstrip("/")
    parsed = urlparse(raw)
    ctrl_raw = (getattr(app_settings, "GLUETUN_CONTROL_URL", "") or "").strip()
    ctrl_host = (urlparse(ctrl_raw).hostname or "").strip() if ctrl_raw else ""
    loopbacks = {"127.0.0.1", "localhost", "::1"}
    if (parsed.hostname or "").lower() in loopbacks and ctrl_host and ctrl_host.lower() not in loopbacks:
        scheme = parsed.scheme or "http"
        port = parsed.port or 11470
        host_part = f"[{ctrl_host}]" if ":" in ctrl_host else ctrl_host
        return f"{scheme}://{host_part}:{port}"
    return raw


def _get_hls_manager(request: Request) -> HLSSessionManager:
    mgr = getattr(request.app.state, "hls_manager", None)
    if mgr is None:
        app_settings = _get_settings(request)
        mgr = HLSSessionManager(
            app_settings.hls_ram_dir,
            idle_timeout_seconds=getattr(app_settings, "HLS_SESSION_IDLE_SECONDS", 120),
        )
        request.app.state.hls_manager = mgr
    return mgr


def _get_sprite_queue(request: Request) -> AnimatedSpriteQueue:
    queue = getattr(request.app.state, "sprite_queue", None)
    if queue is None:
        app_settings = _get_settings(request)
        queue = AnimatedSpriteQueue(app_settings.sprites_dir, max_concurrent=2)
        request.app.state.sprite_queue = queue
    return queue


def _is_admin_user(user: Optional[Dict[str, Any]], app_settings: Any) -> bool:
    if not user:
        return False
    return bool(
        user.get("role") == "admin"
        or user.get("username") == getattr(app_settings, "ADMIN_USERNAME", "admin")
    )


def _video_belongs_to_user(video: Dict[str, Any], user: Optional[Dict[str, Any]], app_settings: Any) -> bool:
    if getattr(app_settings, "DISABLE_AUTH", False):
        return True
    if _is_admin_user(user, app_settings):
        return True
    owner = (video.get("owner_username") or "").strip()
    return bool(owner) and bool(user) and owner == user.get("username")


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        return int(val) if val is not None else default
    except (TypeError, ValueError):
        return default


async def _assert_hls_session_owner(session: Any, user: Optional[Dict[str, Any]], app_settings: Any) -> None:
    if session is None:
        return
    if getattr(app_settings, "DISABLE_AUTH", False) or _is_admin_user(user, app_settings):
        return
    sess_owner = (getattr(session, "owner_username", None) or "").strip()
    if sess_owner and (not user or sess_owner != user.get("username")):
        raise HTTPException(status_code=404, detail="HLS session not found.")


async def _assert_sprite_owner(request: Request, media_key: str, user: Optional[Dict[str, Any]]) -> None:
    app_settings = _get_settings(request)
    if getattr(app_settings, "DISABLE_AUTH", False) or _is_admin_user(user, app_settings):
        return
    repo = getattr(request.app.state, "repository", None) or get_repository()
    if repo is None:
        return
    video = await repo.get_by_id(media_key)
    if video is not None and not _video_belongs_to_user(video, user, app_settings):
        raise HTTPException(status_code=404, detail="Sprite sheet not found.")


async def _resolve_media_source(
    request: Request,
    infohash: Optional[str],
    file_idx: int,
    video_id: Optional[str],
    current_user: Optional[Dict[str, Any]] = None,
) -> tuple[str, str, float]:
    app_settings = _get_settings(request)
    if infohash:
        clean_hash = validate_infohash(infohash)
        if file_idx < 0:
            raise HTTPException(status_code=400, detail="file_idx must be non-negative.")
        base = _effective_stream_engine_url(app_settings)
        return f"{base}/{clean_hash}/{file_idx}", f"{clean_hash}_{file_idx}", 0.0

    if video_id:
        clean_id = validate_video_id(video_id)
        repo = getattr(request.app.state, "repository", None) or get_repository()
        video = await repo.get_by_id(clean_id)
        if not video or (current_user is not None and not _video_belongs_to_user(video, current_user, app_settings)):
            raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")
        local_path: Optional[Path] = None
        if video.get("local_path"):
            try:
                cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
                if cand.is_file():
                    local_path = cand
            except HTTPException:
                local_path = None
        if local_path is None:
            for ext in MEDIA_EXTENSIONS:
                cand = app_settings.videos_dir / f"{clean_id}{ext}"
                if cand.is_file():
                    local_path = cand
                    break
        if local_path is None:
            raise HTTPException(status_code=400, detail="Local media file not ready for HLS playback.")
        return str(local_path), clean_id, float(video.get("duration_seconds") or 0.0)

    raise HTTPException(status_code=400, detail="Provide either infohash or video_id.")


def _normalize_addon_base(raw_url: str) -> str:
    clean = (raw_url or "").strip().rstrip("/")
    if clean.endswith("/manifest.json"):
        clean = clean[: -len("/manifest.json")]
    parsed = urlparse(clean)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Invalid stream provider URL.")
    return clean


DEFAULT_STREAM_PROVIDER_FALLBACKS = (
    "https://torrentsdb.com",
    "https://peerflix.mov",
)

_PROVIDER_SEED_LEECH_PAIR_RE = re.compile(r"(?:👤|👥)\s*(\d+)\s*/\s*(\d+)")
_PROVIDER_SEEDS_RE = re.compile(r"(?:👤|👥|\bseeds?(?:ers)?\s*[:=]?|\bs\s*:)\s*(\d+)", re.IGNORECASE)
_PROVIDER_LEECHERS_RE = re.compile(r"(?:\bleech(?:ers?)?\s*[:=]?|\bl\s*:|⬇️|⬇)\s*(\d+)", re.IGNORECASE)
_PROVIDER_SIZE_RE = re.compile(r"(?:💾\s*)?(\d+(?:\.\d+)?\s*(?:TB|GB|MB))", re.IGNORECASE)
_PROVIDER_TRACKER_RE = re.compile(r"(?:⚙️|🌐)\s*([^\n\r]+)")
_PROVIDER_QUALITY_RE = re.compile(r"(2160p|4K|1080p|720p|480p|REMUX|HDR10\+?|DV|BluRay|WEB-DL|WEBRip)", re.IGNORECASE)


async def _require_vpn_connected(request: Request) -> None:
    """Block stream lookup and torrent download when VPN is disconnected."""
    app_settings = _get_settings(request)
    require_vpn = getattr(
        app_settings,
        "REQUIRE_VPN_FOR_DISCOVER",
        getattr(app_settings, "REQUIRE_VPN_FOR_STREMIO", True),
    )
    if not require_vpn:
        return
    control_url = getattr(app_settings, "GLUETUN_CONTROL_URL", "http://127.0.0.1:8001")
    api_key = getattr(app_settings, "GLUETUN_API_KEY", "") or ""
    tracker = _get_vpn_tracker(request)
    vpn = await tracker.get_status(control_url, api_key=api_key, force=False)
    if not vpn.get("connected"):
        raise HTTPException(
            status_code=403,
            detail="VPN is not connected. Enable VPN in Admin before downloading.",
        )


def parse_provider_stream(item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Extract clean release title, quality, seeders, file size, and tracker from stream provider JSON."""
    ih = (item.get("infoHash") or item.get("infohash") or "").strip().lower()
    if not ih:
        return None
    f_idx = max(0, _safe_int(item.get("fileIdx"), 0))
    raw_name = str(item.get("name") or "HD Stream").strip()
    raw_title = str(item.get("title") or item.get("description") or raw_name or ih).strip()
    combined = f"{raw_name}\n{raw_title}"

    first_line = next((ln.strip() for ln in raw_title.splitlines() if ln.strip()), raw_name)
    pair_match = _PROVIDER_SEED_LEECH_PAIR_RE.search(combined)
    if pair_match:
        seeds = max(0, int(pair_match.group(1)))
        leechers = max(0, int(pair_match.group(2)))
    else:
        seeds_match = _PROVIDER_SEEDS_RE.search(combined)
        if seeds_match:
            seeds = max(0, int(seeds_match.group(1)))
        else:
            try:
                seeds = max(0, int(item.get("seed") if item.get("seed") is not None else (item.get("seeds") or 0)))
            except (TypeError, ValueError):
                seeds = 0

        leech_match = _PROVIDER_LEECHERS_RE.search(combined)
        if leech_match:
            leechers = max(0, int(leech_match.group(1)))
        else:
            raw_leech = item.get("leechers") if item.get("leechers") is not None else item.get("leech")
            if raw_leech is not None:
                try:
                    leechers = max(0, int(raw_leech))
                except (TypeError, ValueError):
                    leechers = 0
            elif item.get("peers") is not None:
                try:
                    peers_num = int(item["peers"])
                    leechers = max(0, peers_num - seeds) if peers_num >= seeds else max(0, peers_num)
                except (TypeError, ValueError):
                    leechers = 0
            else:
                leechers = 0
    size_match = _PROVIDER_SIZE_RE.search(combined)
    size = size_match.group(1).upper() if size_match else ""
    prov_match = _PROVIDER_TRACKER_RE.search(combined)
    provider = prov_match.group(1).strip() if prov_match else ""

    behavior_hints = item.get("behaviorHints") or {}
    hint_filename = str(behavior_hints.get("filename") or "").strip()
    parsed_meta = parse_torrent_filename(hint_filename or first_line)
    if not parsed_meta.get("format") and not parsed_meta.get("video_codec") and hint_filename:
        parsed_meta = parse_torrent_filename(first_line)

    q_tags = []
    for m in _PROVIDER_QUALITY_RE.finditer(combined):
        tok = m.group(1)
        norm = "4K" if tok.lower() in ("4k", "2160p") else tok
        if norm.lower() not in {x.lower() for x in q_tags}:
            q_tags.append(norm)
        if len(q_tags) >= 3:
            break
    if not q_tags:
        for fallback_tok in (parsed_meta.get("resolution"), parsed_meta.get("format")):
            if fallback_tok:
                q_tags.append(fallback_tok)
    quality = " · ".join(q_tags)

    return {
        "infohash": ih,
        "file_idx": f_idx,
        "name": raw_name,
        "title": raw_title,
        "release_title": first_line,
        "clean_name": parsed_meta["clean_name"],
        "quality": quality,
        "format": parsed_meta["format"],
        "video_codec": parsed_meta["video_codec"],
        "audio": parsed_meta["audio"],
        "hdr": parsed_meta["hdr"],
        "group": parsed_meta["group"],
        "parsed": parsed_meta,
        "seeds": seeds,
        "leechers": leechers,
        "size": size,
        "provider": provider,
        "behavior_hints": behavior_hints,
        "sources": list(item.get("sources") or [])[:30],
    }


@router.get("/api/discover/streams")
async def list_discover_streams(
    request: Request,
    type: str = Query(..., pattern="^(movie|series)$"),
    id: str = Query(..., min_length=1, max_length=128),
    addon_url: Optional[str] = Query(None),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Fetch torrent stream candidates (infohash, seeds, size, quality) with automatic failover."""
    await _require_vpn_connected(request)
    app_settings = _get_settings(request)
    stream_path = f"/stream/{type}/{quote(id.strip(), safe=':')}.json"

    candidates: List[str] = []
    if addon_url and addon_url.strip():
        addon_base = _normalize_addon_base(addon_url)
        try:
            await asyncio.to_thread(validate_external_url, addon_base)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Blocked unsafe provider URL: {exc}") from exc
        candidates.append(addon_base)
    else:
        raw_configured = (
            getattr(app_settings, "STREAM_PROVIDER_URL", "")
            or getattr(app_settings, "STREMIO_ADDON_URL", "")
            or "https://torrentio.strem.fun"
        ).strip()
        raw_parts = [p.strip() for p in raw_configured.split(",") if p.strip()] or ["https://torrentio.strem.fun"]
        for raw_entry in [*raw_parts, *DEFAULT_STREAM_PROVIDER_FALLBACKS]:
            base = _normalize_addon_base(raw_entry)
            if base not in candidates:
                candidates.append(base)

    any_ok = False
    last_error = "No stream sources available"

    async with httpx.AsyncClient(
        timeout=12.0,
        follow_redirects=True,
        headers={
            "Accept": "application/json",
            "User-Agent": "CloudCinema/2.1",
        },
    ) as client:
        for candidate_base in candidates:
            target_url = f"{candidate_base}{stream_path}"
            try:
                resp = await client.get(target_url)
            except Exception as exc:
                last_error = f"Failed to query {candidate_base}: {exc}"
                continue

            if resp.status_code != 200:
                last_error = f"Stream provider ({candidate_base}) returned HTTP {resp.status_code}"
                continue

            try:
                data = resp.json() or {}
            except Exception as exc:
                last_error = f"Invalid JSON from {candidate_base}: {exc}"
                continue

            any_ok = True
            seen_keys: set[tuple[str, int]] = set()
            normalized: List[Dict[str, Any]] = []
            for item in data.get("streams") or []:
                parsed = parse_provider_stream(item)
                if parsed is None:
                    continue
                dedup_key = (parsed["infohash"], parsed["file_idx"])
                if dedup_key in seen_keys:
                    continue
                seen_keys.add(dedup_key)
                normalized.append(parsed)

            if normalized:
                normalized.sort(key=lambda s: s.get("seeds", 0), reverse=True)
                return {
                    "addon_configured": True,
                    "addon_source": candidate_base,
                    "count": len(normalized),
                    "streams": normalized,
                }

    if any_ok:
        return {"addon_configured": True, "addon_source": candidates[0], "count": 0, "streams": []}
    raise HTTPException(status_code=502, detail=last_error)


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

    try:
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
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
        normalized.append(
            {
                "id": mid,
                "type": str(meta.get("type") or type),
                "name": name,
                "poster": meta.get("poster") or None,
                "release_info": str(meta.get("releaseInfo") or meta.get("year") or "").strip(),
                "imdb_rating": str(meta.get("imdbRating") or "").strip(),
                "genres": list(meta.get("genres") or [])[:3],
                "description": str(meta.get("description") or "").strip(),
                "network": None,
            }
        )

    if "unittest" not in sys.modules and normalized:
        sem = asyncio.Semaphore(6)

        async def _tag_entry(entry: Dict[str, Any], pclient: httpx.AsyncClient) -> None:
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

        async with httpx.AsyncClient(follow_redirects=True) as pclient:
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

    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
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
        episodes.append(
            {
                "id": ep_id,
                "season": season_num,
                "episode": ep_num,
                "title": str(vid.get("title") or vid.get("name") or f"Episode {ep_num}").strip(),
                "released": str(vid.get("released") or "")[:10],
            }
        )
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


def _get_transfers(request: Request) -> Dict[str, Dict[str, Any]]:
    transfers = getattr(request.app.state, "transfers", None)
    if transfers is None:
        transfers = {}
        request.app.state.transfers = transfers
    return transfers


def parse_stream_engine_stats(stats: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize stream engine stats.json payload into Active Transfers telemetry."""
    downloaded = int(stats.get("downloaded") or stats.get("streamDownloaded") or 0)
    total = int(stats.get("streamLen") or stats.get("length") or stats.get("totalBytes") or 0)
    speed_bps = float(stats.get("downloadSpeed") or 0.0)
    speed_mbs = round(speed_bps / (1024 * 1024), 2) if speed_bps > 0 else 0.0
    eta_sec = int((total - downloaded) / speed_bps) if speed_bps > 0 and total > downloaded else 0

    raw_pct = stats.get("streamProgress")
    if raw_pct is None:
        raw_pct = stats.get("progress")
    if raw_pct is not None:
        try:
            pct = float(raw_pct)
            if 0.0 < pct <= 1.0 and total > 0 and (downloaded / total) > 0.02:
                pct *= 100.0
        except (TypeError, ValueError):
            pct = (downloaded / total) * 100.0 if total > 0 else 0.0
    else:
        pct = (downloaded / total) * 100.0 if total > 0 else 0.0
    pct = round(max(0.0, min(100.0, pct)), 1)

    peers_val = stats.get("peers")
    if isinstance(peers_val, (list, dict)):
        peers = len(peers_val)
    elif peers_val is not None:
        peers = int(peers_val)
    else:
        peers = int(stats.get("unchoked") or stats.get("swarmConnections") or stats.get("seeders") or 0)

    return {
        "downloaded_bytes": max(0, downloaded),
        "total_bytes": max(0, total),
        "speed_bytes_sec": int(max(0.0, speed_bps)),
        "speed_mbs": speed_mbs,
        "eta_seconds": max(0, eta_sec),
        "percentage": pct,
        "peers": max(0, peers),
    }


async def _sync_torrent_transfers_state(
    app_settings: Any,
    repo: Any,
    transfers: Dict[str, Dict[str, Any]],
    tasks: Dict[str, asyncio.Task],
    *,
    spawn_missing_watchers: bool = False,
) -> int:
    """Sync active torrent downloads into transfers and recover orphaned jobs after restarts."""
    torrent_url = effective_torrent_client_url(app_settings)
    if not torrent_url:
        return 0
    torrent_items = await get_torrents(torrent_url, category="driveconnector")
    if not torrent_items and not any(t.get("engine") in {"torrent_client", "qbittorrent"} for t in transfers.values()):
        return 0

    recovered_count = 0
    by_hash = {str(it.get("hash") or "").strip().lower(): it for it in torrent_items if it.get("hash")}

    for ih, raw_info in by_hash.items():
        norm = normalize_torrent_transfer(raw_info)
        tags = [t.strip() for t in str(raw_info.get("tags") or "").split(",") if t.strip()]
        tagged_vid = next((t for t in tags if t.startswith(("discover-", "stremio-"))), "")
        existing_entry = next(
            (
                e
                for e in transfers.values()
                if e.get("engine") in {"torrent_client", "qbittorrent"} and str(e.get("infohash") or "").lower() == ih
            ),
            None,
        )
        video_id = (existing_entry or {}).get("video_id") or tagged_vid or f"discover-{ih[:16]}-0"
        if existing_entry is None:
            doc = await repo.get_by_id(video_id)
            if doc and doc.get("status") == "LOCAL_READY":
                continue
            title = (doc or {}).get("title") or str(raw_info.get("name") or f"Torrent · {ih[:10]}").strip()
            transfers[video_id] = {
                "video_id": video_id,
                "title": title,
                "source": "DISCOVER_VPN",
                "engine": "torrent_client",
                "download_mode": "direct_download",
                "infohash": ih,
                "file_idx": 0,
                "filename": raw_info.get("name"),
                "poster_url": (doc or {}).get("poster_url"),
                "sources": [],
                "status": "PAUSED" if norm["is_paused"] else "DOWNLOADING",
                "stage": "Resuming download",
                "downloaded_bytes": 0,
                "total_bytes": 0,
                "speed_bytes_sec": 0,
                "speed_mbs": 0.0,
                "eta_seconds": 0,
                "percentage": 0.0,
                "peers": 0,
                "seeds": 0,
                "leechers": 0,
                "error": None,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
            existing_entry = transfers[video_id]
            recovered_count += 1

        if existing_entry.get("status") not in {"DOWNLOADING", "PAUSED"}:
            continue

        existing_entry.update({
            "downloaded_bytes": norm["downloaded_bytes"],
            "total_bytes": norm["total_bytes"] or int(existing_entry.get("total_bytes") or 0),
            "speed_bytes_sec": norm["speed_bytes_sec"],
            "speed_mbs": norm["speed_mbs"],
            "eta_seconds": norm["eta_seconds"],
            "percentage": norm["percentage"],
            "peers": norm["peers"],
            "seeds": norm["seeds"],
            "leechers": norm["leechers"],
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })
        if norm["is_paused"]:
            existing_entry["status"] = "PAUSED"
            existing_entry["stage"] = "Paused"
        elif norm["is_complete"]:
            existing_entry["stage"] = "Finalizing downloaded file..."
        elif norm["speed_bytes_sec"] > 0:
            existing_entry["status"] = "DOWNLOADING"
            existing_entry["stage"] = (
                f"Ready in {_format_eta_words(norm['eta_seconds'])}"
                if norm["eta_seconds"] > 0
                else "Downloading..."
            )
        elif norm["peers"] > 0:
            existing_entry["status"] = "DOWNLOADING"
            existing_entry["stage"] = "Connecting to sources..."

        if spawn_missing_watchers:
            cur_task = tasks.get(video_id)
            if cur_task is None or cur_task.done():
                _spawn_torrent_watcher(
                    tasks,
                    repo,
                    app_settings,
                    transfers,
                    torrent_url,
                    video_id,
                    ih,
                    int(existing_entry.get("file_idx") or 0),
                    poster_url=existing_entry.get("poster_url"),
                )

    return recovered_count


async def recover_torrent_transfers_on_startup(app: Any) -> int:
    """Re-attach any active torrent downloads from before a container restart."""
    app_settings = getattr(app.state, "settings", None) or global_settings
    repo = getattr(app.state, "repository", None) or get_repository()
    transfers = getattr(app.state, "transfers", None)
    if transfers is None:
        transfers = {}
        app.state.transfers = transfers
    tasks = getattr(app.state, "download_tasks", None)
    if tasks is None:
        tasks = {}
        app.state.download_tasks = tasks
    return await _sync_torrent_transfers_state(
        app_settings, repo, transfers, tasks, spawn_missing_watchers=True
    )


async def refresh_torrent_transfers(request: Request) -> None:
    """Poll download engines for active DISCOVER_VPN transfers."""
    transfers = _get_transfers(request)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    tasks = _get_download_tasks(request)

    await _sync_torrent_transfers_state(
        app_settings, repo, transfers, tasks, spawn_missing_watchers=True
    )

    active = [
        (key, entry)
        for key, entry in list(transfers.items())
        if entry.get("source") in {"DISCOVER_VPN", "STREMIO_VPN"}
        and entry.get("engine") not in {"torrent_client", "qbittorrent"}
        and entry.get("status") in {"DOWNLOADING", "PROCESSING"}
        and entry.get("infohash")
    ]
    if not active:
        return

    base = _effective_stream_engine_url(app_settings)
    async with httpx.AsyncClient(timeout=1.5, follow_redirects=True) as client:
        for _, entry in active:
            ih = entry["infohash"]
            f_idx = int(entry.get("file_idx") or 0)
            stats_payload: Optional[Dict[str, Any]] = None
            for url in (f"{base}/{ih}/{f_idx}/stats.json", f"{base}/stats.json"):
                try:
                    resp = await client.get(url, headers={"Accept": "application/json"})
                    if resp.status_code == 200:
                        data = resp.json()
                        if isinstance(data, dict) and any(
                            k in data for k in ("downloaded", "streamLen", "downloadSpeed", "streamProgress", "peers")
                        ):
                            stats_payload = data
                            break
                except Exception:
                    continue

            if not stats_payload:
                continue

            parsed = parse_stream_engine_stats(stats_payload)
            if entry.get("download_mode") == "direct_download":
                # Keep exact HTTP disk stream counters; only enrich peer count and initial total_bytes
                entry["peers"] = parsed["peers"]
                if not entry.get("total_bytes") and parsed["total_bytes"] > 0:
                    entry["total_bytes"] = parsed["total_bytes"]
                if int(entry.get("downloaded_bytes") or 0) == 0 and parsed["peers"] > 0:
                    entry["stage"] = f"Connected to {parsed['peers']} VPN peers · buffering..."
                entry["updated_at"] = datetime.now(timezone.utc).isoformat()
                continue

            entry.update(parsed)
            entry["updated_at"] = datetime.now(timezone.utc).isoformat()
            if parsed["percentage"] >= 99.9 and parsed["total_bytes"] > 0:
                entry["status"] = "LOCAL_READY"
                entry["stage"] = "Ready to play"
                entry["speed_bytes_sec"] = 0
                entry["speed_mbs"] = 0.0
                entry["eta_seconds"] = 0
            elif parsed["peers"] > 0 or parsed["downloaded_bytes"] > 0:
                entry["stage"] = (
                    f"Downloading via VPN ({parsed['peers']} peers)"
                    if parsed["peers"] > 0
                    else "Downloading via VPN torrent"
                )
            else:
                entry["stage"] = "Connecting to VPN torrent peers..."


def _format_eta_words(seconds: int) -> str:
    sec = max(0, int(seconds or 0))
    if sec < 60:
        return f"{sec}s"
    mins, rem = divmod(sec, 60)
    if mins < 60:
        return f"{mins}m {rem}s"
    hrs, mins = divmod(mins, 60)
    return f"{hrs}h {mins:02d}m"


def _infer_stream_ext(
    filename: Optional[str] = None,
    content_type: str = "",
    content_disp: str = "",
) -> str:
    for candidate in (filename or "", content_disp or ""):
        low = candidate.lower()
        for ext in MEDIA_EXTENSIONS:
            if ext in low:
                return ext
    ct = (content_type or "").lower()
    if "matroska" in ct:
        return ".mkv"
    if "webm" in ct:
        return ".webm"
    if "quicktime" in ct:
        return ".mov"
    if "x-msvideo" in ct:
        return ".avi"
    return ".mp4"


DEFAULT_PUBLIC_TRACKERS = (
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://open.demonii.com:1337/announce",
    "udp://exodus.desync.com:6969/announce",
    "udp://tracker.openbittorrent.com:6969/announce",
    "udp://tracker.dler.org:6969/announce",
    "udp://tracker.tiny-vps.com:6969/announce",
    "udp://explodie.org:6969/announce",
    "udp://p4p.arenabg.com:1337/announce",
    "udp://tracker.bittor.pw:1337/announce",
    "udp://tracker.therarbg.to:6969/announce",
    "udp://tracker-udp.gbitt.info:80/announce",
    "udp://opentracker.io:6969/announce",
    "udp://tracker.dump.cl:6969/announce",
    "udp://tracker.fnix.net:6969/announce",
    "udp://tracker.qu.ax:6969/announce",
    "udp://tracker.0x7c0.com:6969/announce",
    "udp://bt.ktrackers.com:6666/announce",
    "udp://isk.richardsw.club:6969/announce",
    "udp://retracker01-msk-virt.corbina.net:80/announce",
    "udp://www.torrent.eu.org:451/announce",
    "http://tracker.opentrackr.org:1337/announce",
    "http://tracker.gbitt.info:80/announce",
    "http://tracker.dler.org:6969/announce",
    "https://tracker.tamersunion.org:443/announce",
    "https://tracker.gbitt.info:443/announce",
)

ENGINE_ULTRA_FAST_SETTINGS: Dict[str, Any] = {
    "cacheSize": 10 * 1024 * 1024 * 1024,
    "btMaxConnections": 400,
    "btHandshakeTimeout": 20000,
    "btRequestTimeout": 4000,
    "btDownloadSpeedSoftLimit": 50 * 1024 * 1024,
    "btDownloadSpeedHardLimit": 200 * 1024 * 1024,
    "btMinPeersForStable": 25,
}
_STREAM_ENGINE_TUNED_AT: Dict[str, float] = {}


async def _apply_stream_engine_speed_profile(client: Any, engine_base: str) -> None:
    """Apply high-throughput BitTorrent peer/speed settings on the stream engine."""
    if not hasattr(client, "post"):
        return
    clean_base = engine_base.rstrip("/")
    now = time.monotonic()
    last = _STREAM_ENGINE_TUNED_AT.get(clean_base, 0.0)
    if last and (now - last) < 300.0:
        return
    try:
        resp = await client.post(f"{clean_base}/settings", json=ENGINE_ULTRA_FAST_SETTINGS)
        if getattr(resp, "status_code", 200) < 500:
            _STREAM_ENGINE_TUNED_AT[clean_base] = now
    except Exception:
        pass


async def _bootstrap_stream_engine(
    client: Any,
    engine_base: str,
    infohash: str,
    extra_sources: Optional[List[str]] = None,
) -> None:
    """Apply Ultra-Fast engine settings and initialize the torrent engine with DHT and trackers."""
    if not hasattr(client, "post"):
        return

    await _apply_stream_engine_speed_profile(client, engine_base)

    announce: List[str] = []
    sources: List[str] = [f"dht:{infohash}"]
    for raw in [*(extra_sources or []), *DEFAULT_PUBLIC_TRACKERS]:
        s = str(raw or "").strip()
        if not s:
            continue
        if s.startswith("dht:") and s not in sources:
            sources.append(s)
            continue
        tr = s[8:].strip() if s.startswith("tracker:") else s
        if tr and tr.startswith(("udp://", "http://", "https://", "wss://")):
            if tr not in announce:
                announce.append(tr)
            tagged = f"tracker:{tr}"
            if tagged not in sources:
                sources.append(tagged)

    payload = {
        "torrent": {
            "infoHash": infohash,
            "announce": announce,
        },
        "peerSearch": {
            "min": 80,
            "max": 400,
            "sources": sources,
        },
    }
    try:
        resp = await client.post(
            f"{engine_base.rstrip('/')}/{infohash}/create",
            json=payload,
        )
        if getattr(resp, "status_code", 200) not in (200, 201, 204, 404, 405):
            logger.debug("Stream engine /create returned HTTP %s", getattr(resp, "status_code", "?"))
    except (httpx.ConnectError, httpx.ConnectTimeout, OSError) as exc:
        raise RuntimeError(
            f"Cannot reach download stream engine at {engine_base}: {exc}"
        ) from exc
    except Exception:
        pass


def _get_download_tasks(request: Request) -> Dict[str, asyncio.Task]:
    tasks = getattr(request.app.state, "download_tasks", None)
    if tasks is None:
        tasks = {}
        request.app.state.download_tasks = tasks
    return tasks


def _build_discover_dest_path(
    videos_dir: Path,
    video_id: str,
    title: Optional[str],
    ext: str,
    filename_hint: Optional[str] = None,
    source_path: Optional[Path] = None,
) -> Path:
    """Choose a human-readable, collision-safe filename inside videos_dir for Discover downloads."""
    clean_ext = str(ext or ".mkv").strip().lower()
    if not clean_ext.startswith("."):
        clean_ext = f".{clean_ext}"

    def _is_internal_or_blank(val: str) -> bool:
        s = Path(val.strip()).stem.strip()
        if not s:
            return True
        if s.lower().startswith(("media ·", "media -")):
            return True
        return bool(
            re.fullmatch(r"(?:discover|stremio)-[0-9a-zA-Z_-]{8,}", s, re.IGNORECASE)
            or re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", s, re.IGNORECASE)
            or re.fullmatch(r"[0-9a-f]{16,}", s, re.IGNORECASE)
        )

    raw_base = ""
    for candidate in (title, Path(filename_hint).stem if filename_hint else ""):
        cand_str = str(candidate or "").strip()
        cand_stem = re.sub(
            r"\.(?:mp4|mkv|webm|mov|m4v|avi|ts|mpeg|mpg)$",
            "",
            cand_str,
            flags=re.IGNORECASE,
        ).strip()
        if cand_stem and not _is_internal_or_blank(cand_stem):
            raw_base = cand_stem
            break

    if not raw_base:
        return videos_dir / f"{video_id}{clean_ext}"

    sanitized = raw_base.replace(":", " - ")
    sanitized = re.sub(r'[<>"/\\|?*\x00-\x1f]', " ", sanitized)
    sanitized = re.sub(r"\s+", " ", sanitized).strip(" .")
    if len(sanitized) > 140:
        sanitized = sanitized[:140].rstrip(" .-")
    if not sanitized or _is_internal_or_blank(sanitized):
        return videos_dir / f"{video_id}{clean_ext}"

    src_resolved = source_path.resolve() if source_path is not None else None
    cand_path = videos_dir / f"{sanitized}{clean_ext}"
    if not cand_path.exists() or (src_resolved is not None and cand_path.resolve() == src_resolved):
        return cand_path

    short_id = re.sub(r"[^a-zA-Z0-9]", "", video_id)[-8:] or "copy"
    alt_path = videos_dir / f"{sanitized} [{short_id}]{clean_ext}"
    if not alt_path.exists() or (src_resolved is not None and alt_path.resolve() == src_resolved):
        return alt_path

    return videos_dir / f"{video_id}{clean_ext}"


async def _finalize_downloaded_video(
    repo: Any,
    app_settings: Any,
    transfers: Dict[str, Dict[str, Any]],
    video_id: str,
    dest_path: Path,
    poster_url: Optional[str] = None,
) -> None:
    """Probe metadata tracks for a completed torrent file and mark LOCAL_READY."""
    try:
        from backend.routes.media import _extract_and_save_metadata
    except ImportError:
        from routes.media import _extract_and_save_metadata

    final_size = dest_path.stat().st_size
    await repo.update_video(
        video_id,
        {
            "status": "PROCESSING",
            "local_path": str(dest_path),
            "file_size_bytes": final_size,
        },
    )
    if video_id in transfers:
        transfers[video_id].update({
            "status": "PROCESSING",
            "stage": "Probing streams & preparing playback",
            "downloaded_bytes": final_size,
            "total_bytes": final_size,
            "speed_bytes_sec": 0,
            "speed_mbs": 0.0,
            "eta_seconds": 0,
            "percentage": 15.0,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })
    await _extract_and_save_metadata(
        repo, app_settings, video_id, dest_path, transfer_entry=transfers.get(video_id)
    )
    ready_updates: Dict[str, Any] = {"status": "LOCAL_READY"}
    if poster_url:
        ready_updates["poster_url"] = poster_url
    await repo.update_video(video_id, ready_updates)

    # Automatically match title, poster artwork, year & series metadata in backend
    if "unittest" not in sys.modules:
        try:
            try:
                from backend.media_enrichment import enrich_video_record
            except ImportError:
                from media_enrichment import enrich_video_record  # type: ignore

            latest_doc = await repo.get_by_id(video_id)
            if latest_doc and (not latest_doc.get("imdb_id") or not latest_doc.get("overview")):
                await enrich_video_record(repo, latest_doc, app_settings)
        except Exception:
            pass

    if video_id in transfers:
        transfers[video_id].update({
            "status": "LOCAL_READY",
            "stage": "Ready to play",
            "percentage": 100.0,
            "eta_seconds": 0,
            "speed_bytes_sec": 0,
            "speed_mbs": 0.0,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })


def _active_torrent_siblings(
    transfers: Dict[str, Dict[str, Any]],
    infohash: str,
    exclude_video_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Return active/paused torrent transfers sharing the same infohash (season-pack siblings)."""
    clean_hash = (infohash or "").strip().lower()
    if not clean_hash:
        return []
    out: List[Dict[str, Any]] = []
    for vid, tr in transfers.items():
        if exclude_video_id and vid == exclude_video_id:
            continue
        if tr.get("engine") not in {"torrent_client", "qbittorrent"}:
            continue
        if str(tr.get("infohash") or "").strip().lower() != clean_hash:
            continue
        if tr.get("status") in {"DOWNLOADING", "PAUSED"}:
            out.append(tr)
    return out


def _cleanup_torrent_save_dir(videos_dir: Path, save_path: Optional[str], exclude_dir: Path) -> None:
    """Remove an empty/obsolete shared torrent job directory safely within videos_dir."""
    if not save_path:
        return
    root = videos_dir.resolve()
    leaf = Path(str(save_path).rstrip("/\\")).name
    if not leaf:
        return
    candidate = (videos_dir / leaf).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        return
    if candidate != root and candidate != exclude_dir.resolve() and candidate.is_dir():
        shutil.rmtree(str(candidate), ignore_errors=True)


def _spawn_torrent_watcher(
    tasks_or_request: Any,
    repo: Any,
    app_settings: Any,
    transfers: Dict[str, Dict[str, Any]],
    torrent_url: str,
    video_id: str,
    infohash: str,
    file_idx: int,
    poster_url: Optional[str] = None,
) -> asyncio.Task:
    tasks = tasks_or_request if isinstance(tasks_or_request, dict) else _get_download_tasks(tasks_or_request)

    async def _watch_torrent_download() -> None:
        job_dir = app_settings.videos_dir / video_id
        try:
            stalled_missing = 0
            last_wanted_indices: Tuple[int, ...] = ()
            while True:
                if transfers.get(video_id, {}).get("status") == "CANCELLED":
                    return
                infos = [
                    it
                    for it in await get_torrents(torrent_url, hashes=infohash)
                    if str(it.get("hash") or "").strip().lower() == infohash.strip().lower()
                ]
                if not infos:
                    stalled_missing += 1
                    if stalled_missing > 8:
                        raise RuntimeError("Download source disappeared before completion.")
                    await asyncio.sleep(1.0)
                    continue
                stalled_missing = 0
                raw_info = infos[0]
                norm = normalize_torrent_transfer(raw_info)
                siblings = _active_torrent_siblings(transfers, infohash)
                wanted_indices = tuple(
                    sorted({int(tr.get("file_idx") or 0) for tr in siblings})
                ) or (int(file_idx),)
                if (
                    wanted_indices != last_wanted_indices
                    and not norm["is_complete"]
                    and not norm["is_error"]
                ):
                    if await prioritize_torrent_files(torrent_url, infohash, list(wanted_indices)):
                        last_wanted_indices = wanted_indices

                files: Optional[List[Dict[str, Any]]] = None
                file_complete = False
                eff_downloaded = norm["downloaded_bytes"]
                cur_tr = transfers.get(video_id)
                if cur_tr is None:
                    return
                eff_total = norm["total_bytes"] or int(cur_tr.get("total_bytes") or 0)
                eff_pct = norm["percentage"]

                if len(siblings) > 1 or norm["is_complete"]:
                    files = await get_torrent_files(torrent_url, infohash)
                    if files:
                        target_idx = select_target_file_index(files, file_idx)
                        target_file = next(
                            (
                                fobj
                                for pos, fobj in enumerate(files)
                                if int(fobj.get("index") if fobj.get("index") is not None else pos) == target_idx
                            ),
                            None,
                        )
                        if target_file is not None:
                            f_size = max(0, int(target_file.get("size") or 0))
                            raw_fprog = target_file.get("progress")
                            if f_size > 0 and raw_fprog is not None:
                                f_prog = max(0.0, min(1.0, float(raw_fprog)))
                                eff_total = f_size
                                eff_downloaded = int(f_size * f_prog)
                                eff_pct = round(f_prog * 100.0, 1)
                                file_complete = f_prog >= 1.0

                cur_tr = transfers.get(video_id)
                if cur_tr is None:
                    return
                cur_tr.update({
                    "downloaded_bytes": eff_downloaded,
                    "total_bytes": eff_total,
                    "speed_bytes_sec": norm["speed_bytes_sec"],
                    "speed_mbs": norm["speed_mbs"],
                    "eta_seconds": norm["eta_seconds"],
                    "percentage": eff_pct,
                    "peers": norm["peers"],
                    "seeds": norm["seeds"],
                    "leechers": norm["leechers"],
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                })
                if raw_info.get("save_path"):
                    cur_tr["save_path"] = str(raw_info.get("save_path"))

                if norm["is_error"]:
                    raise RuntimeError("Download failed unexpectedly.")
                if norm["is_paused"]:
                    cur_tr["status"] = "PAUSED"
                    cur_tr["stage"] = "Paused"
                    await asyncio.sleep(2.0)
                    continue
                if file_complete or norm["is_complete"]:
                    files = files or await get_torrent_files(torrent_url, infohash)
                    other_active = _active_torrent_siblings(transfers, infohash, exclude_video_id=video_id)
                    eff_save_path = str(
                        raw_info.get("save_path") or transfers.get(video_id, {}).get("save_path") or ""
                    ).strip()
                    found = await asyncio.to_thread(
                        resolve_downloaded_video_file,
                        app_settings.videos_dir,
                        video_id,
                        files,
                        file_idx,
                        save_path=eff_save_path or None,
                    )
                    if found is None or not found.is_file() or found.stat().st_size == 0:
                        if file_complete and not norm["is_complete"]:
                            await asyncio.sleep(1.0)
                            continue
                        raise RuntimeError("Download finished, but no playable video file was found.")
                    ext = found.suffix.lower() or ".mkv"
                    cur_doc = None
                    try:
                        cur_doc = await repo.get_by_id(video_id)
                    except Exception:
                        cur_doc = None
                    cur_title = (
                        (cur_doc.get("title") if isinstance(cur_doc, dict) else None)
                        or transfers.get(video_id, {}).get("title")
                    )
                    final_dest = _build_discover_dest_path(
                        app_settings.videos_dir,
                        video_id,
                        cur_title,
                        ext,
                        filename_hint=found.name,
                        source_path=found,
                    )
                    if other_active:
                        if found.resolve() != final_dest.resolve() and not final_dest.exists():
                            try:
                                await asyncio.to_thread(os.link, str(found), str(final_dest))
                            except OSError:
                                await asyncio.to_thread(shutil.copy2, str(found), str(final_dest))
                    else:
                        await delete_torrent(torrent_url, infohash, delete_files=False)
                        if found.resolve() != final_dest.resolve():
                            await asyncio.to_thread(os.replace, str(found), str(final_dest))
                        if job_dir.is_dir():
                            await asyncio.to_thread(shutil.rmtree, str(job_dir), True)
                        await asyncio.to_thread(
                            _cleanup_torrent_save_dir,
                            app_settings.videos_dir,
                            eff_save_path,
                            job_dir,
                        )
                    await _finalize_downloaded_video(
                        repo, app_settings, transfers, video_id, final_dest, poster_url=poster_url
                    )
                    return

                if video_id not in transfers:
                    return
                transfers[video_id]["status"] = "DOWNLOADING"
                if norm["speed_bytes_sec"] > 0:
                    transfers[video_id]["stage"] = (
                        f"Ready in {_format_eta_words(norm['eta_seconds'])}"
                        if norm["eta_seconds"] > 0
                        else "Downloading..."
                    )
                elif norm["peers"] > 0:
                    transfers[video_id]["stage"] = "Connecting to sources..."
                else:
                    transfers[video_id]["stage"] = "Finding sources..."
                await asyncio.sleep(1.5)
        except asyncio.CancelledError:
            return
        except Exception as exc:
            await repo.update_video(video_id, {"status": "FAILED"})
            if video_id in transfers and transfers[video_id].get("status") != "CANCELLED":
                transfers[video_id].update({
                    "status": "FAILED",
                    "stage": "Download failed",
                    "speed_bytes_sec": 0,
                    "speed_mbs": 0.0,
                    "eta_seconds": 0,
                    "error": str(exc),
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                })
        finally:
            cur_task = asyncio.current_task()
            if cur_task is not None and tasks.get(video_id) is cur_task:
                tasks.pop(video_id, None)

    task = asyncio.create_task(_watch_torrent_download())
    tasks[video_id] = task
    return task


async def pause_torrent_transfer(request: Request, video_id: str) -> Dict[str, Any]:
    """Pause an active torrent transfer."""
    transfers = _get_transfers(request)
    entry = transfers.get(video_id)
    if not entry:
        raise HTTPException(status_code=404, detail="Transfer not found.")
    if entry.get("engine") not in {"torrent_client", "qbittorrent"} or not entry.get("infohash"):
        raise HTTPException(status_code=400, detail="This download cannot be paused.")
    torrent_url = effective_torrent_client_url(_get_settings(request))
    if not torrent_url or not await pause_torrent(torrent_url, entry["infohash"]):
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
    if not torrent_url or not await resume_torrent(torrent_url, entry["infohash"]):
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
    _spawn_torrent_watcher(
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
                await set_torrent_file_priority(
                    torrent_url,
                    infohash,
                    [int((entry or {}).get("file_idx") or 0)],
                    0,
                )
            else:
                await delete_torrent(torrent_url, infohash, delete_files=True)
        elif engine not in {"torrent_client", "qbittorrent"}:
            try:
                engine_base = _effective_stream_engine_url(app_settings)
                async with httpx.AsyncClient(timeout=2.0, follow_redirects=True) as client:
                    await client.get(f"{engine_base}/{infohash}/remove")
            except Exception:
                pass

    # Clean partial download artifacts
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
    if broker is not None and hasattr(broker, "list_transfers") and current_user is not None:
        visible = await broker.list_transfers(current_user.get("username") or "", is_admin, include_hidden=True)
    elif is_admin:
        visible = list(transfers.values())
    else:
        uname = current_user.get("username") if current_user else ""
        visible = [v for v in transfers.values() if v.get("owner_username") == uname]

    return {"cancelled": True, "video_id": video_id, "transfers": visible}


_EPISODE_TAG_RE = re.compile(r"\bS(\d{1,2})\s*E(\d{1,3})\b", re.IGNORECASE)
_NOISE_TOKENS_RE = re.compile(
    r"\b(?:2160p|4k|1080p|720p|480p|360p|web[-.\s]?dl|webrip|bluray|blu[-.\s]?ray|brrip|bdrip|dvdrip|"
    r"hdrip|hdtv|hdr10\+?|hdr|dv|dolby|vision|hevc|x265|h\.?265|x264|h\.?264|av1|ddp(?:\d(?:\.\d)?)?|"
    r"aac|ac3|dts|truehd|atmos|5\.1|7\.1|2\.0|remux|proper|repack|internal|extended|unrated|directors\.?cut|"
    r"10bit|8bit|bone|yts|yify|rarbg|eztv|tgx|galaxy|sparks|fgt|ntb|flush|amzn|nf|dsnp|atvp|hmax)\b",
    re.IGNORECASE,
)


def _canonical_media_key(
    title: Optional[str],
    imdb_id: Optional[str] = None,
    season: Optional[int] = None,
    episode: Optional[int] = None,
) -> tuple[str, str]:
    """Return (imdb_key, clean_title_key) to detect duplicate movies/episodes across different torrents."""
    raw = str(title or "").strip()
    ep_match = _EPISODE_TAG_RE.search(raw)
    eff_season = season
    eff_episode = episode
    if (eff_season is None or eff_episode is None) and ep_match:
        try:
            eff_season = eff_season if eff_season is not None else int(ep_match.group(1))
            eff_episode = eff_episode if eff_episode is not None else int(ep_match.group(2))
        except (TypeError, ValueError):
            pass

    ep_suffix = (
        f"|s{int(eff_season):02d}e{int(eff_episode):02d}"
        if eff_season is not None and eff_episode is not None
        else ""
    )

    clean_imdb = str(imdb_id or "").strip().split(":")[0].lower()
    imdb_key = f"{clean_imdb}{ep_suffix}" if clean_imdb else ""

    cleaned = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", raw)
    cleaned = re.sub(r"\.(?:mp4|mkv|webm|mov|m4v|avi|ts)$", "", cleaned, flags=re.IGNORECASE)
    cleaned = _EPISODE_TAG_RE.sub(" ", cleaned)
    cleaned = _NOISE_TOKENS_RE.sub(" ", cleaned)
    cleaned = re.sub(r"\b(?:19|20)\d{2}\b", " ", cleaned)
    cleaned = re.sub(r"[^a-z0-9]+", " ", cleaned.lower()).strip()
    # Trim leading 'media' prefix left by fallback names
    cleaned = re.sub(r"^media\s+", "", cleaned).strip()
    title_key = f"{cleaned}{ep_suffix}" if cleaned else ""
    return imdb_key, title_key


@router.post("/api/discover/download")
async def download_discover_stream(
    payload: DiscoverDownloadRequest,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Download a selected release through VPN into local storage."""
    await _require_vpn_connected(request)
    clean_hash = validate_infohash(payload.infohash)
    if payload.file_idx < 0:
        raise HTTPException(status_code=400, detail="file_idx must be non-negative.")

    try:
        from backend.database import VideoModel
        from backend.routes.media import _ensure_ssd_reserve_available
    except ImportError:
        from database import VideoModel
        from routes.media import _ensure_ssd_reserve_available

    app_settings = _get_settings(request)
    _ensure_ssd_reserve_available(app_settings)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    transfers = _get_transfers(request)

    file_idx = int(payload.file_idx or 0)
    owner_name = _user.get("username") or ""
    if not getattr(app_settings, "DISABLE_AUTH", False) and _user.get("role") != "admin" and owner_name:
        clean_u = re.sub(r"[^a-zA-Z0-9_-]", "", owner_name)[:8] or "usr"
        u_hash = hashlib.sha1(owner_name.encode("utf-8")).hexdigest()[:5]
        video_id = f"discover-{clean_u}{u_hash}-{clean_hash[:10]}-{file_idx}"
    else:
        video_id = f"discover-{clean_hash[:16]}-{file_idx}"
    existing = await repo.get_by_id(video_id)

    if existing and existing.get("status") == "LOCAL_READY" and existing.get("local_path"):
        if Path(existing["local_path"]).is_file():
            return {
                "status": "ready",
                "already_ready": True,
                "already_queued": False,
                "message": "Already downloaded and ready to play.",
                "video": existing,
            }

    if transfers.get(video_id, {}).get("status") in {"DOWNLOADING", "PROCESSING", "PAUSED"}:
        return {
            "status": "downloading",
            "already_ready": False,
            "already_queued": True,
            "message": "Added to downloads — download already in progress.",
            "video": existing,
            "transfer": transfers[video_id],
        }

    title = (payload.title or f"Media · {clean_hash[:10]}").strip()
    req_imdb_key, req_title_key = _canonical_media_key(
        payload.filename or title,
        imdb_id=payload.imdb_id,
        season=payload.season_number,
        episode=payload.episode_number,
    )
    if not req_title_key:
        _, req_title_key = _canonical_media_key(
            title,
            imdb_id=payload.imdb_id,
            season=payload.season_number,
            episode=payload.episode_number,
        )

    if not payload.force and (req_imdb_key or req_title_key):
        for tid, tr in transfers.items():
            if tr.get("status") not in {"DOWNLOADING", "PROCESSING", "PAUSED"}:
                continue
            tr_owner = (tr.get("owner_username") or "").strip()
            if not getattr(app_settings, "DISABLE_AUTH", False) and _user.get("role") != "admin":
                if tr_owner and owner_name and tr_owner != owner_name:
                    continue
            tr_imdb_key, tr_title_key = _canonical_media_key(tr.get("title") or tr.get("filename"))
            if (req_imdb_key and tr_imdb_key == req_imdb_key) or (req_title_key and tr_title_key == req_title_key):
                return {
                    "status": "downloading",
                    "already_ready": False,
                    "already_queued": True,
                    "duplicate": True,
                    "message": "Already downloading — duplicate download skipped.",
                    "transfer": tr,
                }

        all_existing, _ = await repo.list_videos(skip=0, limit=5000)
        for item in all_existing:
            item_status = str(item.get("status") or "").upper()
            if item_status not in {"LOCAL_READY", "READY", "REMOTE_ONLY", "DOWNLOADING", "PROCESSING"}:
                continue
            item_owner = (item.get("owner_username") or "").strip()
            if not getattr(app_settings, "DISABLE_AUTH", False) and _user.get("role") != "admin":
                if item_owner != owner_name:
                    continue
            it_imdb_key, it_title_key = _canonical_media_key(
                item.get("title"),
                imdb_id=item.get("imdb_id"),
                season=item.get("season_number"),
                episode=item.get("episode_number"),
            )
            if (req_imdb_key and it_imdb_key == req_imdb_key) or (req_title_key and it_title_key == req_title_key):
                is_ready = item_status in {"LOCAL_READY", "READY", "REMOTE_ONLY"}
                return {
                    "status": "ready" if is_ready else "downloading",
                    "already_ready": is_ready,
                    "already_queued": not is_ready,
                    "duplicate": True,
                    "message": "Already in your library — duplicate download prevented.",
                    "video": item,
                }

    engine_base = _effective_stream_engine_url(app_settings)
    torrent_url = effective_torrent_client_url(app_settings)
    use_torrent_client = bool(torrent_url and await is_torrent_client_available(torrent_url))
    engine_name = "torrent_client" if use_torrent_client else "stream_engine"
    source_url = (
        build_magnet_uri(clean_hash, title, [*(payload.sources or []), *DEFAULT_PUBLIC_TRACKERS])
        if use_torrent_client
        else f"{engine_base}/{clean_hash}/{file_idx}"
    )

    ep_match = _EPISODE_TAG_RE.search(f"{title} {payload.filename or ''}")
    resolved_season = payload.season_number if payload.season_number is not None else (int(ep_match.group(1)) if ep_match else None)
    resolved_episode = payload.episode_number if payload.episode_number is not None else (int(ep_match.group(2)) if ep_match else None)
    resolved_type = payload.media_type or ("series" if (resolved_season is not None and resolved_episode is not None) else None)
    resolved_pack_id = (payload.pack_id or "").strip() or (
        f"season:{(payload.imdb_id or payload.series_name or '').strip().lower()}:s{resolved_season}"
        if (resolved_season is not None and (payload.series_name or payload.imdb_id))
        else None
    )
    resolved_pack_title = (payload.pack_title or "").strip() or (
        f"{(payload.series_name or '').strip()} · Season {resolved_season}"
        if (resolved_pack_id and payload.series_name and resolved_season is not None)
        else None
    )
    resolved_network = (
        normalize_streaming_provider(payload.network)
        or detect_provider_from_filename(f"{title} {payload.filename or ''}")
        or (existing.get("network") if existing else None)
    )

    if existing:
        created = await repo.update_video(
            video_id,
            {
                "title": title,
                "source": "DISCOVER_VPN",
                "url": source_url,
                "status": "DOWNLOADING",
                "local_path": None,
                "poster_url": payload.poster_url or existing.get("poster_url"),
                "imdb_id": payload.imdb_id or existing.get("imdb_id"),
                "network": resolved_network,
                "media_type": resolved_type or existing.get("media_type"),
                "series_name": payload.series_name or existing.get("series_name"),
                "season_number": resolved_season if resolved_season is not None else existing.get("season_number"),
                "episode_number": resolved_episode if resolved_episode is not None else existing.get("episode_number"),
                "folder_path": "Downloads",
            },
        )
    else:
        doc = VideoModel(
            video_id=video_id,
            title=title,
            source="DISCOVER_VPN",
            url=source_url,
            file_size_bytes=0,
            status="DOWNLOADING",
            poster_url=payload.poster_url,
            imdb_id=payload.imdb_id,
            network=resolved_network,
            media_type=resolved_type,
            series_name=payload.series_name,
            season_number=resolved_season,
            episode_number=resolved_episode,
            folder_path="Downloads",
            owner_username=owner_name,
        ).model_dump()
        created = await repo.create_video(doc)

    transfers[video_id] = {
        "video_id": video_id,
        "owner_username": owner_name,
        "title": title,
        "source": "DISCOVER_VPN",
        "engine": engine_name,
        "download_mode": "direct_download",
        "infohash": clean_hash,
        "file_idx": file_idx,
        "filename": payload.filename,
        "poster_url": payload.poster_url,
        "series_name": payload.series_name,
        "season_number": resolved_season,
        "episode_number": resolved_episode,
        "pack_id": resolved_pack_id,
        "pack_title": resolved_pack_title,
        "sources": list(payload.sources or [])[:30],
        "status": "DOWNLOADING",
        "stage": "Queued for download...",
        "downloaded_bytes": 0,
        "total_bytes": 0,
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "percentage": 0.0,
        "peers": 0,
        "error": None,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    if use_torrent_client:
        save_root = (
            getattr(app_settings, "TORRENT_DOWNLOAD_DIR", "")
            or getattr(app_settings, "QBITTORRENT_DOWNLOAD_DIR", "")
            or "/downloads"
        ).rstrip("/")
        torrent_save_path = f"{save_root}/{video_id}"
        await apply_torrent_speed_preferences(torrent_url)
        existing_torrents = [
            it
            for it in await get_torrents(torrent_url, hashes=clean_hash)
            if str(it.get("hash") or "").strip().lower() == clean_hash.lower()
        ]
        if existing_torrents:
            existing_save_path = str(existing_torrents[0].get("save_path") or torrent_save_path).strip()
            transfers[video_id]["save_path"] = existing_save_path
            wanted_indices = sorted(
                {int(tr.get("file_idx") or 0) for tr in _active_torrent_siblings(transfers, clean_hash)}
            ) or [file_idx]
            await prioritize_torrent_files(torrent_url, clean_hash, wanted_indices)
            if normalize_torrent_transfer(existing_torrents[0])["is_paused"]:
                await resume_torrent(torrent_url, clean_hash)
            added = True
        else:
            (app_settings.videos_dir / video_id).mkdir(parents=True, exist_ok=True)
            transfers[video_id]["save_path"] = torrent_save_path
            added = await add_magnet(
                torrent_url,
                source_url,
                save_path=torrent_save_path,
                tag=video_id,
                category="driveconnector",
            )
            if not added:
                await asyncio.sleep(1.0)
                retry_existing = [
                    it
                    for it in await get_torrents(torrent_url, hashes=clean_hash)
                    if str(it.get("hash") or "").strip().lower() == clean_hash.lower()
                ]
                if retry_existing:
                    transfers[video_id]["save_path"] = str(
                        retry_existing[0].get("save_path") or torrent_save_path
                    ).strip()
                    added = True
                else:
                    added = await add_magnet(
                        torrent_url,
                        source_url,
                        save_path=torrent_save_path,
                        tag=video_id,
                        category="driveconnector",
                    )
        if added:
            _spawn_torrent_watcher(
                request,
                repo,
                app_settings,
                transfers,
                torrent_url,
                video_id,
                clean_hash,
                file_idx,
                poster_url=payload.poster_url,
            )
            return {
                "status": "queued",
                "engine": "torrent_client",
                "already_ready": False,
                "already_queued": False,
                "message": "Added to downloads — will be ready once finished.",
                "video": created,
                "transfer": transfers[video_id],
            }
        # Fallback to stream engine if torrent daemon rejected add_magnet
        transfers[video_id]["engine"] = "stream_engine"
        source_url = f"{engine_base}/{clean_hash}/{file_idx}"

    tasks = _get_download_tasks(request)

    async def _run_stream_download() -> None:
        part_path = app_settings.videos_dir / f"{video_id}.{uuid.uuid4().hex}.part"
        dest_path: Optional[Path] = None
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(15.0, read=180.0),
                follow_redirects=True,
            ) as client:
                if video_id in transfers:
                    transfers[video_id]["stage"] = "Connecting to sources..."
                await _bootstrap_stream_engine(
                    client,
                    engine_base,
                    clean_hash,
                    extra_sources=payload.sources,
                )
                if video_id in transfers:
                    transfers[video_id]["stage"] = "Connecting to sources..."
                    transfers[video_id]["updated_at"] = datetime.now(timezone.utc).isoformat()
                async with client.stream("GET", source_url) as resp:
                    if resp.status_code not in (200, 206):
                        raise RuntimeError(f"Download source unavailable (HTTP {resp.status_code})")

                    ext = _infer_stream_ext(
                        payload.filename,
                        resp.headers.get("content-type", ""),
                        resp.headers.get("content-disposition", ""),
                    )
                    dest_path = _build_discover_dest_path(
                        app_settings.videos_dir,
                        video_id,
                        title,
                        ext,
                        filename_hint=payload.filename,
                    )
                    try:
                        total_bytes = max(0, int(resp.headers.get("content-length") or 0))
                    except (TypeError, ValueError):
                        total_bytes = 0
                    if total_bytes > 0 and video_id in transfers:
                        transfers[video_id]["total_bytes"] = total_bytes

                    downloaded = 0
                    last_time = time.monotonic()
                    last_bytes = 0

                    def _open_part():
                        part_path.parent.mkdir(parents=True, exist_ok=True)
                        return open(part_path, "wb")

                    fh = await asyncio.to_thread(_open_part)
                    try:
                        async for chunk in resp.aiter_bytes(chunk_size=4 * 1024 * 1024):
                            await asyncio.to_thread(fh.write, chunk)
                            downloaded += len(chunk)
                            now = time.monotonic()
                            dt = now - last_time
                            cur_tr = transfers.get(video_id)
                            eff_total = total_bytes or (int(cur_tr.get("total_bytes") or 0) if cur_tr else 0)
                            if (dt >= 0.35 or (eff_total > 0 and downloaded >= eff_total)) and cur_tr is not None:
                                speed_bps = (downloaded - last_bytes) / dt if dt > 0 else 0.0
                                speed_mbs = round(speed_bps / (1024 * 1024), 2)
                                eta_sec = (
                                    int((eff_total - downloaded) / speed_bps)
                                    if speed_bps > 0 and eff_total > downloaded
                                    else 0
                                )
                                pct = round((downloaded / eff_total) * 100, 1) if eff_total > 0 else 0.0
                                peers = int(cur_tr.get("peers") or 0)
                                peer_suffix = f" ({peers} peers)" if peers > 0 else ""
                                stage_msg = (
                                    f"Will be ready in {_format_eta_words(eta_sec)}{peer_suffix}"
                                    if eta_sec > 0
                                    else f"Downloading via VPN{peer_suffix}"
                                )
                                cur_tr.update({
                                    "downloaded_bytes": downloaded,
                                    "total_bytes": eff_total,
                                    "speed_bytes_sec": int(speed_bps),
                                    "speed_mbs": speed_mbs,
                                    "eta_seconds": eta_sec,
                                    "percentage": min(100.0, pct),
                                    "stage": stage_msg,
                                    "updated_at": datetime.now(timezone.utc).isoformat(),
                                })
                                last_time = now
                                last_bytes = downloaded
                    finally:
                        await asyncio.to_thread(fh.close)

                    if downloaded == 0:
                        raise RuntimeError("Download engine returned 0 bytes (no sources or invalid file index).")

            if dest_path is None:
                dest_path = _build_discover_dest_path(
                    app_settings.videos_dir,
                    video_id,
                    title,
                    ".mp4",
                    filename_hint=payload.filename,
                )
            await asyncio.to_thread(os.replace, str(part_path), str(dest_path))
            # Auto-clean temporary stream cache once copied cleanly to permanent storage
            try:
                async with httpx.AsyncClient(timeout=2.0, follow_redirects=True) as cleanup_client:
                    await cleanup_client.get(f"{engine_base}/{clean_hash}/remove")
            except Exception:
                pass
            await _finalize_downloaded_video(
                repo, app_settings, transfers, video_id, dest_path, poster_url=payload.poster_url
            )
        except asyncio.CancelledError:
            if part_path.exists():
                try:
                    part_path.unlink()
                except Exception:
                    pass
            return
        except Exception as exc:
            if part_path.exists():
                try:
                    part_path.unlink()
                except Exception:
                    pass
            err_msg = str(exc)
            if torrent_url and "Cannot reach download stream engine" in err_msg:
                err_msg = f"Download engine is starting or unreachable at {torrent_url} — wait a few seconds and retry."
            await repo.update_video(video_id, {"status": "FAILED"})
            if video_id in transfers and transfers[video_id].get("status") != "CANCELLED":
                transfers[video_id].update({
                    "status": "FAILED",
                    "stage": "Download failed",
                    "speed_bytes_sec": 0,
                    "speed_mbs": 0.0,
                    "eta_seconds": 0,
                    "error": err_msg,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                })
        finally:
            cur_task = asyncio.current_task()
            if cur_task is not None and tasks.get(video_id) is cur_task:
                tasks.pop(video_id, None)

    tasks[video_id] = asyncio.create_task(_run_stream_download())
    return {
        "status": "queued",
        "engine": "stream_engine",
        "already_ready": False,
        "already_queued": False,
        "message": "Added to downloads — will be ready once finished.",
        "video": created,
        "transfer": transfers[video_id],
    }


@router.post("/api/discover/download-season")
async def download_discover_season(
    payload: SeasonPackDownloadRequest,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Queue best-quality downloads for all episodes in a TV season."""
    await _require_vpn_connected(request)
    clean_imdb = (payload.imdb_id or "").strip().split(":")[0]
    if not clean_imdb:
        raise HTTPException(status_code=400, detail="Valid series ID is required.")
    season_num = max(1, int(payload.season or 1))
    cap = max(1, min(50, int(payload.max_episodes or 24)))

    meta = await get_discover_meta("series", clean_imdb, request, _user=_user)
    season_eps = [
        ep
        for ep in (meta.get("episodes") or [])
        if int(ep.get("season") or 0) == season_num
    ][:cap]
    if not season_eps:
        raise HTTPException(
            status_code=404,
            detail=f"No episodes found for Season {season_num}.",
        )

    queued_count = 0
    skipped_count = 0
    failed_count = 0
    results: List[Dict[str, Any]] = []
    pack_id = f"season:{clean_imdb}:s{season_num}"
    pack_title = f"{payload.series_name.strip()} · Season {season_num}"

    for ep in season_eps:
        ep_id = str(ep.get("id") or "")
        ep_num = int(ep.get("episode") or 1)
        ep_tag = f"S{season_num:02d}E{ep_num:02d}"
        ep_title = f"{payload.series_name.strip()} {ep_tag}".strip()
        try:
            st_data = await list_discover_streams(request, type="series", id=ep_id, addon_url=None, _user=_user)
            streams = [s for s in (st_data.get("streams") or []) if int(s.get("seeds") or 0) > 0]
            if not streams:
                failed_count += 1
                results.append({"episode_id": ep_id, "episode": ep_tag, "status": "no_sources"})
                continue
            streams.sort(
                key=lambda s: (
                    1 if "1080" in str(s.get("quality") or "").lower() else 0,
                    int(s.get("seeds") or 0),
                ),
                reverse=True,
            )
            best = streams[0]
            dl_req = DiscoverDownloadRequest(
                infohash=str(best["infohash"]),
                file_idx=int(best.get("file_idx") or 0),
                title=f"{ep_title} ({best.get('quality') or 'HD'})",
                filename=(best.get("behavior_hints") or {}).get("filename") or best.get("release_title") or "",
                poster_url=payload.poster_url or meta.get("poster"),
                imdb_id=clean_imdb,
                network=meta.get("network"),
                media_type="series",
                series_name=payload.series_name.strip(),
                season_number=season_num,
                episode_number=ep_num,
                pack_id=pack_id,
                pack_title=pack_title,
                sources=list(best.get("sources") or []),
            )
            dl_res = await download_discover_stream(dl_req, request, _user=_user)
            if dl_res.get("already_ready") or dl_res.get("already_queued"):
                skipped_count += 1
            else:
                queued_count += 1
            results.append({"episode_id": ep_id, "episode": ep_tag, "status": dl_res.get("status", "queued")})
        except Exception as exc:
            failed_count += 1
            results.append({"episode_id": ep_id, "episode": ep_tag, "status": "failed", "error": str(exc)})

    return {
        "series_name": payload.series_name.strip(),
        "season": season_num,
        "total_episodes": len(season_eps),
        "queued_count": queued_count,
        "skipped_count": skipped_count,
        "failed_count": failed_count,
        "items": results,
    }


@router.post("/api/hls/start")
async def start_hls_stream(
    payload: HLSStartRequest,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Start a RAM-backed 5-second fMP4 HLS playback session and enqueue WebP sprites."""
    app_settings = _get_settings(request)
    if payload.infohash:
        await _require_vpn_connected(request)
    source_url, media_key, known_duration = await _resolve_media_source(
        request, payload.infohash, payload.file_idx, payload.video_id, current_user=_user
    )
    known_video_codec: Optional[str] = None
    if payload.video_id and not payload.infohash:
        repo = getattr(request.app.state, "repository", None) or get_repository()
        if repo is not None:
            vdoc = await repo.get_by_id(validate_video_id(payload.video_id))
            if vdoc:
                known_video_codec = vdoc.get("video_codec") or vdoc.get("codec")
    mgr = _get_hls_manager(request)
    sprite_queue = _get_sprite_queue(request)

    transfers = _get_transfers(request)
    transfer_key = f"discover:{media_key}" if payload.infohash else None
    if transfer_key and payload.infohash:
        clean_hash = validate_infohash(payload.infohash)
        try:
            async with httpx.AsyncClient(timeout=4.0, follow_redirects=True) as boot_client:
                await _bootstrap_stream_engine(
                    boot_client,
                    _effective_stream_engine_url(app_settings),
                    clean_hash,
                    extra_sources=payload.sources,
                )
        except Exception:
            pass
        transfers[transfer_key] = {
            "video_id": transfer_key,
            "title": (payload.title or f"Stream · {media_key}").strip(),
            "source": "DISCOVER_VPN",
            "infohash": clean_hash,
            "file_idx": int(payload.file_idx or 0),
            "status": "DOWNLOADING",
            "stage": "Connecting to VPN torrent peers...",
            "downloaded_bytes": 0,
            "total_bytes": 0,
            "speed_bytes_sec": 0,
            "speed_mbs": 0.0,
            "eta_seconds": 0,
            "percentage": 0.0,
            "peers": 0,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }

    try:
        session = await mgr.start_session(
            source_url=source_url,
            media_key=media_key,
            start_sec=max(0.0, payload.start_sec),
            known_duration=known_duration,
            video_codec=known_video_codec,
            owner_username=_user.get("username"),
        )
    except Exception as exc:
        if transfer_key and transfer_key in transfers:
            transfers[transfer_key].update({
                "status": "FAILED",
                "stage": "Stream startup failed",
                "speed_bytes_sec": 0,
                "speed_mbs": 0.0,
                "eta_seconds": 0,
                "error": str(exc),
                "updated_at": datetime.now(timezone.utc).isoformat(),
            })
        raise

    if transfer_key and transfer_key in transfers:
        transfers[transfer_key]["session_id"] = session.session_id
        transfers[transfer_key]["stage"] = "Streaming & buffering via VPN"
        try:
            await refresh_torrent_transfers(request)
        except Exception:
            pass

    sprite_queue.enqueue(media_key, source_url)

    return {
        "session_id": session.session_id,
        "media_key": session.media_key,
        "playlist_url": f"/api/hls/{session.session_id}/playlist.m3u8",
        "seek_url": f"/api/hls/{session.session_id}/seek",
        "stop_url": f"/api/hls/{session.session_id}/stop",
        "stream_offset_sec": session.stream_offset_sec,
        "duration_seconds": session.duration_seconds,
        "sprite_status_url": f"/api/sprites/{session.media_key}/status",
    }


@router.post("/api/hls/{session_id}/seek")
async def seek_hls_stream(
    session_id: str,
    request: Request,
    start: Optional[float] = Query(None, ge=0.0),
    payload: Optional[HLSSeekRequest] = Body(None),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Kill active FFmpeg, wipe RAM folder, and restart HLS output from -ss <start>."""
    target_sec = start if start is not None else (payload.start if payload is not None else 0.0)
    app_settings = _get_settings(request)
    mgr = _get_hls_manager(request)
    existing_sess = mgr.sessions.get(validate_session_id(session_id))
    await _assert_hls_session_owner(existing_sess, _user, app_settings)
    session = await mgr.seek_session(session_id, max(0.0, float(target_sec)))
    ttl = max(int(getattr(app_settings, "SIGNED_MEDIA_URL_TTL_SECONDS", 900) or 900), 3600)
    sig_params = create_signed_media_params(
        session.session_id,
        str(_user.get("username") or getattr(app_settings, "ADMIN_USERNAME", "admin")),
        scope="hls",
        ttl_seconds=ttl,
    )
    qs = urlencode(sig_params)
    return {
        "session_id": session.session_id,
        "playlist_url": f"/api/hls/{session.session_id}/playlist.m3u8?{qs}",
        "stream_offset_sec": session.stream_offset_sec,
        "duration_seconds": session.duration_seconds,
    }


@router.api_route("/api/hls/{session_id}/stop", methods=["POST"])
@router.delete("/api/hls/{session_id}")
async def stop_hls_stream(
    session_id: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Stop an active HLS FFmpeg process and delete its RAM segment folder."""
    clean_sid = validate_session_id(session_id)
    mgr = _get_hls_manager(request)
    await _assert_hls_session_owner(mgr.sessions.get(clean_sid), _user, _get_settings(request))
    stopped = await mgr.stop_session(clean_sid)
    transfers = _get_transfers(request)
    for entry in transfers.values():
        if entry.get("source") in {"DISCOVER_VPN", "STREMIO_VPN"} and entry.get("session_id") == clean_sid:
            pct = float(entry.get("percentage") or 0.0)
            entry.update({
                "status": "LOCAL_READY" if pct >= 99.9 else "STOPPED",
                "stage": "Buffered in cache" if pct >= 99.9 else "Playback stopped",
                "speed_bytes_sec": 0,
                "speed_mbs": 0.0,
                "eta_seconds": 0,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            })
    return {"stopped": stopped, "session_id": clean_sid}


_HLS_SEG_LINE_RE = re.compile(r"^(seg_\d{4,6}\.m4s)$")


@router.get("/api/hls/{session_id}/playlist.m3u8")
async def get_hls_playlist(
    session_id: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Serve live HLS playlist.m3u8 from tmpfs RAM storage."""
    mgr = _get_hls_manager(request)
    session = mgr.touch_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="HLS session not found.")
    await _assert_hls_session_owner(session, _user, _get_settings(request))

    playlist_path = session.session_dir / "playlist.m3u8"
    if not playlist_path.is_file():
        raise HTTPException(status_code=404, detail="HLS playlist is initializing.")

    content = await asyncio.to_thread(playlist_path.read_text, encoding="utf-8")
    sig = request.query_params.get("sig")
    exp = request.query_params.get("exp")
    u = request.query_params.get("u")
    if sig and exp and u:
        signed_qs = urlencode({"u": u, "exp": exp, "sig": sig})
        rewritten: List[str] = []
        for raw_line in content.splitlines():
            stripped = raw_line.strip()
            if 'URI="init.mp4"' in raw_line:
                rewritten.append(raw_line.replace('URI="init.mp4"', f'URI="init.mp4?{signed_qs}"'))
            elif _HLS_SEG_LINE_RE.match(stripped):
                rewritten.append(f"{stripped}?{signed_qs}")
            else:
                rewritten.append(raw_line)
        trailing = "\n" if content.endswith("\n") else ""
        content = "\n".join(rewritten) + trailing

    return PlainResponse(
        content=content,
        media_type="application/vnd.apple.mpegurl",
        headers={"Cache-Control": "no-cache, no-store"},
    )


@router.get("/api/hls/{session_id}/{filename}")
async def get_hls_segment(
    session_id: str,
    filename: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Serve init.mp4 or 5-second seg_XXXX.m4s HLS segments directly from RAM."""
    clean_file = validate_hls_filename(filename)
    mgr = _get_hls_manager(request)
    session = mgr.touch_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="HLS session not found.")
    await _assert_hls_session_owner(session, _user, _get_settings(request))

    target = (session.session_dir / clean_file).resolve()
    try:
        target.relative_to(session.session_dir.resolve())
    except ValueError as exc:
        raise HTTPException(status_code=403, detail="Invalid HLS asset path") from exc

    if not target.is_file():
        raise HTTPException(status_code=404, detail="HLS segment not found.")

    media_type = "video/mp4" if clean_file == "init.mp4" else "video/iso.segment"
    return FileResponse(
        target,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=60"},
    )


@router.post("/api/sprites/enqueue")
async def enqueue_animated_sprites(
    payload: SpriteEnqueueRequest,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Queue background 1fps WebP sprite generation (deduplicated, max 2 concurrent)."""
    source_url, media_key, _ = await _resolve_media_source(
        request, payload.infohash, payload.file_idx, payload.video_id, current_user=_user
    )
    queue = _get_sprite_queue(request)
    return queue.enqueue(media_key, source_url)


@router.get("/api/sprites/{media_key}/status")
async def get_animated_sprite_status(
    media_key: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Dict[str, Any]:
    """Return animated WebP sprite sheet availability and tile dimensions."""
    clean_key = validate_media_key(media_key)
    await _assert_sprite_owner(request, clean_key, _user)
    queue = _get_sprite_queue(request)
    return queue.get_status(clean_key)


@router.get("/api/sprites/{media_key}/{filename}")
async def get_animated_sprite_sheet(
    media_key: str,
    filename: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Serve permanent animated WebP sprite sheets with long-lived immutable cache headers."""
    clean_key = validate_media_key(media_key)
    await _assert_sprite_owner(request, clean_key, _user)
    queue = _get_sprite_queue(request)
    sheet_path = queue.resolve_sheet_path(clean_key, filename)
    if not sheet_path.is_file():
        raise HTTPException(status_code=404, detail="Sprite sheet not found.")
    return FileResponse(
        sheet_path,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


_ISO2_TO_COUNTRY: Dict[str, str] = {
    "AD": "Andorra", "AE": "United Arab Emirates", "AF": "Afghanistan", "AG": "Antigua and Barbuda",
    "AL": "Albania", "AM": "Armenia", "AO": "Angola", "AR": "Argentina", "AT": "Austria",
    "AU": "Australia", "AZ": "Azerbaijan", "BA": "Bosnia and Herzegovina", "BB": "Barbados",
    "BD": "Bangladesh", "BE": "Belgium", "BF": "Burkina Faso", "BG": "Bulgaria", "BH": "Bahrain",
    "BI": "Burundi", "BJ": "Benin", "BN": "Brunei", "BO": "Bolivia", "BR": "Brazil",
    "BS": "Bahamas", "BT": "Bhutan", "BW": "Botswana", "BY": "Belarus", "BZ": "Belize",
    "CA": "Canada", "CD": "DR Congo", "CF": "Central African Republic", "CG": "Republic of the Congo",
    "CH": "Switzerland", "CI": "Ivory Coast", "CL": "Chile", "CM": "Cameroon", "CN": "China",
    "CO": "Colombia", "CR": "Costa Rica", "CU": "Cuba", "CV": "Cape Verde", "CY": "Cyprus",
    "CZ": "Czechia", "DE": "Germany", "DJ": "Djibouti", "DK": "Denmark", "DM": "Dominica",
    "DO": "Dominican Republic", "DZ": "Algeria", "EC": "Ecuador", "EE": "Estonia", "EG": "Egypt",
    "ER": "Eritrea", "ES": "Spain", "ET": "Ethiopia", "FI": "Finland", "FJ": "Fiji",
    "FR": "France", "GA": "Gabon", "GB": "United Kingdom", "GD": "Grenada", "GE": "Georgia",
    "GH": "Ghana", "GM": "Gambia", "GN": "Guinea", "GQ": "Equatorial Guinea", "GR": "Greece",
    "GT": "Guatemala", "GW": "Guinea-Bissau", "GY": "Guyana", "HK": "Hong Kong", "HN": "Honduras",
    "HR": "Croatia", "HT": "Haiti", "HU": "Hungary", "ID": "Indonesia", "IE": "Ireland",
    "IL": "Israel", "IN": "India", "IQ": "Iraq", "IR": "Iran", "IS": "Iceland",
    "IT": "Italy", "JM": "Jamaica", "JO": "Jordan", "JP": "Japan", "KE": "Kenya",
    "KG": "Kyrgyzstan", "KH": "Cambodia", "KI": "Kiribati", "KM": "Comoros", "KN": "Saint Kitts and Nevis",
    "KP": "North Korea", "KR": "South Korea", "KW": "Kuwait", "KZ": "Kazakhstan", "LA": "Laos",
    "LB": "Lebanon", "LC": "Saint Lucia", "LI": "Liechtenstein", "LK": "Sri Lanka", "LR": "Liberia",
    "LS": "Lesotho", "LT": "Lithuania", "LU": "Luxembourg", "LV": "Latvia", "LY": "Libya",
    "MA": "Morocco", "MC": "Monaco", "MD": "Moldova", "ME": "Montenegro", "MG": "Madagascar",
    "MH": "Marshall Islands", "MK": "North Macedonia", "ML": "Mali", "MM": "Myanmar", "MN": "Mongolia",
    "MO": "Macau", "MR": "Mauritania", "MT": "Malta", "MU": "Mauritius", "MV": "Maldives",
    "MW": "Malawi", "MX": "Mexico", "MY": "Malaysia", "MZ": "Mozambique", "NA": "Namibia",
    "NE": "Niger", "NG": "Nigeria", "NI": "Nicaragua", "NL": "Netherlands", "NO": "Norway",
    "NP": "Nepal", "NR": "Nauru", "NZ": "New Zealand", "OM": "Oman", "PA": "Panama",
    "PE": "Peru", "PG": "Papua New Guinea", "PH": "Philippines", "PK": "Pakistan", "PL": "Poland",
    "PR": "Puerto Rico", "PS": "Palestine", "PT": "Portugal", "PW": "Palau", "PY": "Paraguay",
    "QA": "Qatar", "RO": "Romania", "RS": "Serbia", "RU": "Russia", "RW": "Rwanda",
    "SA": "Saudi Arabia", "SB": "Solomon Islands", "SC": "Seychelles", "SD": "Sudan", "SE": "Sweden",
    "SG": "Singapore", "SI": "Slovenia", "SK": "Slovakia", "SL": "Sierra Leone", "SM": "San Marino",
    "SN": "Senegal", "SO": "Somalia", "SR": "Suriname", "SS": "South Sudan", "ST": "Sao Tome and Principe",
    "SV": "El Salvador", "SY": "Syria", "SZ": "Eswatini", "TD": "Chad", "TG": "Togo",
    "TH": "Thailand", "TJ": "Tajikistan", "TL": "Timor-Leste", "TM": "Turkmenistan", "TN": "Tunisia",
    "TO": "Tonga", "TR": "Turkey", "TT": "Trinidad and Tobago", "TV": "Tuvalu", "TW": "Taiwan",
    "TZ": "Tanzania", "UA": "Ukraine", "UG": "Uganda", "US": "United States", "UY": "Uruguay",
    "UZ": "Uzbekistan", "VA": "Vatican City", "VC": "Saint Vincent and the Grenadines", "VE": "Venezuela",
    "VN": "Vietnam", "VU": "Vanuatu", "WS": "Samoa", "YE": "Yemen", "ZA": "South Africa",
    "ZM": "Zambia", "ZW": "Zimbabwe",
}

_COUNTRY_NAME_TO_ISO2: Dict[str, str] = {
    **{name.lower(): code for code, name in _ISO2_TO_COUNTRY.items()},
    "the netherlands": "NL",
    "holland": "NL",
    "usa": "US",
    "u.s.": "US",
    "u.s.a.": "US",
    "united states of america": "US",
    "uk": "GB",
    "u.k.": "GB",
    "great britain": "GB",
    "england": "GB",
    "scotland": "GB",
    "wales": "GB",
    "czech republic": "CZ",
    "korea, republic of": "KR",
    "republic of korea": "KR",
    "türkiye": "TR",
    "turkiye": "TR",
    "uae": "AE",
    "russian federation": "RU",
    "viet nam": "VN",
    "moldova, republic of": "MD",
    "taiwan, province of china": "TW",
    "hong kong sar": "HK",
    "iran, islamic republic of": "IR",
    "syrian arab republic": "SY",
    "venezuela, bolivarian republic of": "VE",
    "bolivia, plurinational state of": "BO",
    "tanzania, united republic of": "TZ",
    "democratic republic of the congo": "CD",
    "cote d'ivoire": "CI",
    "côte d'ivoire": "CI",
}

_KNOWN_VPN_PROVIDERS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"nordvpn|nordhold|nordsec", re.IGNORECASE), "NordVPN"),
    (re.compile(r"proton\s*vpn|proton\s*ag|\bproton\b", re.IGNORECASE), "ProtonVPN"),
    (re.compile(r"mullvad", re.IGNORECASE), "Mullvad"),
    (re.compile(r"surfshark", re.IGNORECASE), "Surfshark"),
    (re.compile(r"windscribe", re.IGNORECASE), "Windscribe"),
    (re.compile(r"cyberghost", re.IGNORECASE), "CyberGhost"),
    (re.compile(r"private\s*internet\s*access|(?:^|[-_.])pia(?:[-_.\d]|$)", re.IGNORECASE), "Private Internet Access"),
    (re.compile(r"expressvpn", re.IGNORECASE), "ExpressVPN"),
    (re.compile(r"\bivpn\b", re.IGNORECASE), "IVPN"),
    (re.compile(r"airvpn", re.IGNORECASE), "AirVPN"),
    (re.compile(r"azirevpn", re.IGNORECASE), "AzireVPN"),
    (re.compile(r"mozilla", re.IGNORECASE), "Mozilla VPN"),
    (re.compile(r"vyprvpn", re.IGNORECASE), "VyprVPN"),
    (re.compile(r"torguard", re.IGNORECASE), "TorGuard"),
    (re.compile(r"tailscale", re.IGNORECASE), "Tailscale"),
    (re.compile(r"cloudflare|\bwarp\b", re.IGNORECASE), "Cloudflare WARP"),
)


def iso2_to_flag_emoji(code: Optional[str]) -> Optional[str]:
    clean = (code or "").strip().upper()
    if len(clean) != 2 or not ("AA" <= clean <= "ZZ" and clean.isascii() and clean.isalpha()):
        return None
    base = 0x1F1E6 - ord("A")
    return chr(base + ord(clean[0])) + chr(base + ord(clean[1]))


def resolve_country_info(
    raw_country: Optional[str],
    raw_code: Optional[str] = None,
) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """Resolve full country name, uppercase ISO-2 code, and flag emoji from Gluetun geo data."""
    country_str = (raw_country or "").strip()
    code_str = (raw_code or "").strip().upper()
    if len(code_str) != 2 or not (code_str.isascii() and code_str.isalpha()):
        code_str = ""

    if not code_str and country_str:
        if len(country_str) == 2 and country_str.isascii() and country_str.isalpha():
            code_str = country_str.upper()
            country_str = _ISO2_TO_COUNTRY.get(code_str, country_str.upper())
        else:
            code_str = _COUNTRY_NAME_TO_ISO2.get(country_str.lower(), "")

    if not country_str and code_str:
        country_str = _ISO2_TO_COUNTRY.get(code_str, code_str)

    if not country_str:
        return None, None, None
    return country_str, (code_str or None), iso2_to_flag_emoji(code_str)


def _clean_org_name(organization: Optional[str]) -> Optional[str]:
    raw = (organization or "").strip()
    if not raw:
        return None
    cleaned = re.sub(r"^AS\d+\s+", "", raw, flags=re.IGNORECASE).strip()
    return cleaned or raw


def infer_vpn_name(
    filename: Optional[str] = None,
    endpoint: Optional[str] = None,
    organization: Optional[str] = None,
    fallback: Optional[str] = None,
) -> Optional[str]:
    """Infer user-facing VPN provider name (preferring profile filename/endpoint over datacenter ASN)."""
    for candidate in (filename, endpoint, organization):
        text = (candidate or "").strip()
        if not text:
            continue
        for pat, brand in _KNOWN_VPN_PROVIDERS:
            if pat.search(text):
                return brand

    if fallback and fallback.strip() and fallback.strip().lower() not in ("custom", "wireguard"):
        return fallback.strip()

    cleaned_org = _clean_org_name(organization)
    if cleaned_org:
        return cleaned_org

    return fallback.strip() if fallback and fallback.strip() else None


def _load_wg_meta(wg_dir: Path) -> Dict[str, Any]:
    meta_path = wg_dir / "wg0.meta.json"
    if not meta_path.is_file():
        return {}
    try:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


_ENDPOINT_GEO_CACHE: Dict[str, tuple[float, Dict[str, Any]]] = {}
_ENDPOINT_GEO_CACHE_TTL = 3600.0


def _extract_endpoint_host(endpoint: Optional[str]) -> Optional[str]:
    ep = (endpoint or "").strip()
    if not ep:
        return None
    if ep.startswith("[") and "]:" in ep:
        return ep[1:].split("]:", 1)[0].strip()
    if ep.count(":") == 1:
        return ep.rsplit(":", 1)[0].strip()
    return ep


def _infer_country_code_from_profile(
    filename: Optional[str] = None,
    endpoint: Optional[str] = None,
) -> Optional[str]:
    """Infer ISO-2 country code from WireGuard profile filename or endpoint hostname."""
    if filename:
        stem = Path(filename).stem.strip()
        m = re.match(r"^([a-z]{2})\d+(?:[-_.]|$)", stem, re.IGNORECASE)
        if m:
            code = m.group(1).upper()
            if code in _ISO2_TO_COUNTRY:
                return code
    if endpoint:
        m = re.search(r"(?:^|\.)([a-z]{2})\.(?:wg|nordhold|nordvpn|vpn)\b", endpoint.strip(), re.IGNORECASE)
        if m:
            code = m.group(1).upper()
            if code in _ISO2_TO_COUNTRY:
                return code
    return None


async def _lookup_endpoint_geo(client: httpx.AsyncClient, endpoint: Optional[str]) -> Dict[str, Any]:
    """Look up public WireGuard endpoint geolocation when Gluetun's /v1/publicip/ip returns empty geo."""
    host = _extract_endpoint_host(endpoint)
    if not host:
        return {}
    try:
        ip_obj = ipaddress.ip_address(host)
    except ValueError:
        return {}
    if not ip_obj.is_global:
        return {}

    now = time.monotonic()
    cached = _ENDPOINT_GEO_CACHE.get(host)
    if cached and (now - cached[0]) < _ENDPOINT_GEO_CACHE_TTL:
        return dict(cached[1])

    try:
        resp = await client.get(
            f"http://ip-api.com/json/{host}?fields=status,country,countryCode,city,regionName,org",
            headers={"Accept": "application/json"},
        )
        if getattr(resp, "status_code", 0) != 200:
            return {}
        data = resp.json() or {}
        if str(data.get("status") or "").lower() != "success":
            return {}
        geo = {
            "country": (data.get("country") or "").strip() or None,
            "country_code": (data.get("countryCode") or "").strip().upper() or None,
            "city": (data.get("city") or "").strip() or None,
            "region": (data.get("regionName") or "").strip() or None,
            "organization": (data.get("org") or "").strip() or None,
        }
        if len(_ENDPOINT_GEO_CACHE) >= 64:
            _ENDPOINT_GEO_CACHE.clear()
        _ENDPOINT_GEO_CACHE[host] = (now, geo)
        return dict(geo)
    except Exception:
        return {}


class VPNStatusTracker:
    """Poll Gluetun HTTP control server and track live VPN uptime, location, and egress IP."""

    def __init__(self, cache_ttl_seconds: float = 3.0):
        self.cache_ttl_seconds = cache_ttl_seconds
        self._lock = asyncio.Lock()
        self._connected_since_mono: Optional[float] = None
        self._connected_since_iso: Optional[str] = None
        self._last_ip: Optional[str] = None
        self._last_checked_mono: float = 0.0
        self._last_payload: Optional[Dict[str, Any]] = None

    def _reset_uptime(self) -> None:
        self._connected_since_mono = None
        self._connected_since_iso = None
        self._last_ip = None

    def _build_snapshot(self, base: Dict[str, Any], wg_meta: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        payload = dict(base)
        if wg_meta:
            provider_env = (os.getenv("VPN_SERVICE_PROVIDER") or "").strip()
            env_fallback = provider_env if provider_env and provider_env.lower() != "custom" else None
            resolved_vpn_name = infer_vpn_name(
                filename=wg_meta.get("source_filename") or wg_meta.get("vpn_name"),
                endpoint=wg_meta.get("original_endpoint") or wg_meta.get("resolved_endpoint"),
                organization=payload.get("organization"),
                fallback=wg_meta.get("vpn_name") or env_fallback or ("WireGuard" if payload.get("connected") else None),
            )
            if payload.get("connected") or wg_meta.get("vpn_name"):
                payload["vpn_name"] = resolved_vpn_name
        if payload.get("connected") and self._connected_since_mono is not None:
            payload["connected_seconds"] = int(max(0.0, time.monotonic() - self._connected_since_mono))
            payload["connected_since"] = self._connected_since_iso
        else:
            payload["connected_seconds"] = 0
            payload["connected_since"] = None
        return payload

    async def get_status(
        self,
        control_url: str,
        api_key: str = "",
        force: bool = False,
        wg_meta: Optional[Dict[str, Any]] = None,
        wg_configured: Optional[bool] = None,
    ) -> Dict[str, Any]:
        is_configured = wg_configured if wg_configured is not None else bool(wg_meta)
        now = time.monotonic()
        if (
            not force
            and self._last_payload is not None
            and (now - self._last_checked_mono) < self.cache_ttl_seconds
        ):
            return self._build_snapshot(self._last_payload, wg_meta=wg_meta)

        async with self._lock:
            now = time.monotonic()
            if (
                not force
                and self._last_payload is not None
                and (now - self._last_checked_mono) < self.cache_ttl_seconds
            ):
                return self._build_snapshot(self._last_payload, wg_meta=wg_meta)

            provider_env = (os.getenv("VPN_SERVICE_PROVIDER") or "").strip()
            env_fallback = provider_env if provider_env and provider_env.lower() != "custom" else None

            base_url = (control_url or "").strip().rstrip("/")
            if not base_url:
                self._reset_uptime()
                self._last_payload = {
                    "connected": False,
                    "status": "disconnected",
                    "ip": None,
                    "vpn_name": infer_vpn_name(
                        filename=(wg_meta or {}).get("source_filename"),
                        endpoint=(wg_meta or {}).get("original_endpoint"),
                        fallback=(wg_meta or {}).get("vpn_name") or env_fallback,
                    ),
                    "country": None,
                    "country_code": None,
                    "country_flag": None,
                    "city": None,
                    "region": None,
                    "organization": None,
                    "error": "GLUETUN_CONTROL_URL not configured",
                }
                self._last_checked_mono = time.monotonic()
                return self._build_snapshot(self._last_payload, wg_meta=wg_meta)

            headers: Dict[str, str] = {"Accept": "application/json"}
            if api_key:
                headers["X-API-Key"] = api_key

            status_str = "disconnected"
            connected = False
            ip_data: Dict[str, Any] = {}
            err_msg: Optional[str] = None

            try:
                async with httpx.AsyncClient(timeout=3.0, follow_redirects=True) as client:
                    vpn_resp = await client.get(f"{base_url}/v1/vpn/status", headers=headers)
                    if vpn_resp.status_code == 404:
                        vpn_resp = await client.get(f"{base_url}/v1/openvpn/status", headers=headers)
                    if vpn_resp.status_code == 200:
                        vpn_json = vpn_resp.json()
                        raw_state = str(vpn_json.get("status") or "").strip().lower()
                        status_str = raw_state or "stopped"
                        connected = raw_state == "running"
                    else:
                        err_msg = f"Gluetun HTTP {vpn_resp.status_code}"

                    if connected:
                        try:
                            ip_resp = await client.get(f"{base_url}/v1/publicip/ip", headers=headers)
                            if ip_resp.status_code == 200:
                                ip_data = ip_resp.json() or {}
                        except Exception:
                            ip_data = {}

                        if not (
                            ip_data.get("country")
                            or ip_data.get("country_code")
                            or ip_data.get("countryCode")
                        ) and wg_meta:
                            ep_geo = await _lookup_endpoint_geo(
                                client,
                                wg_meta.get("resolved_endpoint") or wg_meta.get("original_endpoint"),
                            )
                            for geo_key in ("country", "country_code", "city", "region", "organization"):
                                if not ip_data.get(geo_key) and ep_geo.get(geo_key):
                                    ip_data[geo_key] = ep_geo[geo_key]
            except Exception as exc:
                raw_err = str(exc) or "Gluetun control server unreachable"
                lower_err = raw_err.lower()
                if any(
                    tok in lower_err
                    for tok in (
                        "name resolution",
                        "name or service not known",
                        "nodename nor servname",
                        "gaierror",
                        "errno -3",
                        "errno -2",
                    )
                ):
                    err_msg = (
                        "Gluetun container is stopped/restarting — run: docker compose restart gluetun"
                        if is_configured
                        else "Upload a WireGuard .conf file, then run: docker compose restart gluetun"
                    )
                else:
                    err_msg = raw_err

            ip_addr = str(ip_data.get("public_ip") or ip_data.get("ip") or "").strip() or None

            if connected:
                if self._connected_since_mono is None or (ip_addr and self._last_ip and ip_addr != self._last_ip):
                    self._connected_since_mono = time.monotonic()
                    self._connected_since_iso = datetime.now(timezone.utc).isoformat()
                if ip_addr:
                    self._last_ip = ip_addr
                display_status = "running"
            else:
                self._reset_uptime()
                display_status = "disconnected" if status_str in ("", "stopped") else status_str
                ip_addr = None

            country_name, country_code, country_flag = (
                resolve_country_info(
                    ip_data.get("country"),
                    ip_data.get("country_code") or ip_data.get("countryCode"),
                )
                if connected
                else (None, None, None)
            )
            if connected and not country_name and wg_meta:
                inferred_cc = _infer_country_code_from_profile(
                    wg_meta.get("source_filename"),
                    wg_meta.get("original_endpoint"),
                )
                if inferred_cc:
                    country_name, country_code, country_flag = resolve_country_info(None, inferred_cc)
            city_name = (str(ip_data.get("city") or "").strip() or None) if connected else None
            region_name = (str(ip_data.get("region") or "").strip() or None) if connected else None
            org_name = (str(ip_data.get("organization") or "").strip() or None) if connected else None
            vpn_name = infer_vpn_name(
                filename=(wg_meta or {}).get("source_filename"),
                endpoint=(wg_meta or {}).get("original_endpoint") or (wg_meta or {}).get("resolved_endpoint"),
                organization=org_name,
                fallback=(wg_meta or {}).get("vpn_name") or env_fallback or ("WireGuard" if connected else None),
            )

            self._last_payload = {
                "connected": connected,
                "tunnel_verified": bool(ip_addr),
                "status": display_status,
                "ip": ip_addr,
                "vpn_name": vpn_name,
                "country": country_name,
                "country_code": country_code,
                "country_flag": country_flag,
                "city": city_name,
                "region": region_name,
                "organization": org_name,
                "error": None if connected else err_msg,
            }
            self._last_checked_mono = time.monotonic()
            return self._build_snapshot(self._last_payload, wg_meta=wg_meta)


def _get_vpn_tracker(request: Request) -> VPNStatusTracker:
    tracker = getattr(request.app.state, "vpn_tracker", None)
    if tracker is None:
        tracker = VPNStatusTracker()
        request.app.state.vpn_tracker = tracker
    return tracker


class VPNTrafficTracker:
    """Track lifetime and session VPN traffic bytes, persisted in MongoDB across restarts."""

    SETTING_KEY = "vpn_traffic_totals"

    def __init__(self):
        self._lock = asyncio.Lock()
        self._hydrated = False
        self._total_rx = 0
        self._total_tx = 0
        self._last_raw_rx = 0
        self._last_raw_tx = 0
        self._interface = ""
        self._since: Optional[str] = None
        self._last_sample_mono = 0.0
        self._last_rx_rate = 0
        self._last_tx_rate = 0
        self._last_persist_mono = 0.0

    async def _hydrate(self, repo: Any) -> None:
        if self._hydrated or repo is None:
            return
        try:
            stored = await repo.get_setting(self.SETTING_KEY)
            if isinstance(stored, dict):
                self._total_rx = max(0, int(stored.get("total_rx_bytes") or 0))
                self._total_tx = max(0, int(stored.get("total_tx_bytes") or 0))
                self._last_raw_rx = max(0, int(stored.get("last_raw_rx") or 0))
                self._last_raw_tx = max(0, int(stored.get("last_raw_tx") or 0))
                self._interface = str(stored.get("interface") or "").strip()
                self._since = str(stored.get("since") or "").strip() or None
        except Exception:
            pass
        if not self._since:
            self._since = datetime.now(timezone.utc).isoformat()
        self._hydrated = True

    async def _persist(self, repo: Any, *, force: bool = False, delta_bytes: int = 0) -> None:
        if repo is None:
            return
        now = time.monotonic()
        if (
            not force
            and self._last_persist_mono > 0
            and (now - self._last_persist_mono) < 30.0
            and delta_bytes < 5 * 1024 * 1024
        ):
            return
        try:
            await repo.save_setting(
                self.SETTING_KEY,
                {
                    "total_rx_bytes": self._total_rx,
                    "total_tx_bytes": self._total_tx,
                    "last_raw_rx": self._last_raw_rx,
                    "last_raw_tx": self._last_raw_tx,
                    "interface": self._interface,
                    "since": self._since or datetime.now(timezone.utc).isoformat(),
                },
            )
            self._last_persist_mono = now
        except Exception:
            pass

    @staticmethod
    def _read_traffic_file(path: Path) -> Optional[Dict[str, Any]]:
        if not path.is_file():
            return None
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return None
            return raw
        except Exception:
            return None

    async def get_traffic(
        self,
        repo: Any,
        app_settings: Any,
        torrent_url: str = "",
    ) -> Dict[str, Any]:
        async with self._lock:
            await self._hydrate(repo)
            traffic_path = app_settings.wireguard_dir.parent / "vpn_traffic.json"
            sample = await asyncio.to_thread(self._read_traffic_file, traffic_path)
            now_epoch = time.time()
            now_mono = time.monotonic()

            if sample is not None:
                updated_at = float(sample.get("updated_at") or 0.0)
                if updated_at <= 0 or abs(now_epoch - updated_at) <= 120.0:
                    raw_rx = max(0, int(sample.get("rx_bytes") or 0))
                    raw_tx = max(0, int(sample.get("tx_bytes") or 0))
                    iface = str(sample.get("interface") or "").strip() or self._interface or "tun0"
                    self._interface = iface

                    delta_rx = (raw_rx - self._last_raw_rx) if raw_rx >= self._last_raw_rx else raw_rx
                    delta_tx = (raw_tx - self._last_raw_tx) if raw_tx >= self._last_raw_tx else raw_tx
                    if delta_rx > 0:
                        self._total_rx += delta_rx
                    if delta_tx > 0:
                        self._total_tx += delta_tx
                    self._last_raw_rx = raw_rx
                    self._last_raw_tx = raw_tx

                    if self._last_sample_mono > 0:
                        dt = now_mono - self._last_sample_mono
                        if dt >= 0.5:
                            self._last_rx_rate = max(0, int(delta_rx / dt))
                            self._last_tx_rate = max(0, int(delta_tx / dt))
                    self._last_sample_mono = now_mono

                    await self._persist(
                        repo,
                        force=(self._last_persist_mono == 0.0),
                        delta_bytes=delta_rx + delta_tx,
                    )
                    return {
                        "source": "vpn_interface",
                        "interface": iface,
                        "rx_bytes": self._total_rx,
                        "tx_bytes": self._total_tx,
                        "total_bytes": self._total_rx + self._total_tx,
                        "session_rx_bytes": raw_rx,
                        "session_tx_bytes": raw_tx,
                        "session_total_bytes": raw_rx + raw_tx,
                        "rx_rate_bps": self._last_rx_rate,
                        "tx_rate_bps": self._last_tx_rate,
                        "since": self._since,
                    }

            t_stats = await get_torrent_transfer_stats(torrent_url) if torrent_url else None
            if t_stats is not None:
                rx = max(self._total_rx, int(t_stats.get("alltime_dl") or 0))
                tx = max(self._total_tx, int(t_stats.get("alltime_ul") or 0))
                sess_rx = int(t_stats.get("dl_info_data") or 0)
                sess_tx = int(t_stats.get("up_info_data") or 0)
                return {
                    "source": "torrent_engine",
                    "interface": self._interface or "torrent",
                    "rx_bytes": rx,
                    "tx_bytes": tx,
                    "total_bytes": rx + tx,
                    "session_rx_bytes": sess_rx,
                    "session_tx_bytes": sess_tx,
                    "session_total_bytes": sess_rx + sess_tx,
                    "rx_rate_bps": int(t_stats.get("dl_info_speed") or 0),
                    "tx_rate_bps": int(t_stats.get("up_info_speed") or 0),
                    "since": self._since,
                }

            return {
                "source": "stored" if (self._total_rx + self._total_tx) > 0 else "unavailable",
                "interface": self._interface or "",
                "rx_bytes": self._total_rx,
                "tx_bytes": self._total_tx,
                "total_bytes": self._total_rx + self._total_tx,
                "session_rx_bytes": 0,
                "session_tx_bytes": 0,
                "session_total_bytes": 0,
                "rx_rate_bps": 0,
                "tx_rate_bps": 0,
                "since": self._since,
            }


def _get_vpn_traffic_tracker(request: Request) -> VPNTrafficTracker:
    tracker = getattr(request.app.state, "vpn_traffic_tracker", None)
    if tracker is None:
        tracker = VPNTrafficTracker()
        request.app.state.vpn_traffic_tracker = tracker
    return tracker


@router.get("/api/vpn/status")
async def get_vpn_status(
    request: Request,
    force: bool = Query(False),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return Gluetun VPN connection status, provider name, country flag, city, traffic, and engine readiness."""
    app_settings = _get_settings(request)
    control_url = getattr(app_settings, "GLUETUN_CONTROL_URL", "http://127.0.0.1:8001")
    api_key = getattr(app_settings, "GLUETUN_API_KEY", "") or ""
    wg_meta = await asyncio.to_thread(_load_wg_meta, app_settings.wireguard_dir)
    wg_configured = await asyncio.to_thread(lambda: (app_settings.wireguard_dir / "wg0.conf").is_file())
    tracker = _get_vpn_tracker(request)
    snapshot = await tracker.get_status(
        control_url,
        api_key=api_key,
        force=force,
        wg_meta=wg_meta,
        wg_configured=wg_configured,
    )
    torrent_url = effective_torrent_client_url(app_settings)
    engine_ready = bool(torrent_url and snapshot.get("connected") and await is_torrent_client_available(torrent_url, timeout=0.6))
    snapshot["engines"] = {"torrent_engine": engine_ready}
    repo = getattr(request.app.state, "repository", None) or get_repository()
    traffic_tracker = _get_vpn_traffic_tracker(request)
    snapshot["traffic"] = await traffic_tracker.get_traffic(
        repo,
        app_settings,
        torrent_url=torrent_url if engine_ready else "",
    )
    snapshot["public_ip"] = snapshot.get("ip")
    snapshot["provider"] = snapshot.get("vpn_name")
    return snapshot


_WG_SAFE_INTERFACE_KEYS = {"PrivateKey": "PrivateKey", "Address": "Address", "DNS": "DNS", "MTU": "MTU"}
_WG_SAFE_PEER_KEYS = {
    "PublicKey": "PublicKey",
    "PresharedKey": "PresharedKey",
    "Endpoint": "Endpoint",
    "AllowedIPs": "AllowedIPs",
    "PersistentKeepalive": "PersistentKeepalive",
}
_WG_ENDPOINT_RE = re.compile(r"^(?:\[[^\]]+\]|[^:\s]+):\d{1,5}$")


def _extract_wg_fields(raw_text: str) -> tuple[Dict[str, str], Dict[str, str]]:
    section = ""
    iface: Dict[str, str] = {}
    peer: Dict[str, str] = {}
    iface_lookup = {k.lower(): v for k, v in _WG_SAFE_INTERFACE_KEYS.items()}
    peer_lookup = {k.lower(): v for k, v in _WG_SAFE_PEER_KEYS.items()}

    clean_text = (raw_text or "").lstrip("\ufeff")
    for raw_line in clean_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or line.startswith(";"):
            continue
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1].strip().lower()
            continue
        if "=" not in line:
            continue
        key, val = line.split("=", 1)
        clean_key = key.strip().lower()
        clean_val = re.split(r"\s+[#;]", val.strip(), maxsplit=1)[0].strip()
        if section == "interface" and clean_key in iface_lookup and clean_val:
            iface[iface_lookup[clean_key]] = clean_val
        elif section == "peer" and clean_key in peer_lookup and clean_val:
            peer[peer_lookup[clean_key]] = clean_val
    return iface, peer


def _resolve_endpoint_for_gluetun(
    endpoint: str,
    source_filename: Optional[str] = None,
) -> tuple[str, bool]:
    """Resolve hostname WireGuard endpoints to an IP literal matching the specific NordVPN server when known."""
    if endpoint.startswith("[") and "]:" in endpoint:
        host, port = endpoint[1:].split("]:", 1)
    else:
        host, port = endpoint.rsplit(":", 1)

    try:
        ipaddress.ip_address(host)
        return endpoint, False
    except ValueError:
        pass

    lookup_hosts: List[str] = []
    if source_filename and host.lower().endswith((".nordhold.net", ".nordvpn.com")):
        stem = Path(source_filename).stem.strip()
        m = re.match(r"^([a-z]{2}\d+)(?:[-_.]|$)", stem, re.IGNORECASE)
        if m:
            specific_host = f"{m.group(1).lower()}.nordvpn.com"
            if specific_host.lower() != host.lower():
                lookup_hosts.append(specific_host)
    lookup_hosts.append(host)

    for cand_host in lookup_hosts:
        try:
            infos = socket.getaddrinfo(cand_host, int(port), socket.AF_INET, socket.SOCK_DGRAM)
            if not infos:
                infos = socket.getaddrinfo(cand_host, int(port), socket.AF_UNSPEC, socket.SOCK_DGRAM)
            if not infos:
                continue
            resolved_ip = infos[0][4][0]
            if ":" in resolved_ip:
                return f"[{resolved_ip}]:{port}", True
            return f"{resolved_ip}:{port}", True
        except OSError:
            continue
    return endpoint, False


def _normalize_wg_addresses(raw_addr: str) -> str:
    """Ensure every WireGuard [Interface] Address includes a CIDR prefix for Gluetun's netip parser."""
    parts: List[str] = []
    for token in (raw_addr or "").split(","):
        addr = token.strip()
        if not addr:
            continue
        if "/" not in addr:
            try:
                ip_obj = ipaddress.ip_address(addr)
                addr = f"{addr}/128" if ip_obj.version == 6 else f"{addr}/32"
            except ValueError:
                pass
        parts.append(addr)
    return ", ".join(parts)


def _render_sanitized_wg_conf(iface: Dict[str, str], peer: Dict[str, str]) -> str:
    # Omit DNS from wg0.conf so Gluetun's internal DNS/DoT manager does not conflict on startup
    lines = ["[Interface]"]
    for key in ("PrivateKey", "Address", "MTU"):
        if key in iface:
            lines.append(f"{key} = {iface[key]}")
    lines.append("")
    lines.append("[Peer]")
    for key in ("PublicKey", "PresharedKey", "Endpoint", "AllowedIPs", "PersistentKeepalive"):
        if key in peer:
            lines.append(f"{key} = {peer[key]}")
    lines.append("")
    return "\n".join(lines)


def parse_and_sanitize_wireguard_conf(
    raw_text: str,
    resolve_hostname: bool = False,
    source_filename: Optional[str] = None,
) -> Dict[str, Any]:
    """Validate and normalize a WireGuard .conf into safe Gluetun wg0.conf text."""
    iface, peer = _extract_wg_fields(raw_text)
    if not iface.get("PrivateKey"):
        raise HTTPException(status_code=400, detail="WireGuard config is missing [Interface] PrivateKey.")
    if not iface.get("Address"):
        raise HTTPException(status_code=400, detail="WireGuard config is missing [Interface] Address.")
    iface["Address"] = _normalize_wg_addresses(iface["Address"])
    if not peer.get("PublicKey"):
        raise HTTPException(status_code=400, detail="WireGuard config is missing [Peer] PublicKey.")
    original_endpoint = peer.get("Endpoint", "")
    if not original_endpoint or not _WG_ENDPOINT_RE.match(original_endpoint):
        raise HTTPException(status_code=400, detail="WireGuard config has missing or invalid [Peer] Endpoint (host:port).")

    effective_endpoint = original_endpoint
    endpoint_resolved = False
    if resolve_hostname:
        effective_endpoint, endpoint_resolved = _resolve_endpoint_for_gluetun(
            original_endpoint,
            source_filename=source_filename,
        )
        peer["Endpoint"] = effective_endpoint

    peer.setdefault("AllowedIPs", "0.0.0.0/0, ::/0")

    return {
        "sanitized_conf": _render_sanitized_wg_conf(iface, peer),
        "endpoint": effective_endpoint,
        "original_endpoint": original_endpoint,
        "endpoint_resolved": endpoint_resolved,
        "address": iface["Address"],
        "dns": iface.get("DNS"),
    }


async def _reload_gluetun_vpn(control_url: str, api_key: str = "") -> bool:
    base_url = (control_url or "").strip().rstrip("/")
    if not base_url:
        return False
    headers: Dict[str, str] = {"Content-Type": "application/json", "Accept": "application/json"}
    if api_key:
        headers["X-API-Key"] = api_key
    try:
        async with httpx.AsyncClient(timeout=4.0, follow_redirects=True) as client:
            await client.put(f"{base_url}/v1/vpn/status", headers=headers, json={"status": "stopped"})
            resp = await client.put(f"{base_url}/v1/vpn/status", headers=headers, json={"status": "running"})
            return resp.status_code == 200
    except Exception:
        return False


@router.get("/api/vpn/wireguard")
async def get_wireguard_config_status(
    request: Request,
    _user: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Return non-secret WireGuard wg0.conf configuration summary."""
    app_settings = _get_settings(request)
    wg_dir = app_settings.wireguard_dir
    wg_path = wg_dir / "wg0.conf"
    if not wg_path.is_file():
        return {
            "configured": False,
            "vpn_name": None,
            "source_filename": None,
            "endpoint": None,
            "original_endpoint": None,
            "address": None,
            "updated_at": None,
        }
    try:
        raw = await asyncio.to_thread(wg_path.read_text, encoding="utf-8")
        meta = await asyncio.to_thread(_load_wg_meta, wg_dir)
        iface, peer = _extract_wg_fields(raw)
        mtime = datetime.fromtimestamp(wg_path.stat().st_mtime, tz=timezone.utc).isoformat()
        original_endpoint = meta.get("original_endpoint") or peer.get("Endpoint")
        vpn_name = infer_vpn_name(
            filename=meta.get("source_filename") or meta.get("vpn_name"),
            endpoint=original_endpoint or peer.get("Endpoint"),
            fallback=meta.get("vpn_name") or "WireGuard",
        )
        return {
            "configured": bool(iface.get("PrivateKey") and peer.get("PublicKey")),
            "vpn_name": vpn_name,
            "source_filename": meta.get("source_filename"),
            "endpoint": peer.get("Endpoint"),
            "original_endpoint": original_endpoint,
            "address": iface.get("Address"),
            "updated_at": meta.get("updated_at") or mtime,
        }
    except Exception:
        return {
            "configured": False,
            "vpn_name": None,
            "source_filename": None,
            "endpoint": None,
            "original_endpoint": None,
            "address": None,
            "updated_at": None,
        }


@router.post("/api/vpn/wireguard")
async def upload_wireguard_config(
    request: Request,
    file: UploadFile = File(...),
    _user: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Upload, sanitize, resolve hostname endpoints, save wg0.conf for Gluetun, and reload VPN."""
    raw_bytes = await file.read(65 * 1024)
    if len(raw_bytes) > 64 * 1024:
        raise HTTPException(status_code=413, detail="WireGuard config file exceeds 64 KB limit.")
    try:
        raw_text = raw_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="WireGuard config must be valid UTF-8 text.") from exc

    source_filename = Path(file.filename or "wg0.conf").name or "wg0.conf"
    parsed = await asyncio.to_thread(parse_and_sanitize_wireguard_conf, raw_text, True, source_filename)
    vpn_name = infer_vpn_name(
        filename=source_filename,
        endpoint=parsed["original_endpoint"],
        fallback="WireGuard",
    )
    updated_at = datetime.now(timezone.utc).isoformat()

    app_settings = _get_settings(request)
    wg_dir = app_settings.wireguard_dir
    wg_path = wg_dir / "wg0.conf"
    tmp_path = wg_dir / "wg0.conf.tmp"
    meta_path = wg_dir / "wg0.meta.json"
    meta_tmp_path = wg_dir / "wg0.meta.json.tmp"
    meta_payload = {
        "vpn_name": vpn_name,
        "source_filename": source_filename,
        "original_endpoint": parsed["original_endpoint"],
        "resolved_endpoint": parsed["endpoint"],
        "endpoint_resolved": bool(parsed["endpoint_resolved"]),
        "address": parsed["address"],
        "updated_at": updated_at,
    }

    def _write_conf() -> None:
        wg_dir.mkdir(parents=True, exist_ok=True)
        tmp_path.write_text(parsed["sanitized_conf"], encoding="utf-8")
        if os.name == "posix":
            os.chmod(tmp_path, 0o600)
        tmp_path.replace(wg_path)
        meta_tmp_path.write_text(json.dumps(meta_payload, indent=2), encoding="utf-8")
        if os.name == "posix":
            os.chmod(meta_tmp_path, 0o600)
        meta_tmp_path.replace(meta_path)

    await asyncio.to_thread(_write_conf)

    tracker = _get_vpn_tracker(request)
    async with tracker._lock:
        tracker._reset_uptime()
        tracker._last_checked_mono = 0.0
        tracker._last_payload = None

    control_url = getattr(app_settings, "GLUETUN_CONTROL_URL", "http://127.0.0.1:8001")
    api_key = getattr(app_settings, "GLUETUN_API_KEY", "") or ""
    reloaded = await _reload_gluetun_vpn(control_url, api_key=api_key)

    return {
        "saved": True,
        "reloaded": reloaded,
        "filename": "wg0.conf",
        "source_filename": source_filename,
        "vpn_name": vpn_name,
        "endpoint": parsed["endpoint"],
        "original_endpoint": parsed["original_endpoint"],
        "endpoint_resolved": bool(parsed["endpoint_resolved"]),
        "address": parsed["address"],
        "message": (
            f"{vpn_name} config saved and Gluetun reload requested."
            if reloaded
            else f"{vpn_name} config saved to wg0.conf (start/restart Gluetun to apply)."
        ),
    }
