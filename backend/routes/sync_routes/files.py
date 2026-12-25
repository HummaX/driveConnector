"""Google Drive File Manager CRUD, direct upload, Range streaming, and thumbnail proxy routes."""

import asyncio
from datetime import datetime
import os
from pathlib import Path
import tempfile
from typing import Any, Dict, Optional
from urllib.parse import quote
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

try:
    from backend.auth import create_signed_media_params, get_current_user, get_current_user_flexible
    from backend.database import VideoModel, get_repository
    import backend.drive_accounts as drive_accounts
    from backend.drive_manager import (
        delete_drive_item,
        fetch_drive_thumbnail,
        get_drive_item_details,
        move_drive_item,
        rename_drive_item,
    )
    from backend.permissions import user_has_permission
    from backend.streaming import UnsatisfiableRange, get_media_mime_type, select_byte_range
    from backend.transfer_jobs import run_download_drive_job
except ImportError:  # pragma: no cover
    from auth import create_signed_media_params, get_current_user, get_current_user_flexible  # type: ignore
    from database import VideoModel, get_repository  # type: ignore
    import drive_accounts  # type: ignore
    from drive_manager import (  # type: ignore
        delete_drive_item,
        fetch_drive_thumbnail,
        get_drive_item_details,
        move_drive_item,
        rename_drive_item,
    )
    from permissions import user_has_permission  # type: ignore
    from streaming import UnsatisfiableRange, get_media_mime_type, select_byte_range  # type: ignore
    from transfer_jobs import run_download_drive_job  # type: ignore

from .helpers import _dep, _get_settings

router = APIRouter()
media_router = APIRouter(prefix="/api/sync", tags=["sync-media"])


class RenameDriveItemRequest(BaseModel):
    name: str


class MoveDriveItemRequest(BaseModel):
    target_folder_id: str = "root"
    source_folder_id: Optional[str] = None


class ImportDriveFileRequest(BaseModel):
    is_hidden: bool = False
    folder_path: str = ""


async def _get_cached_account_provider(request: Request, username: str, account_id: str):
    """Return a reusable pooled GoogleDriveProvider for (username, account_id) to keep streaming fast."""
    cache = getattr(request.app.state, "drive_file_providers", None)
    if cache is None:
        cache = {}
        request.app.state.drive_file_providers = cache
    key = f"{username}:{account_id.strip() or 'primary'}"
    if key in cache:
        return cache[key]
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    acct = await da_mod.get_drive_account(repo, username, account_id)
    provider = da_mod.build_provider_for_account(acct)
    if len(cache) > 24:
        oldest_key = next(iter(cache))
        old_p = cache.pop(oldest_key, None)
        if old_p is not None:
            asyncio.create_task(old_p.close())
    cache[key] = provider
    return provider


