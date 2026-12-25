"""Animated WebP scrub sprite queue and asset serving routes."""

from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse

try:
    from backend.auth import get_current_user, get_current_user_flexible
    from backend.sprite_worker import validate_media_key
except ImportError:
    from auth import get_current_user, get_current_user_flexible
    from sprite_worker import validate_media_key

from .helpers import _assert_sprite_owner, _get_sprite_queue, _require_vpn_connected, _resolve_media_source
from .schemas import SpriteEnqueueRequest

router = APIRouter()


@router.post("/api/sprites/enqueue")
async def enqueue_animated_sprites(
    payload: SpriteEnqueueRequest,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Queue background 1fps WebP sprite generation (deduplicated, max 2 concurrent)."""
    if payload.infohash:
        from backend.auth import user_has_permission

        if not user_has_permission(_user, "discover"):
            raise HTTPException(status_code=403, detail="Discover access required.")
        await _require_vpn_connected(request)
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
        headers={"Cache-Control": "private, max-age=86400"},
    )
