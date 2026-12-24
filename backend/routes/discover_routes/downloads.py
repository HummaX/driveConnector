"""Discover single-release and full-season download endpoints."""

import asyncio
from datetime import datetime, timezone
import hashlib
import re
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Request

try:
    from backend.auth import get_current_user
    from backend.database import VideoModel, get_repository
    from backend.hls_manager import validate_infohash
    from backend.media_enrichment import detect_provider_from_filename, normalize_streaming_provider
    from backend.torrent_client import (
        add_magnet,
        apply_torrent_speed_preferences,
        build_magnet_uri,
        effective_torrent_client_url,
        get_torrents,
        is_torrent_client_available,
        normalize_torrent_transfer,
        prioritize_torrent_files,
        resume_torrent,
    )
except ImportError:
    from auth import get_current_user
    from database import VideoModel, get_repository
    from hls_manager import validate_infohash
    from media_enrichment import detect_provider_from_filename, normalize_streaming_provider  # type: ignore
    from torrent_client import (
        add_magnet,
        apply_torrent_speed_preferences,
        build_magnet_uri,
        effective_torrent_client_url,
        get_torrents,
        is_torrent_client_available,
        normalize_torrent_transfer,
        prioritize_torrent_files,
        resume_torrent,
    )

from .downloads_direct import _find_existing_or_duplicate, _spawn_stream_engine_download
from .helpers import _dep, _effective_stream_engine_url, _get_settings, _get_transfers, _require_vpn_connected
from .schemas import DEFAULT_PUBLIC_TRACKERS, DiscoverDownloadRequest
from .torrent_paths import _active_torrent_siblings
from .torrent_watcher import _spawn_torrent_watcher

router = APIRouter()
_EPISODE_TAG_RE = re.compile(r"\bS(\d{1,2})\s*E(\d{1,3})\b", re.IGNORECASE)


@router.post("/api/discover/download")
async def download_discover_stream(
    payload: DiscoverDownloadRequest,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Download a selected release through VPN into local storage."""
    try:
        from backend.permissions import user_has_permission as _has_feat
    except ImportError:
        from permissions import user_has_permission as _has_feat
    if not _has_feat(_user, "downloads"):
        raise HTTPException(status_code=403, detail="Your account does not have Download access.")
    await _require_vpn_connected(request)
    clean_hash = validate_infohash(payload.infohash)
    if payload.file_idx < 0:
        raise HTTPException(status_code=400, detail="file_idx must be non-negative.")

    try:
        from backend.routes.media import _ensure_ssd_reserve_available
    except ImportError:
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
    title = (payload.title or f"Media · {clean_hash[:10]}").strip()

    early = await _find_existing_or_duplicate(
        repo=repo,
        app_settings=app_settings,
        transfers=transfers,
        user=_user,
        owner_name=owner_name,
        video_id=video_id,
        existing=existing,
        payload=payload,
        title=title,
    )
    if early is not None:
        return early

    engine_base = _dep("_effective_stream_engine_url", _effective_stream_engine_url)(app_settings)
    torrent_url = effective_torrent_client_url(app_settings)
    avail_fn = _dep("is_torrent_client_available", is_torrent_client_available)
    use_torrent_client = bool(torrent_url and await avail_fn(torrent_url))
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
        await _dep("apply_torrent_speed_preferences", apply_torrent_speed_preferences)(torrent_url)
        torrents_fn = _dep("get_torrents", get_torrents)
        add_fn = _dep("add_magnet", add_magnet)
        existing_torrents = [
            it
            for it in await torrents_fn(torrent_url, hashes=clean_hash)
            if str(it.get("hash") or "").strip().lower() == clean_hash.lower()
        ]
        if existing_torrents:
            existing_save_path = str(existing_torrents[0].get("save_path") or torrent_save_path).strip()
            transfers[video_id]["save_path"] = existing_save_path
            wanted_indices = sorted(
                {int(tr.get("file_idx") or 0) for tr in _active_torrent_siblings(transfers, clean_hash)}
            ) or [file_idx]
            await _dep("prioritize_torrent_files", prioritize_torrent_files)(torrent_url, clean_hash, wanted_indices)
            if normalize_torrent_transfer(existing_torrents[0])["is_paused"]:
                await _dep("resume_torrent", resume_torrent)(torrent_url, clean_hash)
            added = True
        else:
            (app_settings.videos_dir / video_id).mkdir(parents=True, exist_ok=True)
            transfers[video_id]["save_path"] = torrent_save_path
            added = await add_fn(torrent_url, source_url, save_path=torrent_save_path, tag=video_id, category="driveconnector")
            if not added:
                await asyncio.sleep(1.0)
                retry_existing = [
                    it
                    for it in await torrents_fn(torrent_url, hashes=clean_hash)
                    if str(it.get("hash") or "").strip().lower() == clean_hash.lower()
                ]
                if retry_existing:
                    transfers[video_id]["save_path"] = str(retry_existing[0].get("save_path") or torrent_save_path).strip()
                    added = True
                else:
                    added = await add_fn(torrent_url, source_url, save_path=torrent_save_path, tag=video_id, category="driveconnector")
        if added:
            _dep("_spawn_torrent_watcher", _spawn_torrent_watcher)(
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
        transfers[video_id]["engine"] = "stream_engine"
        source_url = f"{engine_base}/{clean_hash}/{file_idx}"

    _spawn_stream_engine_download(
        request=request,
        repo=repo,
        app_settings=app_settings,
        transfers=transfers,
        video_id=video_id,
        clean_hash=clean_hash,
        engine_base=engine_base,
        source_url=source_url,
        torrent_url=torrent_url,
        payload=payload,
        title=title,
    )
    return {
        "status": "queued",
        "engine": "stream_engine",
        "already_ready": False,
        "already_queued": False,
        "message": "Added to downloads — will be ready once finished.",
        "video": created,
        "transfer": transfers[video_id],
    }
