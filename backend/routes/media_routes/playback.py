"""Signed media URLs, local ABR HLS startup, prewarm, and stream status routes."""

import asyncio
import logging
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request

try:
    from backend.auth import create_signed_media_params, get_current_user
    from backend.database import get_repository
    from backend.drive_stream_cache import drive_stream_accelerator
    from backend.hls_manager import (
        ABR_PROFILES,
        detect_hw_video_encoder,
        is_direct_play_compatible,
        recommended_hls_quality,
    )
    from backend.metadata import probe_video, validate_storage_path, validate_video_id
except ImportError:
    from auth import create_signed_media_params, get_current_user
    from database import get_repository
    from drive_stream_cache import drive_stream_accelerator  # type: ignore
    from hls_manager import (
        ABR_PROFILES,
        detect_hw_video_encoder,
        is_direct_play_compatible,
        recommended_hls_quality,
    )
    from metadata import probe_video, validate_storage_path, validate_video_id

from .file_helpers import MEDIA_EXTENSIONS, _resolve_local_media_path
from .helpers import _dep, _get_cloud_provider, _get_settings, _video_belongs_to_user
from .schemas import LocalHlsStartRequest

logger = logging.getLogger("driveconnector.media")
router = APIRouter()


@router.post("/{video_id}/signed-urls")
async def create_signed_media_urls(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Issue short-lived HMAC-signed URLs for video stream, poster, audio, and subtitles."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    ttl = int(getattr(app_settings, "SIGNED_MEDIA_URL_TTL_SECONDS", 900))
    sig_params = create_signed_media_params(clean_id, current_user["username"], scope="media", ttl_seconds=ttl)
    qs = f"u={sig_params['u']}&exp={sig_params['exp']}&sig={sig_params['sig']}"

    audio_urls: Dict[str, str] = {}
    for track in video.get("audio_tracks") or []:
        idx = track.get("track_index") if track.get("track_index") is not None else track.get("index")
        if idx is not None:
            audio_urls[str(idx)] = f"/api/media/{clean_id}/audio/{idx}?{qs}"

    subtitle_urls: Dict[str, str] = {}
    for sub in video.get("subtitle_tracks") or []:
        idx = sub.get("track_index") if sub.get("track_index") is not None else sub.get("index")
        if idx is not None:
            subtitle_urls[str(idx)] = f"/api/media/{clean_id}/subtitles/{idx}?{qs}"

    local_file = _resolve_local_media_path(video, app_settings)
    return {
        "video_id": clean_id,
        "expires_in": ttl,
        "direct_play_compatible": is_direct_play_compatible(video),
        "recommended_hls_quality": recommended_hls_quality(video),
        "hls_supported": local_file is not None,
        "stream_url": f"/api/media/{clean_id}/stream?{qs}",
        "download_url": f"/api/media/{clean_id}/stream?download=1&{qs}",
        "poster_url": f"/metadata/{clean_id}/poster.jpg?{qs}" if video.get("poster_url") else None,
        "vtt_url": f"/api/media/{clean_id}/thumbnails.vtt?{qs}",
        "audio_urls": audio_urls,
        "subtitle_urls": subtitle_urls,
    }


@router.post("/{video_id}/hls/start")
async def start_local_abr_hls(
    video_id: str,
    request: Request,
    payload: Optional[LocalHlsStartRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Start an adaptive-bitrate fMP4 HLS session in RAM for local video files."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    start_sec = max(0.0, float(payload.start_seconds if payload else 0.0))
    local_path = _resolve_local_media_path(video, app_settings)
    if local_path is None or not local_path.is_file():
        raise HTTPException(status_code=400, detail="Local video file required for HLS quality switching.")

    hls_mgr = getattr(request.app.state, "hls_manager", None)
    if hls_mgr is None:
        raise HTTPException(status_code=503, detail="HLS manager unavailable.")

    detected_codec = str(video.get("codec") or "").strip().lower()
    detected_height = int(video.get("height") or 0)
    if not detected_codec or detected_height <= 0:
        try:
            probe_info = await _dep("probe_video", probe_video)(local_path)
            updates: Dict[str, Any] = {}
            if not detected_codec and probe_info.get("codec"):
                detected_codec = str(probe_info["codec"]).strip().lower()
                updates["codec"] = detected_codec
            if detected_height <= 0 and probe_info.get("height"):
                detected_height = int(probe_info.get("height") or 0)
                updates["height"] = detected_height
            if updates:
                video = {**video, **updates}
                await repo.update_video(clean_id, updates)
        except Exception:
            pass

    req_quality = str(payload.quality if payload and payload.quality else "source").strip().lower()
    if req_quality == "auto":
        quality = recommended_hls_quality(video)
    elif req_quality in ABR_PROFILES:
        quality = req_quality
    else:
        quality = "source"

    session = await hls_mgr.start_session(
        source_url=str(local_path),
        media_key=clean_id,
        start_sec=start_sec,
        known_duration=float(video.get("duration_seconds") or 0.0),
        quality=quality,
        video_codec=detected_codec or "unknown",
        audio_track=payload.audio_track if payload else None,
        owner_username=current_user.get("username"),
    )

    ttl = max(int(getattr(app_settings, "SIGNED_MEDIA_URL_TTL_SECONDS", 900) or 900), 3600)
    hls_sig = create_signed_media_params(
        session.session_id,
        str(current_user.get("username") or getattr(app_settings, "ADMIN_USERNAME", "admin")),
        scope="hls",
        ttl_seconds=ttl,
    )
    hls_qs = f"u={hls_sig['u']}&exp={hls_sig['exp']}&sig={hls_sig['sig']}"

    src_h = int(detected_height or video.get("height") or 0)
    available_qualities = [
        {"id": q_id, "label": "Original (HLS)" if q_id == "source" else str(cfg["label"])}
        for q_id, cfg in ABR_PROFILES.items()
        if q_id == "source" or q_id == "480p" or not cfg.get("height") or src_h <= 0 or src_h >= int(cfg["height"])
    ]

    return {
        "session_id": session.session_id,
        "playlist_url": f"/api/hls/{session.session_id}/playlist.m3u8?{hls_qs}",
        "seek_url": f"/api/hls/{session.session_id}/seek",
        "stop_url": f"/api/hls/{session.session_id}/stop",
        "stream_offset_sec": session.stream_offset_sec,
        "quality": session.quality,
        "audio_track": session.audio_track,
        "direct_play_compatible": is_direct_play_compatible(video),
        "hw_encoder": detect_hw_video_encoder() if session.quality != "source" else "copy",
        "duration_seconds": session.duration_seconds,
        "available_qualities": available_qualities,
    }


@router.post("/{video_id}/prewarm")
async def prewarm_video_startup(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Pre-warm the first 4 MB of a video into OS page cache for sub-second Play startup."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    local_path = _resolve_local_media_path(video, app_settings)
    if local_path is not None:
        def _warm_head() -> int:
            with open(local_path, "rb") as fh:
                return len(fh.read(4 * 1024 * 1024))

        warmed = await asyncio.to_thread(_warm_head)
        return {"warmed": True, "mode": "local", "bytes_warmed": warmed, "video_id": clean_id}

    bytes_warmed = 0
    drive_file_id = video.get("drive_file_id")
    if drive_file_id:
        cloud_owner = (video.get("owner_username") or "").strip() or current_user["username"]
        storage_provider = await _get_cloud_provider(
            request,
            username=cloud_owner,
            account_id=video.get("drive_account_id"),
            account_email=video.get("drive_account_email"),
        )
        if storage_provider is not None:
            try:
                bytes_warmed = await drive_stream_accelerator.prewarm_cloud_file(
                    storage_provider, drive_file_id, video_id=clean_id
                )
            except Exception as exc:
                logger.debug("Cloud prewarm skipped for %s: %s", clean_id, exc)
                bytes_warmed = 0

    return {"warmed": True, "mode": "cloud", "bytes_warmed": bytes_warmed, "video_id": clean_id}


@router.get("/{video_id}/stream-status")
async def get_video_stream_status(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return live Drive fetch throughput and RAM block cache status for the mobile player."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    is_local = False
    if video.get("local_path"):
        try:
            cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
            if cand.is_file():
                is_local = True
        except HTTPException:
            is_local = False
    if not is_local:
        for ext in MEDIA_EXTENSIONS:
            if (app_settings.videos_dir / f"{clean_id}{ext}").is_file():
                is_local = True
                break

    telemetry = drive_stream_accelerator.get_stream_status(clean_id)
    return {
        **telemetry,
        "mode": "local" if is_local else "cloud",
        "file_size_bytes": int(video.get("file_size_bytes") or telemetry.get("total_bytes") or 0),
    }
