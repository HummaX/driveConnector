"""WebVTT sprite sheets, thumbnail cues, and embedded subtitle streaming routes."""

import asyncio
import logging
from pathlib import Path
import re
from typing import Any, Dict, Optional, Set

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse, Response as PlainResponse

try:
    from backend.auth import get_current_user_flexible
    from backend.database import get_repository
    from backend.metadata import generate_vtt_sprites, probe_video, resolve_metadata_asset, validate_storage_path, validate_video_id
except ImportError:
    from auth import get_current_user_flexible
    from database import get_repository
    from metadata import generate_vtt_sprites, probe_video, resolve_metadata_asset, validate_storage_path, validate_video_id

from .helpers import _dep, _get_settings, _is_admin_user, _video_belongs_to_user

logger = logging.getLogger("driveconnector.media")
router = APIRouter()

_SPRITE_GEN_INFLIGHT: Set[str] = set()


@router.get("/{video_id}/thumbnails.vtt")
async def get_thumbnails_vtt(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Serve WebVTT seekbar scrub cues (generating sprites on-demand when needed)."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id) if repo is not None else None
    if video is not None and not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")
    if video is None and not getattr(app_settings, "DISABLE_AUTH", False) and not _is_admin_user(current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    vtt_path = resolve_metadata_asset(clean_id, "thumbnails.vtt", storage_dir=app_settings.storage_dir)
    sprites_path = resolve_metadata_asset(clean_id, "sprites.jpg", storage_dir=app_settings.storage_dir)
    if not vtt_path.is_file() or not sprites_path.is_file() or sprites_path.stat().st_size == 0:
        if clean_id not in _SPRITE_GEN_INFLIGHT:
            if video is None and repo is not None:
                video = await repo.get_by_id(clean_id)
            raw_local = video.get("local_path") if isinstance(video, dict) else None
            local_file: Optional[Path] = None
            if raw_local:
                try:
                    cand = validate_storage_path(str(raw_local), storage_dir=app_settings.storage_dir)
                    if cand.is_file() and cand.stat().st_size > 0:
                        local_file = cand
                except Exception:
                    local_file = None

            if video and local_file is not None:
                _SPRITE_GEN_INFLIGHT.add(clean_id)
                initial_dur = float(video.get("duration_seconds") or 0.0)

                async def _build_sprites_bg(
                    vid: str = clean_id,
                    src_file: Path = local_file,
                    dur_hint: float = initial_dur,
                ) -> None:
                    try:
                        meta_dir = app_settings.metadata_dir / vid
                        meta_dir.mkdir(parents=True, exist_ok=True)
                        dur = dur_hint
                        if dur <= 0:
                            info = await _dep("probe_video", probe_video)(src_file)
                            dur = float(info.get("duration") or 0.0)
                        if dur > 0:
                            ok, _, _ = await _dep("generate_vtt_sprites", generate_vtt_sprites)(
                                src_file, meta_dir, vid, dur
                            )
                            if ok:
                                await repo.update_video(
                                    vid,
                                    {
                                        "vtt_url": f"/api/media/{vid}/thumbnails.vtt",
                                        "duration_seconds": dur,
                                    },
                                )
                    except Exception as exc:
                        logger.debug("On-demand sprite generation skipped for %s: %s", vid, exc)
                    finally:
                        _SPRITE_GEN_INFLIGHT.discard(vid)

                asyncio.create_task(_build_sprites_bg())

        return PlainResponse(
            "WEBVTT\n",
            media_type="text/vtt",
            headers={"X-Sprites-Status": "generating" if clean_id in _SPRITE_GEN_INFLIGHT else "unavailable"},
        )
    content = await asyncio.to_thread(vtt_path.read_text, encoding="utf-8")
    # Forward ONLY explicit scoped signed-URL parameters; never echo raw ?token= JWTs
    signed_parts = []
    for k in ("u", "exp", "sig"):
        v = request.query_params.get(k)
        if v:
            from urllib.parse import quote as _q
            signed_parts.append(f"{k}={_q(v, safe='')}")
    raw_qs = f"?{'&'.join(signed_parts)}" if signed_parts else ""
    target_sprite_url = f"/api/media/{clean_id}/sprites.jpg{raw_qs}"
    content = re.sub(
        r"^(?:sprites\.jpg|/metadata/[^/#\s]+/sprites\.jpg|/api/media/[^/#\s]+/sprites\.jpg)(#xywh=.*)$",
        lambda m: f"{target_sprite_url}{m.group(1)}",
        content,
        flags=re.MULTILINE,
    )
    return PlainResponse(content, media_type="text/vtt")


@router.api_route("/{video_id}/subtitles/{track_index}", methods=["GET", "HEAD"])
async def stream_subtitle_track(
    video_id: str,
    track_index: int,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Serve an extracted embedded subtitle track as WebVTT."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    if track_index < 0:
        raise HTTPException(status_code=400, detail="Invalid subtitle track index")

    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id) if repo is not None else None
    if video is not None and not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")
    if video is None and not getattr(app_settings, "DISABLE_AUTH", False) and not _is_admin_user(current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    sub_path = resolve_metadata_asset(
        clean_id, f"sub_track_{track_index}.vtt", storage_dir=app_settings.storage_dir
    )
    if not sub_path.is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Subtitle track {track_index} for video '{clean_id}' not found.",
        )

    if request.method == "HEAD":
        return PlainResponse(
            content=b"",
            status_code=200,
            headers={"Content-Type": "text/vtt", "Content-Length": str(sub_path.stat().st_size)},
        )
    content = await asyncio.to_thread(sub_path.read_text, encoding="utf-8")
    return PlainResponse(content, media_type="text/vtt")


@router.get("/{video_id}/sprites.jpg")
async def get_sprites_image(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Serve seekbar sprite sheet image."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id) if repo is not None else None
    if video is not None and not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")
    if video is None and not getattr(app_settings, "DISABLE_AUTH", False) and not _is_admin_user(current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    sprites_path = resolve_metadata_asset(clean_id, "sprites.jpg", storage_dir=app_settings.storage_dir)
    if not sprites_path.is_file():
        raise HTTPException(status_code=404, detail="Sprites not found")
    return FileResponse(sprites_path, media_type="image/jpeg")