def _assert_drive_perm(user: Dict[str, Any]) -> None:
    if not user_has_permission(user, "drive"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Google Drive access required.")


@router.patch("/accounts/{account_id}/files/{file_id}/rename")
async def rename_account_drive_file(
    account_id: str,
    file_id: str,
    payload: RenameDriveItemRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Rename a file or folder inside a connected Google Drive account."""
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        updated = await rename_drive_item(provider, file_id, payload.name)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, PermissionError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # Keep catalog title synchronized if this Drive file was previously cataloged
    try:
        repo = getattr(request.app.state, "repository", None) or get_repository()
        existing = await repo.get_by_drive_id(file_id, owner_username=current_user["username"])
        if existing:
            await repo.update_video(existing["video_id"], {"title": Path(updated["name"]).stem or updated["name"]})
    except Exception:
        pass
    return updated


@router.post("/accounts/{account_id}/files/{file_id}/move")
async def move_account_drive_file(
    account_id: str,
    file_id: str,
    payload: MoveDriveItemRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Move a file or folder to another folder inside the same Google Drive account."""
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        return await move_drive_item(
            provider,
            file_id,
            target_folder_id=payload.target_folder_id or "root",
            source_folder_id=payload.source_folder_id,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, PermissionError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/accounts/{account_id}/files/{file_id}")
async def delete_account_drive_file(
    account_id: str,
    file_id: str,
    request: Request,
    permanent: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Trash (or permanently delete) a file or folder inside a connected Google Drive account."""
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        result = await delete_drive_item(provider, file_id, permanent=permanent)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, PermissionError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # Remove stale REMOTE_ONLY catalog copy if present
    try:
        repo = getattr(request.app.state, "repository", None) or get_repository()
        existing = await repo.get_by_drive_id(file_id, owner_username=current_user["username"])
        if existing and existing.get("status") == "REMOTE_ONLY":
            await repo.delete_video(existing["video_id"])
    except Exception:
        pass
    return result


@router.post("/accounts/{account_id}/upload")
async def upload_file_direct_to_drive(
    account_id: str,
    request: Request,
    file: UploadFile = File(...),
    parent_id: str = Form("root"),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Upload a file directly from the user's device into a specific Google Drive folder."""
    raw_name = Path(file.filename or "upload.bin").name
    clean_parent = (parent_id or "root").strip() or "root"
    folder_arg = None if clean_parent.lower() == "root" else clean_parent
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    tmp_fd, tmp_name = tempfile.mkstemp(prefix="lumio_drive_up_", suffix=Path(raw_name).suffix)
    os.close(tmp_fd)
    tmp_path = Path(tmp_name)
    try:
        fh = await asyncio.to_thread(open, tmp_path, "wb")
        try:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                await asyncio.to_thread(fh.write, chunk)
        finally:
            await asyncio.to_thread(fh.close)

        uploaded = await provider.upload_file(
            tmp_path,
            filename=raw_name,
            folder_id=folder_arg,
            mime_type=file.content_type or get_media_mime_type(raw_name),
        )
        return {
            "uploaded": True,
            "id": str(uploaded.get("id") or ""),
            "name": str(uploaded.get("name") or raw_name),
            "size": int(uploaded.get("size") or tmp_path.stat().st_size),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Drive upload failed: {exc}") from exc
    finally:
        tmp_path.unlink(missing_ok=True)


@router.get("/accounts/{account_id}/files/{file_id}/signed-urls")
async def create_signed_drive_file_urls(
    account_id: str,
    file_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Issue short-lived signed stream, download, and thumbnail URLs for a Google Drive file."""
    app_settings = _get_settings(request)
    ttl = int(getattr(app_settings, "SIGNED_MEDIA_URL_TTL_SECONDS", 900))
    sig = create_signed_media_params(file_id, current_user["username"], scope="media", ttl_seconds=max(ttl, 3600))
    qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
    aid = quote(account_id, safe="")
    fid = quote(file_id, safe="")
    return {
        "file_id": file_id,
        "account_id": account_id,
        "stream_url": f"/api/sync/accounts/{aid}/files/{fid}/stream?{qs}",
        "download_url": f"/api/sync/accounts/{aid}/files/{fid}/stream?download=1&{qs}",
        "thumbnail_url": f"/api/sync/accounts/{aid}/files/{fid}/thumbnail?{qs}",
    }


@router.post("/accounts/{account_id}/files/{file_id}/import-to-server")
async def import_drive_file_to_server(
    account_id: str,
    file_id: str,
    request: Request,
    payload: Optional[ImportDriveFileRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Import/download a Google Drive video onto VPS local storage so it appears in Library or Vault."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    username = current_user["username"]
    is_hidden = bool(payload.is_hidden) if payload else False
    if is_hidden and not user_has_permission(current_user, "vault"):
        raise HTTPException(status_code=403, detail="Private Vault access required.")

    try:
        provider = await _get_cached_account_provider(request, username, account_id)
        meta = await get_drive_item_details(provider, file_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if meta.get("is_folder"):
        raise HTTPException(status_code=400, detail="Select a video file to import to server.")

    raw_name = str(meta.get("name") or file_id)
    ext = Path(raw_name).suffix.lower() or ".mp4"
    video_id = str(uuid.uuid4())
    dest_path = app_settings.videos_dir / f"{video_id}{ext}"

    doc = VideoModel(
        video_id=video_id,
        title=Path(raw_name).stem or raw_name,
        source="LOCAL",
        drive_file_id=file_id,
        drive_account_id=account_id,
        file_size_bytes=int(meta.get("size") or 0),
        status="DOWNLOADING",
        owner_username=username,
        is_hidden=is_hidden,
        folder_path=(payload.folder_path.strip() if payload and payload.folder_path else ""),
    ).model_dump()
    created = await repo.create_video(doc)

    broker = getattr(request.app.state, "transfer_broker", None)
    transfers = getattr(request.app.state, "transfers", None)
    if transfers is None:
        transfers = {}
        request.app.state.transfers = transfers
    transfers[video_id] = {
        "video_id": video_id,
        "owner_username": username,
        "title": doc["title"],
        "source": "GDRIVE",
        "is_hidden": is_hidden,
        "status": "DOWNLOADING",
        "stage": "Importing from Google Drive",
        "downloaded_bytes": 0,
        "total_bytes": int(meta.get("size") or 0),
        "percentage": 0.0,
        "updated_at": datetime.utcnow().isoformat(),
    }
    job_payload = {
        "video_id": video_id,
        "owner_username": username,
        "drive_file_id": file_id,
        "drive_account_id": account_id,
        "dest_path": str(dest_path),
        "title": doc["title"],
        "file_size_bytes": int(meta.get("size") or 0),
    }
    if broker is not None:
        await broker.set_transfer(video_id, transfers[video_id])
        await broker.enqueue_job(
            "download_drive",
            job_payload,
            local_runner=lambda: run_download_drive_job(
                repo, app_settings, broker, job_payload, provider_override=provider
            ),
        )
    else:
        asyncio.create_task(
            run_download_drive_job(repo, app_settings, None, job_payload, provider_override=provider)
        )
    return {"status": "queued", "video": created}


@media_router.api_route("/accounts/{account_id}/files/{file_id}/stream", methods=["GET", "HEAD"])
async def stream_drive_file_direct(
    account_id: str,
    file_id: str,
    request: Request,
    download: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Directly stream any Google Drive file with HTTP 206 Range support for Web & Mobile players."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        meta = await get_drive_item_details(provider, file_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    file_size = int(meta.get("size") or 0)
    if file_size <= 0:
        raise HTTPException(status_code=404, detail="File has no streamable content.")
    filename = str(meta.get("name") or f"{file_id}.mp4")
    mime_type = str(meta.get("mime_type") or "") or get_media_mime_type(filename)
    if mime_type == "application/octet-stream":
        mime_type = get_media_mime_type(filename)

    range_header = request.headers.get("range")
    start, end = 0, file_size - 1
    status_code = 200
    if range_header:
        try:
            parsed = select_byte_range(range_header, file_size, max_range=16 * 1024 * 1024)
        except UnsatisfiableRange:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{file_size}"})
        if parsed is not None:
            start, end = parsed
            status_code = 206

    content_len = (end - start) + 1
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(content_len),
        "Content-Type": mime_type,
        "Cache-Control": "private, max-age=600",
    }
    if status_code == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
    if download:
        safe_ascii = "".join(c if 32 <= ord(c) < 127 and c not in '"\\' else "_" for c in filename)
        headers["Content-Disposition"] = f"attachment; filename=\"{safe_ascii}\"; filename*=UTF-8''{quote(filename)}"

    if request.method == "HEAD":
        return Response(status_code=status_code, headers=headers)

    async def _iter_bytes():
        async for chunk in provider.read_range(file_id, start, end, chunk_size=256 * 1024):
            yield chunk

    return StreamingResponse(_iter_bytes(), status_code=status_code, headers=headers, media_type=mime_type)


@media_router.get("/accounts/{account_id}/files/{file_id}/thumbnail")
async def get_drive_file_thumbnail(
    account_id: str,
    file_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Proxy a Google Drive file's thumbnail image with private browser/app caching."""
    _assert_drive_perm(current_user)
    try:
        provider = await _get_cached_account_provider(request, current_user["username"], account_id)
        result = await fetch_drive_thumbnail(provider, file_id)
    except Exception:
        result = None
    if not result:
        raise HTTPException(status_code=404, detail="Thumbnail unavailable")
    content, ctype = result
    return Response(
        content=content,
        media_type=ctype,
        headers={"Cache-Control": "private, max-age=3600"},
    )
