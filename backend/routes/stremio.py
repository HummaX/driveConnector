"""Stremio addon discovery, RAM-backed HLS session control, and WebP sprite routes."""

import asyncio
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import time
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlparse

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse, Response as PlainResponse
import httpx
from pydantic import BaseModel

try:
    from backend.auth import get_current_user, get_current_user_flexible
    from backend.config import settings as global_settings
    from backend.database import get_repository
    from backend.downloader import validate_external_url
    from backend.hls_manager import (
        HLSSessionManager,
        validate_hls_filename,
        validate_infohash,
        validate_session_id,
    )
    from backend.metadata import validate_storage_path, validate_video_id
    from backend.sprite_worker import AnimatedSpriteQueue, validate_media_key
except ImportError:
    from auth import get_current_user, get_current_user_flexible
    from config import settings as global_settings
    from database import get_repository
    from downloader import validate_external_url
    from hls_manager import (
        HLSSessionManager,
        validate_hls_filename,
        validate_infohash,
        validate_session_id,
    )
    from metadata import validate_storage_path, validate_video_id
    from sprite_worker import AnimatedSpriteQueue, validate_media_key

router = APIRouter(tags=["stremio", "hls", "sprites"])

MEDIA_EXTENSIONS = (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi")


class HLSStartRequest(BaseModel):
    infohash: Optional[str] = None
    file_idx: int = 0
    video_id: Optional[str] = None
    start_sec: float = 0.0
    title: Optional[str] = None


class HLSSeekRequest(BaseModel):
    start: float = 0.0


class SpriteEnqueueRequest(BaseModel):
    infohash: Optional[str] = None
    file_idx: int = 0
    video_id: Optional[str] = None


def _get_settings(request: Request) -> Any:
    return getattr(request.app.state, "settings", None) or global_settings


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


async def _resolve_media_source(
    request: Request,
    infohash: Optional[str],
    file_idx: int,
    video_id: Optional[str],
) -> tuple[str, str, float]:
    app_settings = _get_settings(request)
    if infohash:
        clean_hash = validate_infohash(infohash)
        if file_idx < 0:
            raise HTTPException(status_code=400, detail="file_idx must be non-negative.")
        base = app_settings.STREMIO_SERVER_URL.rstrip("/")
        return f"{base}/{clean_hash}/{file_idx}", f"{clean_hash}_{file_idx}", 0.0

    if video_id:
        clean_id = validate_video_id(video_id)
        repo = getattr(request.app.state, "repository", None) or get_repository()
        video = await repo.get_by_id(clean_id)
        if not video:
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
        raise HTTPException(status_code=400, detail="Invalid Stremio addon URL.")
    return clean


_TORRENTIO_SEEDS_RE = re.compile(r"(?:👤|👥|\bseeds?\s*[:=]?|\bs\s*:)\s*(\d+)", re.IGNORECASE)
_TORRENTIO_SIZE_RE = re.compile(r"(?:💾\s*)?(\d+(?:\.\d+)?\s*(?:TB|GB|MB))", re.IGNORECASE)
_TORRENTIO_PROVIDER_RE = re.compile(r"⚙️\s*([^\n\r]+)")
_TORRENTIO_QUALITY_RE = re.compile(r"(2160p|4K|1080p|720p|480p|REMUX|HDR10\+?|DV|BluRay|WEB-DL|WEBRip)", re.IGNORECASE)


async def _require_vpn_connected(request: Request) -> None:
    """Block Stremio torrent stream lookup and infohash playback when VPN is disconnected."""
    app_settings = _get_settings(request)
    if not getattr(app_settings, "REQUIRE_VPN_FOR_STREMIO", True):
        return
    control_url = getattr(app_settings, "GLUETUN_CONTROL_URL", "http://127.0.0.1:8001")
    api_key = getattr(app_settings, "GLUETUN_API_KEY", "") or ""
    tracker = _get_vpn_tracker(request)
    vpn = await tracker.get_status(control_url, api_key=api_key, force=False)
    if not vpn.get("connected"):
        raise HTTPException(
            status_code=403,
            detail="VPN is not connected. Turn on your WireGuard VPN before streaming Stremio torrents.",
        )


def parse_torrentio_stream(item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Extract clean release title, quality, seeders, file size, and tracker from Stremio stream JSON."""
    ih = (item.get("infoHash") or item.get("infohash") or "").strip().lower()
    if not ih:
        return None
    f_idx = int(item.get("fileIdx") if item.get("fileIdx") is not None else 0)
    raw_name = str(item.get("name") or "Torrentio").strip()
    raw_title = str(item.get("title") or item.get("description") or raw_name or ih).strip()
    combined = f"{raw_name}\n{raw_title}"

    first_line = next((ln.strip() for ln in raw_title.splitlines() if ln.strip()), raw_name)
    seeds_match = _TORRENTIO_SEEDS_RE.search(combined)
    seeds = int(seeds_match.group(1)) if seeds_match else 0
    size_match = _TORRENTIO_SIZE_RE.search(combined)
    size = size_match.group(1).upper() if size_match else ""
    prov_match = _TORRENTIO_PROVIDER_RE.search(combined)
    provider = prov_match.group(1).strip() if prov_match else ""

    q_tags = []
    for m in _TORRENTIO_QUALITY_RE.finditer(combined):
        tok = m.group(1)
        norm = "4K" if tok.lower() in ("4k", "2160p") else tok
        if norm.lower() not in {x.lower() for x in q_tags}:
            q_tags.append(norm)
        if len(q_tags) >= 3:
            break
    quality = " · ".join(q_tags)

    return {
        "infohash": ih,
        "file_idx": f_idx,
        "name": raw_name,
        "title": raw_title,
        "release_title": first_line,
        "quality": quality,
        "seeds": seeds,
        "size": size,
        "provider": provider,
        "behavior_hints": item.get("behaviorHints") or {},
    }


@router.get("/api/stremio/streams")
async def list_stremio_streams(
    request: Request,
    type: str = Query(..., pattern="^(movie|series)$"),
    id: str = Query(..., min_length=1, max_length=128),
    addon_url: Optional[str] = Query(None),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Fetch torrent stream candidates (infohash, seeds, size, quality) from Torrentio/addon."""
    await _require_vpn_connected(request)
    app_settings = _get_settings(request)
    raw_addon = (addon_url or getattr(app_settings, "STREMIO_ADDON_URL", "") or "https://torrentio.strem.fun").strip()
    if not raw_addon:
        raw_addon = "https://torrentio.strem.fun"

    addon_base = _normalize_addon_base(raw_addon)
    if addon_url and addon_url.strip():
        try:
            await asyncio.to_thread(validate_external_url, addon_base)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Blocked unsafe addon URL: {exc}") from exc
    target_url = f"{addon_base}/stream/{type}/{quote(id.strip(), safe=':')}.json"

    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(target_url, headers={"Accept": "application/json"})
            if resp.status_code != 200:
                raise HTTPException(
                    status_code=502,
                    detail=f"Stremio addon returned HTTP {resp.status_code}",
                )
            data = resp.json()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to query Stremio addon: {exc}") from exc

    normalized: List[Dict[str, Any]] = []
    for item in data.get("streams") or []:
        parsed = parse_torrentio_stream(item)
        if parsed is not None:
            normalized.append(parsed)
    normalized.sort(key=lambda s: s.get("seeds", 0), reverse=True)

    return {"addon_configured": True, "count": len(normalized), "streams": normalized}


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


@router.get("/api/stremio/catalog")
async def list_stremio_catalog(
    request: Request,
    type: str = Query("movie", pattern="^(movie|series)$"),
    search: Optional[str] = Query(None, max_length=120),
    limit: int = Query(24, ge=1, le=60),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Fetch Stremio Cinemeta popular or searched titles for the Explore More grid."""
    app_settings = _get_settings(request)
    raw_base = (getattr(app_settings, "STREMIO_CATALOG_URL", "") or "https://v3-cinemeta.strem.io").strip().rstrip("/")
    parsed = urlparse(raw_base)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return {"type": type, "search": search or "", "count": 0, "items": [], "error": "Invalid STREMIO_CATALOG_URL"}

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
            }
        )

    _store_catalog_cache(cache_key, now, normalized)
    items = normalized[:limit]
    return {"type": type, "search": q, "count": len(items), "items": items, "error": None}


@router.get("/api/stremio/meta/{type}/{id}")
async def get_stremio_meta(
    type: str,
    id: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Fetch Stremio Cinemeta metadata and season/episode list for movies or series."""
    if type not in ("movie", "series"):
        raise HTTPException(status_code=400, detail="type must be 'movie' or 'series'")
    clean_id = (id or "").strip().split(":")[0]
    if not clean_id:
        raise HTTPException(status_code=400, detail="Invalid media identifier")

    app_settings = _get_settings(request)
    raw_base = (getattr(app_settings, "STREMIO_CATALOG_URL", "") or "https://v3-cinemeta.strem.io").strip().rstrip("/")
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
        season_num = int(vid.get("season") if vid.get("season") is not None else 1)
        ep_num = int(vid.get("episode") if vid.get("episode") is not None else 1)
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
    return {
        "id": clean_id,
        "type": type,
        "name": str(meta.get("name") or clean_id),
        "poster": meta.get("poster"),
        "release_info": str(meta.get("releaseInfo") or ""),
        "description": str(meta.get("description") or ""),
        "seasons": seasons,
        "episodes": episodes,
        "error": None,
    }


@router.post("/api/hls/start")
async def start_hls_stream(
    payload: HLSStartRequest,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Start a RAM-backed 5-second fMP4 HLS playback session and enqueue WebP sprites."""
    if payload.infohash:
        await _require_vpn_connected(request)
    source_url, media_key, known_duration = await _resolve_media_source(
        request, payload.infohash, payload.file_idx, payload.video_id
    )
    mgr = _get_hls_manager(request)
    sprite_queue = _get_sprite_queue(request)

    session = await mgr.start_session(
        source_url=source_url,
        media_key=media_key,
        start_sec=max(0.0, payload.start_sec),
        known_duration=known_duration,
    )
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
    mgr = _get_hls_manager(request)
    session = await mgr.seek_session(session_id, max(0.0, float(target_sec)))
    return {
        "session_id": session.session_id,
        "playlist_url": f"/api/hls/{session.session_id}/playlist.m3u8",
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
    mgr = _get_hls_manager(request)
    stopped = await mgr.stop_session(session_id)
    return {"stopped": stopped, "session_id": validate_session_id(session_id)}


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

    playlist_path = session.session_dir / "playlist.m3u8"
    if not playlist_path.is_file():
        raise HTTPException(status_code=404, detail="HLS playlist is initializing.")

    content = await asyncio.to_thread(playlist_path.read_text, encoding="utf-8")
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
        request, payload.infohash, payload.file_idx, payload.video_id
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
    queue = _get_sprite_queue(request)
    return queue.get_status(validate_media_key(media_key))


@router.get("/api/sprites/{media_key}/{filename}")
async def get_animated_sprite_sheet(
    media_key: str,
    filename: str,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Serve permanent animated WebP sprite sheets with long-lived immutable cache headers."""
    queue = _get_sprite_queue(request)
    sheet_path = queue.resolve_sheet_path(media_key, filename)
    if not sheet_path.is_file():
        raise HTTPException(status_code=404, detail="Sprite sheet not found.")
    return FileResponse(
        sheet_path,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


class VPNStatusTracker:
    """Poll Gluetun HTTP control server and track live VPN uptime & egress IP."""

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

    def _build_snapshot(self, base: Dict[str, Any]) -> Dict[str, Any]:
        payload = dict(base)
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
    ) -> Dict[str, Any]:
        now = time.monotonic()
        if (
            not force
            and self._last_payload is not None
            and (now - self._last_checked_mono) < self.cache_ttl_seconds
        ):
            return self._build_snapshot(self._last_payload)

        async with self._lock:
            now = time.monotonic()
            if (
                not force
                and self._last_payload is not None
                and (now - self._last_checked_mono) < self.cache_ttl_seconds
            ):
                return self._build_snapshot(self._last_payload)

            base_url = (control_url or "").strip().rstrip("/")
            if not base_url:
                self._reset_uptime()
                self._last_payload = {
                    "connected": False,
                    "status": "disconnected",
                    "ip": None,
                    "country": None,
                    "city": None,
                    "region": None,
                    "organization": None,
                    "error": "GLUETUN_CONTROL_URL not configured",
                }
                self._last_checked_mono = time.monotonic()
                return self._build_snapshot(self._last_payload)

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
            except Exception as exc:
                err_msg = str(exc) or "Gluetun control server unreachable"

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

            self._last_payload = {
                "connected": connected,
                "status": display_status,
                "ip": ip_addr,
                "country": ip_data.get("country") if connected else None,
                "city": ip_data.get("city") if connected else None,
                "region": ip_data.get("region") if connected else None,
                "organization": ip_data.get("organization") if connected else None,
                "error": None if connected else err_msg,
            }
            self._last_checked_mono = time.monotonic()
            return self._build_snapshot(self._last_payload)


def _get_vpn_tracker(request: Request) -> VPNStatusTracker:
    tracker = getattr(request.app.state, "vpn_tracker", None)
    if tracker is None:
        tracker = VPNStatusTracker()
        request.app.state.vpn_tracker = tracker
    return tracker


@router.get("/api/vpn/status")
async def get_vpn_status(
    request: Request,
    force: bool = Query(False),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return Gluetun VPN connection status, live connection duration, and egress IP."""
    app_settings = _get_settings(request)
    control_url = getattr(app_settings, "GLUETUN_CONTROL_URL", "http://127.0.0.1:8001")
    api_key = getattr(app_settings, "GLUETUN_API_KEY", "") or ""
    tracker = _get_vpn_tracker(request)
    return await tracker.get_status(control_url, api_key=api_key, force=force)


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

    for raw_line in (raw_text or "").splitlines():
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
        clean_val = val.strip()
        if section == "interface" and clean_key in iface_lookup and clean_val:
            iface[iface_lookup[clean_key]] = clean_val
        elif section == "peer" and clean_key in peer_lookup and clean_val:
            peer[peer_lookup[clean_key]] = clean_val
    return iface, peer


def parse_and_sanitize_wireguard_conf(raw_text: str) -> Dict[str, Any]:
    """Validate and normalize a WireGuard .conf into safe Gluetun wg0.conf text."""
    iface, peer = _extract_wg_fields(raw_text)
    if not iface.get("PrivateKey"):
        raise HTTPException(status_code=400, detail="WireGuard config is missing [Interface] PrivateKey.")
    if not iface.get("Address"):
        raise HTTPException(status_code=400, detail="WireGuard config is missing [Interface] Address.")
    if not peer.get("PublicKey"):
        raise HTTPException(status_code=400, detail="WireGuard config is missing [Peer] PublicKey.")
    endpoint = peer.get("Endpoint", "")
    if not endpoint or not _WG_ENDPOINT_RE.match(endpoint):
        raise HTTPException(status_code=400, detail="WireGuard config has missing or invalid [Peer] Endpoint (host:port).")

    peer.setdefault("AllowedIPs", "0.0.0.0/0, ::/0")
    lines = ["[Interface]"]
    for key in ("PrivateKey", "Address", "DNS", "MTU"):
        if key in iface:
            lines.append(f"{key} = {iface[key]}")
    lines.append("")
    lines.append("[Peer]")
    for key in ("PublicKey", "PresharedKey", "Endpoint", "AllowedIPs", "PersistentKeepalive"):
        if key in peer:
            lines.append(f"{key} = {peer[key]}")
    lines.append("")

    return {
        "sanitized_conf": "\n".join(lines),
        "endpoint": endpoint,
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
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return non-secret WireGuard wg0.conf configuration summary."""
    app_settings = _get_settings(request)
    wg_path = app_settings.wireguard_dir / "wg0.conf"
    if not wg_path.is_file():
        return {"configured": False, "endpoint": None, "address": None, "updated_at": None}
    try:
        raw = await asyncio.to_thread(wg_path.read_text, encoding="utf-8")
        iface, peer = _extract_wg_fields(raw)
        mtime = datetime.fromtimestamp(wg_path.stat().st_mtime, tz=timezone.utc).isoformat()
        return {
            "configured": bool(iface.get("PrivateKey") and peer.get("PublicKey")),
            "endpoint": peer.get("Endpoint"),
            "address": iface.get("Address"),
            "updated_at": mtime,
        }
    except Exception:
        return {"configured": False, "endpoint": None, "address": None, "updated_at": None}


@router.post("/api/vpn/wireguard")
async def upload_wireguard_config(
    request: Request,
    file: UploadFile = File(...),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Upload, sanitize, save wg0.conf for Gluetun, and trigger VPN reload."""
    raw_bytes = await file.read(65 * 1024)
    if len(raw_bytes) > 64 * 1024:
        raise HTTPException(status_code=413, detail="WireGuard config file exceeds 64 KB limit.")
    try:
        raw_text = raw_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="WireGuard config must be valid UTF-8 text.") from exc

    parsed = parse_and_sanitize_wireguard_conf(raw_text)
    app_settings = _get_settings(request)
    wg_dir = app_settings.wireguard_dir
    wg_path = wg_dir / "wg0.conf"
    tmp_path = wg_dir / "wg0.conf.tmp"

    def _write_conf() -> None:
        tmp_path.write_text(parsed["sanitized_conf"], encoding="utf-8")
        if os.name == "posix":
            os.chmod(tmp_path, 0o600)
        tmp_path.replace(wg_path)

    await asyncio.to_thread(_write_conf)

    tracker = _get_vpn_tracker(request)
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
        "endpoint": parsed["endpoint"],
        "address": parsed["address"],
        "message": (
            "WireGuard config saved and Gluetun reload requested."
            if reloaded
            else "WireGuard config saved to wg0.conf (start/restart Gluetun to apply)."
        ),
    }
