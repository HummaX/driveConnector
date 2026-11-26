"""Media catalog CRUD, local scanning, URL/Drive ingestion, and RFC 9110 Range streaming routes."""

import asyncio
from datetime import datetime
import logging
import math
import os
from pathlib import Path
import shutil
from typing import Any, AsyncIterator, Dict, List, Optional
from urllib.parse import unquote, urljoin, urlparse
import uuid

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse, Response as PlainResponse, StreamingResponse
import httpx
from pydantic import BaseModel

try:
    from backend.config import settings as global_settings
    from backend.database import VideoModel, get_repository
    from backend.downloader import get_media_extension, validate_external_url
    import backend.drive_catalog as drive_catalog
    from backend.metadata import (
        generate_hover_preview,
        generate_poster,
        generate_vtt_sprites,
        probe_video,
        resolve_metadata_asset,
        validate_storage_path,
        validate_video_id,
    )
    from backend.providers.gdrive import GoogleDriveProvider
    from backend.providers.local import LocalFileSystemProvider
    from backend.streaming import (
        STREAM_BURST_CHUNK_SIZE_BYTES,
        STREAM_CHUNK_SIZE_BYTES,
        UnsatisfiableRange,
        format_content_range,
        get_media_mime_type,
        select_byte_range,
    )
except ImportError:
    from config import settings as global_settings
    from database import VideoModel, get_repository
    from downloader import get_media_extension, validate_external_url
    import drive_catalog
    from metadata import (
        generate_hover_preview,
        generate_poster,
        generate_vtt_sprites,
        probe_video,
        resolve_metadata_asset,
        validate_storage_path,
        validate_video_id,
    )
    from providers.gdrive import GoogleDriveProvider
    from providers.local import LocalFileSystemProvider
    from streaming import (
        STREAM_BURST_CHUNK_SIZE_BYTES,
        STREAM_CHUNK_SIZE_BYTES,
        UnsatisfiableRange,
        format_content_range,
        get_media_mime_type,
        select_byte_range,
    )

logger = logging.getLogger("driveconnector.media")

router = APIRouter(prefix="/api/media", tags=["media"])

