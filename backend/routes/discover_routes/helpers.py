"""Shared state, ownership, media resolution, and canonical key helpers for Discover routes."""

import asyncio
from pathlib import Path
import re
import sys
from typing import Any, Dict, Optional
from urllib.parse import urlparse

from fastapi import HTTPException, Request

try:
    from backend.config import settings as global_settings
    from backend.database import get_repository
    from backend.hls_manager import HLSSessionManager, validate_infohash
    from backend.metadata import validate_storage_path, validate_video_id
    from backend.sprite_worker import AnimatedSpriteQueue
except ImportError:
    from config import settings as global_settings
    from database import get_repository
    from hls_manager import HLSSessionManager, validate_infohash
    from metadata import validate_storage_path, validate_video_id
    from sprite_worker import AnimatedSpriteQueue

from .schemas import MEDIA_EXTENSIONS

_EPISODE_TAG_RE = re.compile(r"\bS(\d{1,2})\s*E(\d{1,3})\b", re.IGNORECASE)
_NOISE_TOKENS_RE = re.compile(
    r"\b(?:2160p|4k|1080p|720p|480p|360p|web[-.\s]?dl|webrip|bluray|blu[-.\s]?ray|brrip|bdrip|dvdrip|"
    r"hdrip|hdtv|hdr10\+?|hdr|dv|dolby|vision|hevc|x265|h\.?265|x264|h\.?264|av1|ddp(?:\d(?:\.\d)?)?|"
    r"aac|ac3|dts|truehd|atmos|5\.1|7\.1|2\.0|remux|proper|repack|internal|extended|unrated|directors\.?cut|"
    r"10bit|8bit|bone|yts|yify|rarbg|eztv|tgx|galaxy|sparks|fgt|ntb|flush|amzn|nf|dsnp|atvp|hmax)\b",
    re.IGNORECASE,
)


def _facade() -> Any:
    """Return the façade `discover` module so `unittest.mock.patch('backend.routes.discover.*')` works."""
    return sys.modules.get("backend.routes.discover") or sys.modules.get("routes.discover")


def _dep(name: str, default: Any) -> Any:
    mod = _facade()
    return getattr(mod, name, default) if mod is not None else default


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
    if not owner or not user or owner != user.get("username"):
        return False
    if video.get("is_hidden") and video.get("source") != "GDRIVE":
        from backend.auth import user_has_permission

        if not user_has_permission(user, "vault"):
            return False
    return True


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
    if video is not None:
        if not _video_belongs_to_user(video, user, app_settings):
            raise HTTPException(status_code=404, detail="Sprite sheet not found.")
        return
    # Allow active Discover infohash sprite streams only if user has discover permission
    from backend.auth import user_has_permission

    if not user or not user_has_permission(user, "discover") or "_" not in media_key:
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
        base = _dep("_effective_stream_engine_url", _effective_stream_engine_url)(app_settings)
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


async def _require_vpn_connected(request: Request) -> None:
    """Block stream lookup and torrent download when VPN is disconnected."""
    from .vpn_status import _get_vpn_tracker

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
    if not vpn.get("connected") or (vpn.get("tunnel_verified") is False):
        raise HTTPException(
            status_code=403,
            detail="VPN tunnel is not verified/connected. Enable VPN in Admin before downloading.",
        )


def _get_transfers(request: Request) -> Dict[str, Dict[str, Any]]:
    transfers = getattr(request.app.state, "transfers", None)
    if transfers is None:
        transfers = {}
        request.app.state.transfers = transfers
    return transfers


def _get_download_tasks(request: Request) -> Dict[str, asyncio.Task]:
    tasks = getattr(request.app.state, "download_tasks", None)
    if tasks is None:
        tasks = {}
        request.app.state.download_tasks = tasks
    return tasks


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
    cleaned = re.sub(r"^media\s+", "", cleaned).strip()
    title_key = f"{cleaned}{ep_suffix}" if cleaned else ""
    return imdb_key, title_key
