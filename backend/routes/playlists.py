"""Custom playlists routes."""

from datetime import datetime
from typing import Any, Dict, List, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
except ImportError:
    from auth import get_current_user
    from database import get_repository

router = APIRouter(
    prefix="/api",
    tags=["playlists"],
    dependencies=[Depends(get_current_user)],
)


class CreatePlaylistRequest(BaseModel):
    name: str
    video_ids: Optional[List[str]] = None


class PlaylistItemsRequest(BaseModel):
    video_ids: List[str]
    mode: str = "add"  # "add" or "remove"


async def _load_playlists(repo: Any, username: Optional[str] = None) -> List[Dict[str, Any]]:
    if username:
        doc = await repo.get_setting(f"playlists:{username}")
        if doc is None:
            doc = await repo.get_setting("playlists") if username == "admin" else None
    else:
        doc = await repo.get_setting("playlists")
    if not doc:
        return []
    items = doc.get("items")
    return list(items) if isinstance(items, list) else []


async def _save_playlists(repo: Any, items: List[Dict[str, Any]], username: Optional[str] = None) -> List[Dict[str, Any]]:
    key = f"playlists:{username}" if username else "playlists"
    await repo.save_setting(key, {"items": items})
    return items


@router.get("/playlists")
async def list_playlists(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """List all custom media playlists for the current user."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return {"playlists": await _load_playlists(repo, username=current_user["username"])}


@router.post("/playlists")
async def create_playlist(
    payload: CreatePlaylistRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Create a new custom playlist for the current user."""
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Playlist name cannot be empty.")

    username = current_user["username"]
    repo = getattr(request.app.state, "repository", None) or get_repository()
    items = await _load_playlists(repo, username=username)
    dedup_ids = list(dict.fromkeys(payload.video_ids or []))
    new_pl = {
        "playlist_id": str(uuid.uuid4()),
        "name": name,
        "video_ids": dedup_ids,
        "created_at": datetime.utcnow().isoformat(),
    }
    items.append(new_pl)
    await _save_playlists(repo, items, username=username)
    return new_pl


@router.delete("/playlists/{playlist_id}")
async def delete_playlist(
    playlist_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Delete an existing playlist."""
    username = current_user["username"]
    repo = getattr(request.app.state, "repository", None) or get_repository()
    items = await _load_playlists(repo, username=username)
    filtered = [p for p in items if p.get("playlist_id") != playlist_id]
    if len(filtered) == len(items):
        raise HTTPException(status_code=404, detail="Playlist not found.")
    await _save_playlists(repo, filtered, username=username)
    return {"deleted": True, "playlist_id": playlist_id}


@router.post("/playlists/{playlist_id}/items")
async def update_playlist_items(
    playlist_id: str,
    payload: PlaylistItemsRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Add or remove videos from a custom playlist."""
    if payload.mode not in ("add", "remove"):
        raise HTTPException(status_code=400, detail="mode must be 'add' or 'remove'.")

    username = current_user["username"]
    repo = getattr(request.app.state, "repository", None) or get_repository()
    items = await _load_playlists(repo, username=username)
    target = next((p for p in items if p.get("playlist_id") == playlist_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Playlist not found.")

    current = list(target.get("video_ids") or [])
    if payload.mode == "add":
        for vid in payload.video_ids:
            if vid not in current:
                current.append(vid)
    else:
        remove_set = set(payload.video_ids)
        current = [vid for vid in current if vid not in remove_set]

    target["video_ids"] = current
    await _save_playlists(repo, items, username=username)
    return target