MEDIA_EXTENSIONS = {".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".ts"}


class IngestUrlRequest(BaseModel):
    url: str
    title: Optional[str] = None


class WatchProgressRequest(BaseModel):
    position_seconds: float
    duration_seconds: Optional[float] = None
    watched: Optional[bool] = None


def _get_settings(request: Request):
    return getattr(request.app.state, "settings", None) or global_settings


def _get_transfers(request: Request) -> Dict[str, Dict[str, Any]]:
    transfers = getattr(request.app.state, "transfers", None)
    if transfers is None:
        transfers = {}
        request.app.state.transfers = transfers
    return transfers


async def _get_cloud_provider(request: Request):
    """Resolve active cloud StorageProvider (preserving test mocks when injected)."""
    injected = getattr(request.app.state, "storage_provider", None)
    if injected is not None and not isinstance(injected, LocalFileSystemProvider):
        return injected

    cached = getattr(request.app.state, "cloud_provider", None)
    if cached is not None:
        return cached

    drive_client = getattr(request.app.state, "drive_client", None)
    cfg = await drive_catalog.get_drive_config()
    app_settings = _get_settings(request)

    api_key = (cfg.get("api_key") or app_settings.GOOGLE_API_KEY or "").strip() or None
    sa_json = cfg.get("service_account_json") or None
    oauth_token = cfg.get("oauth_token") or None

    cred_path = Path(app_settings.GOOGLE_CREDENTIALS_FILE)
    credentials_file = cred_path if cred_path.is_file() else None
    token_path = Path(app_settings.GOOGLE_TOKEN_FILE)
    if not oauth_token and token_path.is_file():
        try:
            oauth_token = token_path.read_text(encoding="utf-8")
        except Exception:
            pass

    if drive_client is None and not (api_key or sa_json or oauth_token or credentials_file):
        return None

    provider = GoogleDriveProvider(
        api_key=api_key,
        credentials_json=sa_json,
        credentials_file=credentials_file,
        oauth_token=oauth_token,
        drive_service=drive_client,
    )
    request.app.state.cloud_provider = provider
    return provider


async def _async_file_reader(
    file_path: Path, start: int = 0, length: Optional[int] = None
) -> AsyncIterator[bytes]:
    """Stream local file bytes without blocking the asyncio event loop."""

    def _open_file():
        f = open(file_path, "rb")
        if start > 0:
            f.seek(start)
        return f

    f = await asyncio.to_thread(_open_file)
    bytes_sent = 0
    try:
        while length is None or bytes_sent < length:
            to_read = (
                STREAM_CHUNK_SIZE_BYTES
                if length is None
                else min(STREAM_CHUNK_SIZE_BYTES, length - bytes_sent)
            )
            chunk = await asyncio.to_thread(f.read, to_read)
            if not chunk:
                break
            bytes_sent += len(chunk)
            yield chunk
    finally:
        await asyncio.to_thread(f.close)


async def _extract_and_save_metadata(
    repo: Any, app_settings: Any, video_id: str, file_path: Path
) -> None:
    """Probe local media and generate poster, hover preview, and WebVTT sprites."""
    try:
        info = await probe_video(file_path)
        duration = float(info.get("duration") or 0.0)
        meta_dir = app_settings.metadata_dir / video_id
        meta_dir.mkdir(parents=True, exist_ok=True)

        updates: Dict[str, Any] = {
            "duration_seconds": duration,
            "audio_tracks": info.get("audio_tracks", []),
            "subtitle_tracks": info.get("subtitle_tracks", []),
        }

        poster_path = meta_dir / "poster.jpg"
        if not poster_path.exists():
            offset = min(5.0, max(1.0, duration * 0.1)) if duration > 2 else 0.5
            if await generate_poster(file_path, poster_path, offset_seconds=offset):
                updates["poster_url"] = f"/metadata/{video_id}/poster.jpg"
        else:
            updates["poster_url"] = f"/metadata/{video_id}/poster.jpg"

        preview_path = meta_dir / "preview.mp4"
        if duration >= 5 and await generate_hover_preview(file_path, preview_path, duration):
            updates["preview_url"] = f"/metadata/{video_id}/preview.mp4"

        if duration > 0:
            ok, _, _ = await generate_vtt_sprites(file_path, meta_dir, video_id, duration)
            if ok:
                updates["vtt_url"] = f"/api/media/{video_id}/thumbnails.vtt"

        await repo.update_video(video_id, updates)
    except Exception as exc:
        logger.warning("Metadata generation warning for %s: %s", video_id, exc)


@router.get("")
async def list_media(
    request: Request,
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
) -> Dict[str, Any]:
    """List cataloged media items with pagination, status filtering, and search."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    skip = (page - 1) * limit
    items, total = await repo.list_videos(skip=skip, limit=limit, status=status, search=search)
    total_pages = math.ceil(total / limit) if total > 0 else 1

    return {
        "items": items,
        "page": page,
        "limit": limit,
        "total": total,
        "total_pages": total_pages,
    }


@router.post("/scan-local")
async def scan_local_media(request: Request) -> Dict[str, Any]:
    """Scan local videos directory and catalog any unregistered media files."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    videos_dir = app_settings.videos_dir

    existing_items, _ = await repo.list_videos(skip=0, limit=5000)
    known_paths = {
        os.path.realpath(item["local_path"])
        for item in existing_items
        if item.get("local_path")
    }

    def _find_files() -> List[Path]:
        if not videos_dir.exists():
            return []
        found = []
        for entry in videos_dir.iterdir():
            if entry.is_file() and entry.suffix.lower() in MEDIA_EXTENSIONS:
                found.append(entry)
        return sorted(found, key=lambda p: p.name.lower())

    disk_files = await asyncio.to_thread(_find_files)
    added_items: List[Dict[str, Any]] = []

    for fpath in disk_files:
        real_f = os.path.realpath(str(fpath))
        if real_f in known_paths:
            continue

        stat = await asyncio.to_thread(fpath.stat)
        vid_id = str(uuid.uuid4())
        new_doc = VideoModel(
            video_id=vid_id,
            title=fpath.stem,
            source="LOCAL",
            local_path=str(fpath),
            file_size_bytes=stat.st_size,
            status="LOCAL_READY",
        ).model_dump()
        created = await repo.create_video(new_doc)
        added_items.append(created)
        asyncio.create_task(_extract_and_save_metadata(repo, app_settings, vid_id, fpath))

    return {
        "scanned": len(disk_files),
        "added": len(added_items),
        "items": added_items,
    }


@router.post("/ingest-url")
async def ingest_external_url(
    payload: IngestUrlRequest,
    request: Request,
) -> Dict[str, Any]:
    """Validate and download a direct media URL safely with redirect SSRF checks."""
    url = payload.url.strip()
    try:
        await asyncio.to_thread(validate_external_url, url)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    transfers = _get_transfers(request)

    parsed_path = urlparse(url).path
    raw_name = unquote(parsed_path.split("/")[-1]) if parsed_path else ""
    title = (payload.title or (Path(raw_name).stem if raw_name else "") or "External Video").strip()
    ext = get_media_extension(url)
    video_id = str(uuid.uuid4())

    doc = VideoModel(
        video_id=video_id,
        title=title,
        source="URL",
        url=url,
        file_size_bytes=0,
        status="DOWNLOADING",
    ).model_dump()
    created = await repo.create_video(doc)

    transfers[video_id] = {
        "video_id": video_id,
        "title": title,
        "source": "URL",
        "status": "DOWNLOADING",
        "downloaded_bytes": 0,
        "total_bytes": 0,
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    async def _run_url_download():
        dest_path = app_settings.videos_dir / f"{video_id}{ext}"
        part_path = app_settings.videos_dir / f"{video_id}.{uuid.uuid4().hex}.part"
        try:
            current_url = url
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(30.0, read=120.0),
                follow_redirects=False,
            ) as client:
                for _hop in range(5):
                    await asyncio.to_thread(validate_external_url, current_url)
                    req = client.build_request("GET", current_url)
                    resp = await client.send(req, stream=True)
                    if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get("location"):
                        next_url = urljoin(current_url, resp.headers["location"])
                        await resp.aclose()
                        current_url = next_url
                        continue

                    try:
                        if resp.status_code not in (200, 206):
                            raise RuntimeError(f"Upstream returned HTTP {resp.status_code}")

                        total_bytes = int(resp.headers.get("content-length") or 0)
                        downloaded = 0

                        def _open_part():
                            part_path.parent.mkdir(parents=True, exist_ok=True)
                            return open(part_path, "wb")

                        fh = await asyncio.to_thread(_open_part)
                        try:
                            async for chunk in resp.aiter_bytes(chunk_size=1024 * 1024):
                                await asyncio.to_thread(fh.write, chunk)
                                downloaded += len(chunk)
                                pct = round((downloaded / total_bytes) * 100, 1) if total_bytes > 0 else 0.0
                                transfers[video_id].update({
                                    "downloaded_bytes": downloaded,
                                    "total_bytes": total_bytes,
                                    "percentage": min(100.0, pct),
                                    "updated_at": datetime.utcnow().isoformat(),
                                })
                        finally:
                            await asyncio.to_thread(fh.close)
                    finally:
                        await resp.aclose()
                    break
                else:
                    raise RuntimeError("Too many redirects while fetching external URL.")

            await asyncio.to_thread(os.replace, str(part_path), str(dest_path))
            final_size = dest_path.stat().st_size
            await repo.update_video(
                video_id,
                {
                    "status": "PROCESSING",
                    "local_path": str(dest_path),
                    "file_size_bytes": final_size,
                },
            )
            transfers[video_id].update({
                "status": "PROCESSING",
                "downloaded_bytes": final_size,
                "total_bytes": final_size,
                "percentage": 100.0,
            })
            await _extract_and_save_metadata(repo, app_settings, video_id, dest_path)
            await repo.update_video(video_id, {"status": "LOCAL_READY"})
            transfers[video_id]["status"] = "LOCAL_READY"
        except Exception as exc:
            logger.error("External URL download failed for %s: %s", video_id, exc)
            if part_path.exists():
                try:
                    part_path.unlink()
                except Exception:
                    pass
            await repo.update_video(video_id, {"status": "FAILED"})
            transfers[video_id].update({
                "status": "FAILED",
                "error": str(exc),
                "updated_at": datetime.utcnow().isoformat(),
            })

    asyncio.create_task(_run_url_download())
    return {"status": "queued", "video": created}


@router.get("/transfers/active")
async def get_active_transfers(request: Request) -> Dict[str, Any]:
    """Return active and recent media ingestion/download transfers."""
    transfers = _get_transfers(request)
    return {"transfers": list(transfers.values())}


@router.get("/{video_id}")
async def get_media_detail(video_id: str, request: Request) -> Dict[str, Any]:
    """Retrieve detailed metadata for a single video item."""
    clean_id = validate_video_id(video_id)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Media item with ID '{clean_id}' was not found.",
        )
    return item


@router.delete("/{video_id}")
async def delete_media_item(video_id: str, request: Request) -> Dict[str, Any]:
    """Delete a media item and its associated metadata."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Media item with ID '{clean_id}' was not found.",
        )

    await repo.delete_video(clean_id)

    # Clean up local video file if strictly within storage boundary
    if item.get("local_path"):
        try:
            p = validate_storage_path(item["local_path"], storage_dir=app_settings.storage_dir)
            if p.is_file():
                p.unlink()
        except Exception:
            pass

    # Clean up metadata directory if present
    try:
        meta_dir = app_settings.metadata_dir / clean_id
        validate_storage_path(meta_dir, storage_dir=app_settings.storage_dir)
        if meta_dir.exists():
            shutil.rmtree(meta_dir, ignore_errors=True)
    except Exception:
        pass

    return {"deleted": True, "video_id": clean_id}


@router.post("/{video_id}/progress")
async def save_watch_progress(
    video_id: str,
    payload: WatchProgressRequest,
    request: Request,
) -> Dict[str, Any]:
    """Persist playback resume position and watched flag for a video."""
    clean_id = validate_video_id(video_id)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Media item with ID '{clean_id}' was not found.",
        )

    pos = max(0.0, float(payload.position_seconds))
    duration = float(payload.duration_seconds) if payload.duration_seconds is not None else float(item.get("duration_seconds") or 0.0)
    watched = payload.watched
    if watched is None:
        watched = bool(duration > 0 and pos >= duration * 0.92)

    updates: Dict[str, Any] = {
        "last_position_seconds": round(pos, 2),
        "watched": watched,
    }
    if duration > 0 and not item.get("duration_seconds"):
        updates["duration_seconds"] = round(duration, 2)

    updated = await repo.update_video(clean_id, updates)
    return {
        "video_id": clean_id,
        "last_position_seconds": updated.get("last_position_seconds", pos),
        "watched": updated.get("watched", watched),
        "duration_seconds": updated.get("duration_seconds", duration),
    }


@router.post("/{video_id}/download")
async def download_cloud_media_to_local(
    video_id: str,
    request: Request,
) -> Dict[str, Any]:
    """Download a remote Drive video into local persistent storage for offline/fast playback."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    transfers = _get_transfers(request)

    video = await repo.get_by_id(clean_id)
    if not video:
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    drive_file_id = video.get("drive_file_id")
    if not drive_file_id:
        raise HTTPException(status_code=400, detail="Video is not linked to a cloud file.")

    provider = await _get_cloud_provider(request)
    if provider is None:
        raise HTTPException(
            status_code=400,
            detail="Google Drive credentials are not configured.",
        )

    if transfers.get(clean_id, {}).get("status") == "DOWNLOADING":
        return {"status": "already_downloading", "video_id": clean_id}

    title = video.get("title", clean_id)
    ext = Path(title).suffix.lower()
    if ext not in MEDIA_EXTENSIONS:
        ext = ".mp4"
    dest_path = app_settings.videos_dir / f"{clean_id}{ext}"

    await repo.update_video(clean_id, {"status": "DOWNLOADING"})
    transfers[clean_id] = {
        "video_id": clean_id,
        "title": title,
        "source": "GDRIVE",
        "status": "DOWNLOADING",
        "downloaded_bytes": 0,
        "total_bytes": int(video.get("file_size_bytes") or 0),
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    async def _run_drive_dl():
        part_path = app_settings.videos_dir / f"{clean_id}.{uuid.uuid4().hex}.part"
        try:
            def _progress(done: int, total: int):
                pct = round((done / total) * 100, 1) if total > 0 else 0.0
                transfers[clean_id].update({
                    "downloaded_bytes": done,
                    "total_bytes": total,
                    "percentage": min(100.0, pct),
                    "updated_at": datetime.utcnow().isoformat(),
                })

            written = await provider.download_file(drive_file_id, part_path, progress_cb=_progress)
            await asyncio.to_thread(os.replace, str(part_path), str(dest_path))

            await repo.update_video(
                clean_id,
                {
                    "status": "PROCESSING",
                    "local_path": str(dest_path),
                    "file_size_bytes": written,
                },
            )
            transfers[clean_id].update({"status": "PROCESSING", "percentage": 100.0})
            await _extract_and_save_metadata(repo, app_settings, clean_id, dest_path)
            await repo.update_video(clean_id, {"status": "LOCAL_READY"})
            transfers[clean_id]["status"] = "LOCAL_READY"
        except Exception as exc:
            logger.error("Cloud download failed for %s: %s", clean_id, exc)
            if part_path.exists():
                try:
                    part_path.unlink()
                except Exception:
                    pass
            await repo.update_video(clean_id, {"status": "REMOTE_ONLY"})
            transfers[clean_id].update({
                "status": "FAILED",
                "error": str(exc),
                "updated_at": datetime.utcnow().isoformat(),
            })

    asyncio.create_task(_run_drive_dl())
    return {"status": "queued", "video_id": clean_id}


@router.api_route("/{video_id}/stream", methods=["GET", "HEAD"])
async def stream_media(
    video_id: str,
    request: Request,
) -> Response:
    """Stream media file using RFC 9110 HTTP Range progressive streaming.

    Supports both local files and transparent proxy streaming from cloud storage.
    """
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Video '{clean_id}' not found.",
        )

    # Resolve local file safely within storage boundary
    local_path = None
    if video.get("local_path"):
        try:
            p = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
            if p.is_file():
                local_path = p
        except HTTPException:
            local_path = None
    if not local_path:
        for ext in (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi"):
            cand = app_settings.videos_dir / f"{clean_id}{ext}"
            if cand.is_file():
                local_path = cand
                break

    range_header = request.headers.get("range") or request.headers.get("Range")

    # Local file streaming (non-blocking)
    if local_path and local_path.is_file():
        file_size = local_path.stat().st_size
        mime_type = get_media_mime_type(local_path.name)

        if request.method == "HEAD":
            return PlainResponse(
                content=b"",
                status_code=status.HTTP_200_OK,
                headers={
                    "Content-Type": mime_type,
                    "Content-Length": str(file_size),
                    "Accept-Ranges": "bytes",
                    "Cache-Control": "private, no-store",
                    "X-Content-Type-Options": "nosniff",
                },
            )

        if file_size == 0:
            if range_header:
                return PlainResponse(
                    status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                    headers={"Content-Range": "bytes */0"},
                )
            return PlainResponse(
                content=b"",
                status_code=status.HTTP_200_OK,
                headers={"Content-Type": mime_type, "Content-Length": "0"},
            )

        try:
            byte_range = select_byte_range(
                range_header, file_size, STREAM_BURST_CHUNK_SIZE_BYTES
            )
        except UnsatisfiableRange:
            return PlainResponse(
                status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                headers={"Content-Range": f"bytes */{file_size}"},
            )

        if byte_range is None:
            return StreamingResponse(
                _async_file_reader(local_path, start=0, length=None),
                status_code=status.HTTP_200_OK,
                headers={
                    "Content-Type": mime_type,
                    "Content-Length": str(file_size),
                    "Accept-Ranges": "bytes",
                    "Cache-Control": "private, no-store",
                    "X-Content-Type-Options": "nosniff",
                },
            )

        start, end = byte_range
        content_length = end - start + 1
        return StreamingResponse(
            _async_file_reader(local_path, start=start, length=content_length),
            status_code=status.HTTP_206_PARTIAL_CONTENT,
            headers={
                "Content-Type": mime_type,
                "Content-Range": format_content_range(start, end, file_size),
                "Content-Length": str(content_length),
                "Accept-Ranges": "bytes",
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )

    # Cloud / StorageProvider proxy streaming
    storage_provider = await _get_cloud_provider(request)
    drive_file_id = video.get("drive_file_id")

    if storage_provider and drive_file_id:
        try:
            meta = await storage_provider.get_metadata(drive_file_id)
            file_size = meta.size
            mime_type = meta.mime_type or "video/mp4"

            if request.method == "HEAD":
                return PlainResponse(
                    content=b"",
                    status_code=status.HTTP_200_OK,
                    headers={
                        "Content-Type": mime_type,
                        "Content-Length": str(file_size),
                        "Accept-Ranges": "bytes",
                        "Cache-Control": "private, no-store",
                    },
                )

            if file_size == 0:
                if range_header:
                    return PlainResponse(
                        status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                        headers={"Content-Range": "bytes */0"},
                    )
                return PlainResponse(content=b"", status_code=status.HTTP_200_OK)

            try:
                byte_range = select_byte_range(
                    range_header, file_size, STREAM_BURST_CHUNK_SIZE_BYTES
                )
            except UnsatisfiableRange:
                return PlainResponse(
                    status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                    headers={"Content-Range": f"bytes */{file_size}"},
                )

            if byte_range is None:
                start = 0
                end = file_size - 1
                status_code = status.HTTP_200_OK
                headers = {
                    "Content-Type": mime_type,
                    "Content-Length": str(file_size),
                    "Accept-Ranges": "bytes",
                    "Cache-Control": "private, no-store",
                }
            else:
                start, end = byte_range
                content_length = end - start + 1
                status_code = status.HTTP_206_PARTIAL_CONTENT
                headers = {
                    "Content-Type": mime_type,
                    "Content-Range": format_content_range(start, end, file_size),
                    "Content-Length": str(content_length),
                    "Accept-Ranges": "bytes",
                    "Cache-Control": "private, no-store",
                }

            async def cloud_stream():
                async for chunk in storage_provider.read_range(drive_file_id, start, end):
                    yield chunk

            return StreamingResponse(
                cloud_stream(),
                status_code=status_code,
                headers=headers,
            )
        except FileNotFoundError:
            raise HTTPException(status_code=404, detail="Remote media file not found")
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Failed to stream from cloud: {e}")

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Media file for video '{clean_id}' is neither available locally nor reachable in cloud storage.",
    )


@router.api_route("/{video_id}/audio/{track_index}", methods=["GET", "HEAD"])
async def stream_audio_track(
    video_id: str,
    track_index: int,
    request: Request,
) -> Response:
    """Stream an isolated audio track for HTML5 multi-track companion audio sync."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    if track_index < 0:
        raise HTTPException(status_code=400, detail="Invalid audio track index")

    audio_path = resolve_metadata_asset(
        clean_id, f"audio_track_{track_index}.m4a", storage_dir=app_settings.storage_dir
    )
    if not audio_path.is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Audio track {track_index} for video '{clean_id}' not found.",
        )

    file_size = audio_path.stat().st_size
    range_header = request.headers.get("range") or request.headers.get("Range")

    if request.method == "HEAD":
        return PlainResponse(
            content=b"",
            status_code=200,
            headers={
                "Content-Type": "audio/mp4",
                "Content-Length": str(file_size),
                "Accept-Ranges": "bytes",
            },
        )

    try:
        byte_range = select_byte_range(range_header, file_size, STREAM_BURST_CHUNK_SIZE_BYTES)
    except UnsatisfiableRange:
        return PlainResponse(
            status_code=416, headers={"Content-Range": f"bytes */{file_size}"}
        )

    if byte_range is None:
        return FileResponse(audio_path, media_type="audio/mp4")

    start, end = byte_range
    content_length = end - start + 1

    return StreamingResponse(
        _async_file_reader(audio_path, start=start, length=content_length),
        status_code=206,
        headers={
            "Content-Type": "audio/mp4",
            "Content-Range": format_content_range(start, end, file_size),
            "Content-Length": str(content_length),
            "Accept-Ranges": "bytes",
        },
    )


@router.get("/{video_id}/thumbnails.vtt")
async def get_thumbnails_vtt(video_id: str, request: Request) -> Response:
    """Serve WebVTT seekbar scrub cues."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    vtt_path = resolve_metadata_asset(
        clean_id, "thumbnails.vtt", storage_dir=app_settings.storage_dir
    )
    if not vtt_path.is_file():
        return PlainResponse("WEBVTT\n", media_type="text/vtt")
    content = await asyncio.to_thread(vtt_path.read_text, encoding="utf-8")
    return PlainResponse(content, media_type="text/vtt")


@router.get("/{video_id}/sprites.jpg")
async def get_sprites_image(video_id: str, request: Request) -> Response:
    """Serve seekbar sprite sheet image."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    sprites_path = resolve_metadata_asset(
        clean_id, "sprites.jpg", storage_dir=app_settings.storage_dir
    )
    if not sprites_path.is_file():
        raise HTTPException(status_code=404, detail="Sprites not found")
    return FileResponse(sprites_path, media_type="image/jpeg")
