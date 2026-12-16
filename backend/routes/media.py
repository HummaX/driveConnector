"""Media catalog CRUD, local scanning, URL/Drive ingestion, and RFC 9110 Range streaming routes."""

import asyncio
from datetime import datetime
import logging
import math
import os
from pathlib import Path
import re
import shutil
import sys
import time
from typing import Any, AsyncIterator, Dict, List, Optional, Set
from urllib.parse import quote, unquote, urlparse
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse, Response as PlainResponse, StreamingResponse
import httpx
from pydantic import BaseModel, Field

try:
    from backend.analytics import playback_analytics
    from backend.auth import create_signed_media_params, get_current_user, get_current_user_flexible, require_admin
    from backend.config import settings as global_settings
    from backend.database import VideoModel, get_repository
    from backend.downloader import get_media_extension, validate_external_url
    import backend.drive_accounts as drive_accounts
    import backend.drive_catalog as drive_catalog
    from backend.drive_stream_cache import drive_stream_accelerator
    from backend.hls_manager import (
        ABR_PROFILES,
        detect_hw_video_encoder,
        is_direct_play_compatible,
        recommended_hls_quality,
    )
    from backend.media_enrichment import (
        enrich_video_record,
        parse_media_filename,
        search_external_subtitles,
        search_metadata_candidates,
        srt_to_webvtt,
        validate_subtitle_url,
    )
    from backend.metadata import (
        compute_file_fingerprint,
        extract_audio_tracks,
        extract_single_audio_track,
        extract_subtitle_tracks,
        extract_tracks_single_pass,
        extract_visual_fingerprint,
        format_resolution_tag,
        generate_poster,
        generate_vtt_sprites,
        is_corrupt_mp4_file,
        is_usable_embedded_title,
        probe_video,
        resolve_metadata_asset,
        validate_storage_path,
        validate_video_id,
        visual_fingerprints_match,
    )
    from backend.providers.gdrive import GoogleDriveProvider
    from backend.providers.local import LocalFileSystemProvider
    from backend.routes.client_sessions import (
        clear_all_continue_watching,
        remove_videos_from_all_continue_watching,
    )
    from backend.routes.health import invalidate_storage_cache
    from backend.transfer_jobs import (
        _sanitize_http_headers,
        run_download_drive_job,
        run_download_url_job,
        run_extract_metadata_job,
        run_upload_drive_job,
    )
    from backend.streaming import (
        STREAM_BURST_CHUNK_SIZE_BYTES,
        STREAM_CHUNK_SIZE_BYTES,
        UnsatisfiableRange,
        format_content_range,
        get_media_mime_type,
        select_byte_range,
    )
except ImportError:
    from auth import create_signed_media_params, get_current_user, get_current_user_flexible, require_admin
    from config import settings as global_settings
    from database import VideoModel, get_repository
    from downloader import get_media_extension, validate_external_url
    import drive_accounts  # type: ignore
    import drive_catalog
    from drive_stream_cache import drive_stream_accelerator  # type: ignore
    from hls_manager import (
        ABR_PROFILES,
        detect_hw_video_encoder,
        is_direct_play_compatible,
        recommended_hls_quality,
    )
    from media_enrichment import (  # type: ignore
        enrich_video_record,
        parse_media_filename,
        search_external_subtitles,
        search_metadata_candidates,
        srt_to_webvtt,
        validate_subtitle_url,
    )
    from metadata import (
        compute_file_fingerprint,
        extract_audio_tracks,
        extract_single_audio_track,
        extract_subtitle_tracks,
        extract_tracks_single_pass,
        extract_visual_fingerprint,
        format_resolution_tag,
        generate_poster,
        generate_vtt_sprites,
        is_corrupt_mp4_file,
        is_usable_embedded_title,
        probe_video,
        resolve_metadata_asset,
        validate_storage_path,
        validate_video_id,
        visual_fingerprints_match,
    )
    from providers.gdrive import GoogleDriveProvider
    from providers.local import LocalFileSystemProvider
    from routes.client_sessions import (  # type: ignore
        clear_all_continue_watching,
        remove_videos_from_all_continue_watching,
    )
    from routes.health import invalidate_storage_cache  # type: ignore
    from transfer_jobs import (  # type: ignore
        _sanitize_http_headers,
        run_download_drive_job,
        run_download_url_job,
        run_extract_metadata_job,
        run_upload_drive_job,
    )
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
    headers: Optional[Dict[str, str]] = None
    is_hidden: bool = False
    folder_path: Optional[str] = None


class WatchProgressRequest(BaseModel):
    position_seconds: float
    duration_seconds: Optional[float] = None
    watched: Optional[bool] = None


class BulkActionRequest(BaseModel):
    action: str
    video_ids: List[str]


class MediaFlagsRequest(BaseModel):
    is_favorite: Optional[bool] = None
    watch_later: Optional[bool] = None
    watched: Optional[bool] = None
    folder_path: Optional[str] = None


class PrivacyPrefsPayload(BaseModel):
    lock_enabled: bool = False
    pin_hash: str = ""
    biometric_enabled: bool = False
    recents_blackout: bool = False
    panic_enabled: bool = True


class RgFavoritesPayload(BaseModel):
    items: List[Dict[str, Any]] = Field(default_factory=list)


class BrowserDataPayload(BaseModel):
    bookmarks: Optional[List[Dict[str, Any]]] = None
    history: Optional[List[Dict[str, Any]]] = None
    speed_dials: Optional[List[Dict[str, Any]]] = None
    prefs: Optional[Dict[str, Any]] = None
    lifetime_blocked: Optional[int] = None


class AppPrefsPayload(BaseModel):
    rg_trans_focus: Optional[bool] = None
    web_view_mode: Optional[str] = None
    web_autoplay_next: Optional[bool] = None
    web_theme: Optional[str] = None
    dismissed_update_commit: Optional[str] = None


def _get_settings(request: Request):
    return getattr(request.app.state, "settings", None) or global_settings


def _is_admin_user(user: Dict[str, Any], app_settings: Any) -> bool:
    return bool(
        user.get("role") == "admin"
        or user.get("username") == getattr(app_settings, "ADMIN_USERNAME", "admin")
    )


def _video_belongs_to_user(video: Dict[str, Any], user: Dict[str, Any], app_settings: Any) -> bool:
    if _is_admin_user(user, app_settings):
        return True
    owner = (video.get("owner_username") or "").strip()
    return bool(owner) and owner == user.get("username")


def _get_transfers(request: Request) -> Dict[str, Dict[str, Any]]:
    transfers = getattr(request.app.state, "transfers", None)
    if transfers is None:
        transfers = {}
        request.app.state.transfers = transfers
    return transfers


def _get_broker(request: Request) -> Any:
    """Return the transfer broker, keeping its local mirror aligned with app state."""
    broker = getattr(request.app.state, "transfer_broker", None)
    if broker is None:
        try:
            from backend.redis_queue import TransferJobBroker
        except ImportError:  # pragma: no cover
            from redis_queue import TransferJobBroker  # type: ignore
        broker = TransferJobBroker(transfers_mirror=_get_transfers(request))
        request.app.state.transfer_broker = broker
    broker.transfers_mirror = _get_transfers(request)
    return broker


def _must_run_locally(request: Request) -> bool:
    """Injected providers/clients (tests, embedded use) can't be rebuilt inside a worker."""
    injected = getattr(request.app.state, "storage_provider", None)
    if injected is not None and not isinstance(injected, LocalFileSystemProvider):
        return True
    return getattr(request.app.state, "drive_client", None) is not None


def _ensure_ssd_reserve_available(app_settings: Any, incoming_bytes: int = 0) -> None:
    """Reject new downloads/uploads that would breach the 10% free SSD reserve."""
    storage_path = app_settings.storage_dir
    if not storage_path.exists():
        return
    try:
        usage = shutil.disk_usage(storage_path)
    except OSError:
        return
    reserve_bytes = app_settings.effective_min_free_disk_bytes(storage_path)
    if (usage.free - max(0, int(incoming_bytes or 0))) < reserve_bytes:
        raise HTTPException(
            status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
            detail="SSD storage limit reached: preserving 10% free disk capacity for system stability.",
        )


async def _get_cloud_provider(
    request: Request,
    username: Optional[str] = None,
    account_id: Optional[str] = None,
    account_email: Optional[str] = None,
):
    """Resolve active cloud StorageProvider for a user (preserving test mocks when injected)."""
    injected = getattr(request.app.state, "storage_provider", None)
    if injected is not None and not isinstance(injected, LocalFileSystemProvider):
        return injected

    clean_acct_id = (account_id or "").strip()
    clean_acct_email = (account_email or "").strip().lower()
    if username and ((clean_acct_id and clean_acct_id != "primary") or clean_acct_email):
        by_user = getattr(request.app.state, "cloud_providers_by_user", None)
        if not isinstance(by_user, dict):
            by_user = {}
            request.app.state.cloud_providers_by_user = by_user
        repo = getattr(request.app.state, "repository", None) or get_repository()
        try:
            accts = await drive_accounts.list_drive_accounts(repo, username, include_secrets=True)
            matched_sec = None
            for acct in accts:
                if acct.get("is_primary"):
                    continue
                a_id = str(acct.get("account_id") or "").strip()
                a_em = str(acct.get("email") or "").strip().lower()
                if (clean_acct_id and a_id == clean_acct_id) or (clean_acct_email and a_em == clean_acct_email):
                    matched_sec = acct
                    break
            if matched_sec is not None:
                cache_key = f"{username}:{matched_sec['account_id']}"
                if cache_key in by_user and by_user[cache_key] is not None:
                    return by_user[cache_key]
                sec_provider = drive_accounts.build_provider_for_account(matched_sec)
                by_user[cache_key] = sec_provider
                return sec_provider
        except Exception as exc:
            logger.debug("Secondary Drive provider lookup skipped: %s", exc)

    if username:
        by_user = getattr(request.app.state, "cloud_providers_by_user", None)
        if not isinstance(by_user, dict):
            by_user = {}
            request.app.state.cloud_providers_by_user = by_user
        if username in by_user and by_user[username] is not None:
            return by_user[username]
    else:
        cached = getattr(request.app.state, "cloud_provider", None)
        if cached is not None:
            return cached

    drive_client = getattr(request.app.state, "drive_client", None)
    cfg = await drive_catalog.get_drive_config(username=username)
    app_settings = _get_settings(request)

    auth_type = str(cfg.get("auth_type") or "").strip().lower()
    api_key = (cfg.get("api_key") or ("" if username else app_settings.GOOGLE_API_KEY) or "").strip() or None
    sa_json = cfg.get("service_account_json") or None
    oauth_token = cfg.get("oauth_token") or None

    cred_path = Path(app_settings.GOOGLE_CREDENTIALS_FILE)
    credentials_file = cred_path if (not username and cred_path.is_file()) else None
    token_path = Path(app_settings.GOOGLE_TOKEN_FILE)
    if not username and not oauth_token and token_path.is_file():
        try:
            oauth_token = token_path.read_text(encoding="utf-8")
        except Exception:
            pass

    if drive_client is None and not (api_key or sa_json or oauth_token or credentials_file):
        return None

    if auth_type == "oauth" and oauth_token:
        provider = GoogleDriveProvider(oauth_token=oauth_token, drive_service=drive_client)
    elif auth_type == "service_account" and (sa_json or credentials_file):
        provider = GoogleDriveProvider(
            credentials_json=sa_json, credentials_file=credentials_file, drive_service=drive_client
        )
    elif auth_type == "api_key" and api_key:
        provider = GoogleDriveProvider(api_key=api_key, drive_service=drive_client)
    else:
        provider = GoogleDriveProvider(
            api_key=api_key,
            credentials_json=sa_json,
            credentials_file=credentials_file,
            oauth_token=oauth_token,
            drive_service=drive_client,
        )
    if username:
        request.app.state.cloud_providers_by_user[username] = provider
    else:
        request.app.state.cloud_provider = provider
    return provider


CLOUD_STREAM_BURST_BYTES: int = 64 * 1024 * 1024  # 64 MB max burst per cloud Drive range request
AUDIO_STREAM_BURST_BYTES: int = 2 * 1024 * 1024  # 2 MB max burst per audio range request
AUDIO_READ_CHUNK_BYTES: int = 256 * 1024          # 256 KB read chunks for companion audio
_AUDIO_EXTRACT_LOCKS: Dict[str, asyncio.Lock] = {}
_VALIDATED_M4A_CACHE: Dict[str, tuple[int, int, bool]] = {}


async def _is_audio_m4a_corrupt(audio_path: Path) -> bool:
    if not audio_path.is_file():
        return True
    try:
        st = await asyncio.to_thread(audio_path.stat)
    except OSError:
        return True
    if st.st_size == 0:
        return True
    cache_key = str(audio_path)
    cached = _VALIDATED_M4A_CACHE.get(cache_key)
    if cached and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
        return cached[2]
    corrupt = await asyncio.to_thread(is_corrupt_mp4_file, audio_path)
    if len(_VALIDATED_M4A_CACHE) >= 1024:
        _VALIDATED_M4A_CACHE.clear()
    _VALIDATED_M4A_CACHE[cache_key] = (st.st_mtime_ns, st.st_size, corrupt)
    return corrupt


def _cleanup_video_disk_artifacts(app_settings: Any, video_id: str) -> None:
    try:
        meta_dir = validate_storage_path(app_settings.metadata_dir / video_id, storage_dir=app_settings.storage_dir)
        shutil.rmtree(meta_dir, ignore_errors=True)
    except Exception:
        pass
    try:
        sp_dir = validate_storage_path(app_settings.sprites_dir / video_id, storage_dir=app_settings.storage_dir)
        shutil.rmtree(sp_dir, ignore_errors=True)
    except Exception:
        pass


async def _async_file_reader(
    file_path: Path,
    start: int = 0,
    length: Optional[int] = None,
    chunk_size: int = STREAM_CHUNK_SIZE_BYTES,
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
                chunk_size
                if length is None
                else min(chunk_size, length - bytes_sent)
            )
            chunk = await asyncio.to_thread(f.read, to_read)
            if not chunk:
                break
            bytes_sent += len(chunk)
            yield chunk
    finally:
        await asyncio.to_thread(f.close)


def _is_internal_media_title(raw: Optional[str]) -> bool:
    """Return True when a catalog title is just an internal auto-generated ID or bare hash."""
    s = Path(str(raw or "").strip()).stem.strip()
    if not s:
        return True
    if re.fullmatch(r"(?:discover|stremio)-[0-9a-zA-Z_-]{8,}", s, re.IGNORECASE):
        return True
    if re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", s, re.IGNORECASE):
        return True
    if re.fullmatch(r"[0-9a-f]{16,}", s, re.IGNORECASE):
        return True
    return False


async def _extract_and_save_metadata(
    repo: Any,
    app_settings: Any,
    video_id: str,
    file_path: Path,
    transfer_entry: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Probe local media and generate poster, tracks, hover preview, and WebVTT sprites."""

    def _set_stage(stage: str, pct: float) -> None:
        if transfer_entry is not None:
            transfer_entry.update({
                "status": "PROCESSING",
                "stage": stage,
                "percentage": pct,
                "speed_bytes_sec": 0,
                "speed_mbs": 0.0,
                "eta_seconds": 0,
                "updated_at": datetime.utcnow().isoformat(),
            })

    updates: Dict[str, Any] = {}
    try:
        _set_stage("Preparing playback & audio tracks...", 15.0)
        info = await probe_video(file_path)
        embedded_title = str(info.get("embedded_title") or "").strip()
        if is_usable_embedded_title(embedded_title):
            try:
                cur_doc = await repo.get_by_id(video_id)
            except Exception:
                cur_doc = None
            if cur_doc and _is_internal_media_title(cur_doc.get("title")):
                updates["title"] = embedded_title
                parsed_emb = parse_media_filename(embedded_title)
                for field_key in ("media_type", "series_name", "season_number", "episode_number", "release_year", "network"):
                    if parsed_emb.get(field_key) is not None and cur_doc.get(field_key) is None:
                        updates[field_key] = parsed_emb[field_key]
                if transfer_entry is not None:
                    transfer_entry["title"] = embedded_title
        duration = float(info.get("duration") or 0.0)
        width = int(info.get("width") or 0)
        height = int(info.get("height") or 0)
        resolution_tag = info.get("resolution_tag") or format_resolution_tag(width, height)
        meta_dir = app_settings.metadata_dir / video_id
        meta_dir.mkdir(parents=True, exist_ok=True)

        audio_tracks = info.get("audio_tracks", [])
        subtitle_tracks = info.get("subtitle_tracks", [])

        _set_stage("Generating preview artwork...", 35.0)
        poster_path = meta_dir / "poster.jpg"
        if not poster_path.exists():
            if duration > 120:
                offset = min(60.0, max(10.0, duration * 0.05))
            elif duration > 2:
                offset = min(5.0, max(1.0, duration * 0.1))
            else:
                offset = 0.5
            if await generate_poster(file_path, poster_path, offset_seconds=offset):
                updates["poster_url"] = f"/metadata/{video_id}/poster.jpg"
        else:
            updates["poster_url"] = f"/metadata/{video_id}/poster.jpg"

        # Mark catalog record playable right after ffprobe + poster extraction
        updates.update({
            "duration_seconds": duration,
            "width": width or None,
            "height": height or None,
            "resolution_tag": resolution_tag or None,
            "codec": info.get("codec") or None,
            "audio_codec": info.get("audio_codec") or None,
            "audio_tracks": audio_tracks,
            "subtitle_tracks": subtitle_tracks,
            "status": "LOCAL_READY",
        })
        await repo.update_video(video_id, updates)

        _set_stage("Preparing audio & subtitle tracks...", 55.0)
        audio_tracks, subtitle_tracks = await extract_tracks_single_pass(
            file_path, meta_dir, audio_tracks, subtitle_tracks, video_id
        )

        updates.update({
            "duration_seconds": duration,
            "audio_tracks": audio_tracks,
            "subtitle_tracks": subtitle_tracks,
        })
        await repo.update_video(video_id, updates)

        if duration > 0:
            _set_stage("Building WebVTT seekbar sprites", 90.0)
            ok, _, _ = await generate_vtt_sprites(file_path, meta_dir, video_id, duration)
            if ok:
                updates["vtt_url"] = f"/api/media/{video_id}/thumbnails.vtt"

        content_fp = await asyncio.to_thread(compute_file_fingerprint, file_path)
        if content_fp:
            updates["content_hash"] = content_fp
        visual_fp = await extract_visual_fingerprint(file_path, duration)
        if visual_fp:
            updates["visual_dhash"] = visual_fp

        await repo.update_video(video_id, updates)
        if "unittest" not in sys.modules:
            try:
                latest_doc = await repo.get_by_id(video_id)
                if (
                    latest_doc
                    and not _is_internal_media_title(latest_doc.get("title"))
                    and (not latest_doc.get("imdb_id") or not latest_doc.get("overview"))
                ):
                    await enrich_video_record(repo, latest_doc, app_settings)
            except Exception:
                pass
        _set_stage("Ready to stream", 100.0)
    except Exception as exc:
        logger.warning("Metadata generation warning for %s: %s", video_id, exc)
    return updates


async def recover_interrupted_jobs(
    repo: Any,
    app_settings: Any,
    transfers: Optional[Dict[str, Any]] = None,
    resume_metadata: bool = True,
) -> Dict[str, int]:
    """Reset or resume videos left in PROCESSING/DOWNLOADING across a server restart."""
    summary = {
        "recovered_ready": 0,
        "reset_remote": 0,
        "marked_failed": 0,
        "resumed_metadata": 0,
    }
    if repo is None:
        return summary

    stale_items: List[Dict[str, Any]] = []
    for stale_status in ("PROCESSING", "DOWNLOADING"):
        try:
            items, _ = await repo.list_videos(skip=0, limit=5000, status=stale_status, include_hidden=True)
            stale_items.extend(items)
        except TypeError:
            try:
                items, _ = await repo.list_videos(skip=0, limit=5000, status=stale_status)
                stale_items.extend(items)
            except Exception as exc:
                logger.warning("Failed to list %s videos during recovery: %s", stale_status, exc)
        except Exception as exc:
            logger.warning("Failed to list %s videos during recovery: %s", stale_status, exc)

    recover_sem = asyncio.Semaphore(max(1, int(getattr(app_settings, "MAX_CONCURRENT_FFMPEG", 2) or 2)))

    seen_ids = set()
    for video in stale_items:
        vid_id = video.get("video_id")
        if not vid_id or vid_id in seen_ids:
            continue
        seen_ids.add(vid_id)

        if transfers is not None and vid_id in transfers:
            if transfers[vid_id].get("status") in {"DOWNLOADING", "PROCESSING"}:
                continue

        try:
            clean_id: Optional[str] = validate_video_id(str(vid_id))
        except HTTPException:
            clean_id = None

        if clean_id:
            part_path = app_settings.videos_dir / f"{clean_id}.part"
            if part_path.is_file():
                try:
                    part_path.unlink()
                except OSError:
                    pass

        local_file: Optional[Path] = None
        if video.get("local_path"):
            try:
                cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
                if cand.is_file() and cand.stat().st_size > 0:
                    local_file = cand
            except HTTPException:
                local_file = None
        if local_file is None and clean_id:
            for ext in MEDIA_EXTENSIONS:
                cand = app_settings.videos_dir / f"{clean_id}{ext}"
                if cand.is_file() and cand.stat().st_size > 0:
                    local_file = cand
                    break

        if local_file is not None:
            file_size = local_file.stat().st_size
            await repo.update_video(
                vid_id,
                {
                    "status": "LOCAL_READY",
                    "local_path": str(local_file),
                    "file_size_bytes": file_size,
                },
            )
            summary["recovered_ready"] += 1

            needs_meta = (
                float(video.get("duration_seconds") or 0) <= 0
                or not video.get("poster_url")
                or not video.get("resolution_tag")
                or not video.get("vtt_url")
            )
            if resume_metadata and needs_meta:
                entry: Optional[Dict[str, Any]] = None
                if transfers is not None:
                    entry = {
                        "video_id": vid_id,
                        "title": video.get("title") or local_file.stem,
                        "source": video.get("source") or "LOCAL",
                        "status": "PROCESSING",
                        "stage": "Resuming metadata extraction",
                        "downloaded_bytes": file_size,
                        "total_bytes": file_size,
                        "speed_bytes_sec": 0,
                        "speed_mbs": 0.0,
                        "eta_seconds": 0,
                        "percentage": 10.0,
                        "error": None,
                        "updated_at": datetime.utcnow().isoformat(),
                    }
                    transfers[vid_id] = entry

                async def _resume_meta(
                    target_id: str = vid_id,
                    target_path: Path = local_file,
                    target_entry: Optional[Dict[str, Any]] = entry,
                ) -> None:
                    async with recover_sem:
                        await _extract_and_save_metadata(
                            repo, app_settings, target_id, target_path, transfer_entry=target_entry
                        )
                    if target_entry is not None:
                        target_entry.update(
                            {
                                "status": "LOCAL_READY",
                                "stage": "Ready to stream",
                                "percentage": 100.0,
                                "updated_at": datetime.utcnow().isoformat(),
                            }
                        )

                asyncio.create_task(_resume_meta())
                summary["resumed_metadata"] += 1
        elif video.get("drive_file_id"):
            await repo.update_video(vid_id, {"status": "REMOTE_ONLY", "local_path": None})
            summary["reset_remote"] += 1
        else:
            await repo.update_video(vid_id, {"status": "FAILED", "local_path": None})
            summary["marked_failed"] += 1

    return summary


@router.get("")
async def list_media(
    request: Request,
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=500),
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    owner: Optional[str] = Query(None),
    include_hidden: bool = Query(False),
    only_hidden: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """List cataloged media items for the current user (or all users for admins)."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    skip = (page - 1) * limit
    is_admin = _is_admin_user(current_user, app_settings)
    if is_admin:
        filter_owner = owner.strip() if owner and owner.strip() else None
        include_unowned = True
    else:
        filter_owner = current_user["username"]
        include_unowned = False
    items, total = await repo.list_videos(
        skip=skip,
        limit=limit,
        status=status,
        search=search,
        owner_username=filter_owner,
        include_unowned=include_unowned,
        include_hidden=include_hidden,
        only_hidden=only_hidden,
    )
    total_pages = math.ceil(total / limit) if total > 0 else 1

    return {
        "items": items,
        "page": page,
        "limit": limit,
        "total": total,
        "total_pages": total_pages,
    }


async def reconcile_catalog_with_disk(
    repo: Any,
    app_settings: Any,
    active_transfers: Optional[Dict[str, Any]] = None,
) -> Dict[str, int]:
    """Prune orphan non-Drive records missing on disk and downgrade missing Drive cache entries."""
    if repo is None:
        return {"pruned_orphans": 0, "downgraded_cloud": 0}

    active_statuses = {"DOWNLOADING", "PROCESSING", "UPLOADING", "QUEUED", "PAUSED"}
    active_ids: Set[str] = set()
    if isinstance(active_transfers, dict):
        for t in active_transfers.values():
            if not isinstance(t, dict):
                continue
            if str(t.get("status") or "").upper() in active_statuses:
                vid = str(t.get("video_id") or "").strip()
                if vid:
                    active_ids.add(vid)

    all_items: List[Dict[str, Any]] = []
    skip_idx = 0
    while True:
        try:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500, include_hidden=True)
        except TypeError:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500)
        if not page_items:
            break
        all_items.extend(page_items)
        skip_idx += len(page_items)
        if skip_idx >= int(total_cnt or 0) or len(page_items) < 500:
            break

    pruned_orphans = 0
    downgraded_cloud = 0
    removed_ids: Set[str] = set()

    for item in all_items:
        vid = str(item.get("video_id") or "").strip()
        if not vid or vid in active_ids:
            continue
        local_file = _resolve_local_media_path(item, app_settings)
        is_drive = bool(item.get("drive_file_id")) or str(item.get("source") or "").upper() == "GDRIVE"
        status_val = str(item.get("status") or "").upper()
        if is_drive:
            if local_file is None and (item.get("local_path") or status_val in {"LOCAL_READY", "READY"}):
                await repo.update_video(vid, {"status": "REMOTE_ONLY", "local_path": None})
                downgraded_cloud += 1
        else:
            has_declared_path = bool(str(item.get("local_path") or "").strip())
            if status_val in {"FAILED", "CANCELLED"} or (
                has_declared_path
                and local_file is None
                and status_val in {"LOCAL_READY", "READY", "DOWNLOADING", "PROCESSING"}
            ):
                if await repo.delete_video(vid):
                    pruned_orphans += 1
                    removed_ids.add(vid)

    if removed_ids:
        try:
            await remove_videos_from_all_continue_watching(repo, removed_ids)
        except Exception as exc:
            logger.debug("Continue Watching cleanup after reconcile skipped: %s", exc)

    if pruned_orphans > 0 or downgraded_cloud > 0:
        invalidate_storage_cache()

    return {"pruned_orphans": pruned_orphans, "downgraded_cloud": downgraded_cloud}


async def _scan_local_media_impl(
    request: Request,
    preserved_by_path: Optional[Dict[str, Dict[str, Any]]] = None,
    preserved_by_vid: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Reconcile missing files, scan local videos directory, and catalog unregistered media files."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    videos_dir = app_settings.videos_dir
    transfers = _get_transfers(request)
    reconciled = await reconcile_catalog_with_disk(repo, app_settings, active_transfers=transfers)

    existing_items: List[Dict[str, Any]] = []
    skip_idx = 0
    while True:
        try:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500, include_hidden=True)
        except TypeError:
            page_items, total_cnt = await repo.list_videos(skip=skip_idx, limit=500)
        if not page_items:
            break
        existing_items.extend(page_items)
        skip_idx += len(page_items)
        if skip_idx >= int(total_cnt or 0) or len(page_items) < 500:
            break
    known_paths = {
        os.path.realpath(item["local_path"])
        for item in existing_items
        if item.get("local_path")
    }

    def _find_files() -> List[Path]:
        if not videos_dir.exists():
            return []
        found = []
        for entry in videos_dir.rglob("*"):
            if entry.is_file() and entry.suffix.lower() in MEDIA_EXTENSIONS:
                found.append(entry)
        return sorted(found, key=lambda p: p.name.lower())

    disk_files = await asyncio.to_thread(_find_files)
    added_items: List[Dict[str, Any]] = []
    preserved_count = 0
    used_preserved_vids: Set[str] = {str(it.get("video_id") or "") for it in existing_items if it.get("video_id")}
    scan_sem = asyncio.Semaphore(max(1, int(getattr(app_settings, "MAX_CONCURRENT_FFMPEG", 2) or 2)))

    for fpath in disk_files:
        real_f = os.path.realpath(str(fpath))
        if real_f in known_paths:
            continue

        stat = await asyncio.to_thread(fpath.stat)
        try:
            rel_parent = fpath.relative_to(videos_dir).parent.as_posix()
            if rel_parent == ".":
                folder_path = ""
            else:
                top_seg = rel_parent.split("/", 1)[0]
                if top_seg.startswith(("discover-", "stremio-")) or re.fullmatch(
                    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
                    top_seg,
                    re.IGNORECASE,
                ):
                    folder_path = "Downloads"
                else:
                    folder_path = rel_parent
        except ValueError:
            folder_path = ""

        prev = (preserved_by_path or {}).get(real_f) or (preserved_by_vid or {}).get(fpath.stem)
        parsed_meta = parse_media_filename(fpath.stem)
        needs_probe = True

        if prev:
            candidate_vid = str(prev.get("video_id") or "").strip()
            if candidate_vid and candidate_vid not in used_preserved_vids:
                vid_id = candidate_vid
                used_preserved_vids.add(vid_id)
            else:
                vid_id = str(uuid.uuid4())

            prev_title = str(prev.get("title") or "").strip()
            restored_title = prev_title if (prev_title and not _is_internal_media_title(prev_title)) else fpath.stem
            prev_duration = float(prev.get("duration_seconds") or 0.0)
            prev_poster = prev.get("poster_url")
            needs_probe = bool(prev_duration <= 0 or not prev_poster or _is_internal_media_title(restored_title))

            new_doc = VideoModel(
                video_id=vid_id,
                title=restored_title,
                source=str(prev.get("source") or "LOCAL"),
                drive_file_id=prev.get("drive_file_id"),
                drive_account_email=prev.get("drive_account_email"),
                drive_account_id=prev.get("drive_account_id"),
                url=prev.get("url"),
                local_path=str(fpath),
                file_size_bytes=stat.st_size,
                status="LOCAL_READY",
                duration_seconds=prev_duration,
                width=prev.get("width"),
                height=prev.get("height"),
                resolution_tag=prev.get("resolution_tag"),
                poster_url=prev_poster,
                preview_url=prev.get("preview_url"),
                vtt_url=prev.get("vtt_url"),
                subtitles_url=prev.get("subtitles_url"),
                codec=prev.get("codec"),
                audio_codec=prev.get("audio_codec"),
                folder_path=str(prev.get("folder_path") or "") or folder_path,
                owner_username=str(prev.get("owner_username") or ""),
                media_type=prev.get("media_type") or parsed_meta.get("media_type"),
                series_name=prev.get("series_name") or parsed_meta.get("series_name"),
                season_number=prev.get("season_number") if prev.get("season_number") is not None else parsed_meta.get("season_number"),
                episode_number=prev.get("episode_number") if prev.get("episode_number") is not None else parsed_meta.get("episode_number"),
                release_year=prev.get("release_year") if prev.get("release_year") is not None else parsed_meta.get("release_year"),
                imdb_id=prev.get("imdb_id"),
                tmdb_id=prev.get("tmdb_id"),
                imdb_rating=prev.get("imdb_rating"),
                network=prev.get("network") or parsed_meta.get("network"),
                genres=list(prev.get("genres") or []),
                overview=prev.get("overview"),
                last_position_seconds=float(prev.get("last_position_seconds") or 0.0),
                watched=bool(prev.get("watched", False)),
                is_favorite=bool(prev.get("is_favorite", False)),
                watch_later=bool(prev.get("watch_later", False)),
                is_hidden=bool(prev.get("is_hidden", False)),
                audio_tracks=list(prev.get("audio_tracks") or []),
                subtitle_tracks=list(prev.get("subtitle_tracks") or []),
                content_hash=prev.get("content_hash"),
                visual_dhash=list(prev.get("visual_dhash") or []),
            ).model_dump()
            preserved_count += 1
        else:
            vid_id = str(uuid.uuid4())
            new_doc = VideoModel(
                video_id=vid_id,
                title=fpath.stem,
                source="LOCAL",
                local_path=str(fpath),
                file_size_bytes=stat.st_size,
                status="LOCAL_READY",
                folder_path=folder_path,
                media_type=parsed_meta.get("media_type"),
                series_name=parsed_meta.get("series_name"),
                season_number=parsed_meta.get("season_number"),
                episode_number=parsed_meta.get("episode_number"),
                release_year=parsed_meta.get("release_year"),
            ).model_dump()

        created = await repo.create_video(new_doc)
        added_items.append(created)

        if needs_probe:
            transfers[vid_id] = {
                "video_id": vid_id,
                "title": created.get("title") or fpath.stem,
                "source": created.get("source") or "LOCAL",
                "status": "PROCESSING",
                "stage": "Queued for metadata probe",
                "downloaded_bytes": stat.st_size,
                "total_bytes": stat.st_size,
                "speed_bytes_sec": 0,
                "speed_mbs": 0.0,
                "eta_seconds": 0,
                "percentage": 5.0,
                "error": None,
                "updated_at": datetime.utcnow().isoformat(),
            }

            async def _scan_meta(target_id: str = vid_id, target_path: Path = fpath) -> None:
                async with scan_sem:
                    await _extract_and_save_metadata(
                        repo, app_settings, target_id, target_path, transfer_entry=transfers[target_id]
                    )
                transfers[target_id].update({"status": "LOCAL_READY", "stage": "Ready to stream", "percentage": 100.0})

            asyncio.create_task(_scan_meta())

    recovery = await recover_interrupted_jobs(repo, app_settings, transfers, resume_metadata=True)
    invalidate_storage_cache()

    return {
        "scanned": len(disk_files),
        "added": len(added_items),
        "preserved": preserved_count,
        "pruned": reconciled.get("pruned_orphans", 0),
        "downgraded_cloud": reconciled.get("downgraded_cloud", 0),
        "items": added_items,
        "recovered": recovery,
    }


@router.post("/scan-local", dependencies=[Depends(require_admin)])
async def scan_local_media(request: Request) -> Dict[str, Any]:
    """Reconcile missing files, scan local videos directory, and catalog unregistered media files."""
    return await _scan_local_media_impl(request)


class ResetCatalogRequest(BaseModel):
    rescan_local: bool = True
    clear_transfers: bool = True
    clear_continue_watching: bool = True


@router.post("/admin/reset-catalog", dependencies=[Depends(require_admin)])
async def reset_media_catalog(
    request: Request,
    payload: Optional[ResetCatalogRequest] = None,
) -> Dict[str, Any]:
    """Wipe stale catalog records in MongoDB/repo and rebuild cleanly, preserving titles/artwork for live disk files."""
    opts = payload or ResetCatalogRequest()
    repo = getattr(request.app.state, "repository", None) or get_repository()

    # Snapshot existing records before wiping so files still present on disk keep their titles, posters, & Vault flags
    preserved_by_path: Dict[str, Dict[str, Any]] = {}
    preserved_by_vid: Dict[str, Dict[str, Any]] = {}
    skip_snap = 0
    while True:
        try:
            snap_items, snap_total = await repo.list_videos(skip=skip_snap, limit=500, include_hidden=True)
        except TypeError:
            snap_items, snap_total = await repo.list_videos(skip=skip_snap, limit=500)
        if not snap_items:
            break
        for it in snap_items:
            vid = str(it.get("video_id") or "").strip()
            lp = str(it.get("local_path") or "").strip()
            if lp:
                preserved_by_path[os.path.realpath(lp)] = it
            if vid:
                preserved_by_vid[vid] = it
        skip_snap += len(snap_items)
        if skip_snap >= int(snap_total or 0) or len(snap_items) < 500:
            break

    deleted_videos = 0
    if hasattr(repo, "videos_col") and repo.videos_col is not None:
        res = await repo.videos_col.delete_many({})
        deleted_videos = int(getattr(res, "deleted_count", 0) or 0)
    else:
        for vid in list(preserved_by_vid.keys()):
            if await repo.delete_video(vid):
                deleted_videos += 1

    cw_cleared = 0
    if opts.clear_continue_watching:
        cw_cleared = await clear_all_continue_watching(repo)

    cleared_transfers = 0
    if opts.clear_transfers:
        transfers = _get_transfers(request)
        cleared_transfers = len(transfers)
        transfers.clear()

    invalidate_storage_cache()

    scan_res: Dict[str, Any] = {"scanned": 0, "added": 0, "preserved": 0}
    if opts.rescan_local:
        scan_res = await _scan_local_media_impl(
            request,
            preserved_by_path=preserved_by_path,
            preserved_by_vid=preserved_by_vid,
        )

    invalidate_storage_cache()
    _, current_count = await repo.list_videos(skip=0, limit=1)
    return {
        "reset": True,
        "deleted_videos": deleted_videos,
        "cleared_continue_watching": cw_cleared,
        "cleared_transfers": cleared_transfers,
        "scanned_files": int(scan_res.get("scanned", 0) or 0),
        "rescanned_added": int(scan_res.get("added", 0) or 0),
        "preserved_metadata": int(scan_res.get("preserved", 0) or 0),
        "current_video_count": int(current_count or 0),
    }


def _assert_can_write(current_user: Dict[str, Any]) -> None:
    if str(current_user.get("role") or "").lower() == "viewer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Viewer accounts have read-only access.",
        )


@router.post("/ingest-url")
async def ingest_external_url(
    payload: IngestUrlRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Validate and download a direct media URL safely with redirect SSRF checks."""
    _assert_can_write(current_user)
    url = payload.url.strip()
    try:
        await asyncio.to_thread(validate_external_url, url)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    app_settings = _get_settings(request)
    _ensure_ssd_reserve_available(app_settings)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    transfers = _get_transfers(request)

    parsed_path = urlparse(url).path
    raw_name = unquote(parsed_path.split("/")[-1]) if parsed_path else ""
    title = (payload.title or (Path(raw_name).stem if raw_name else "") or "External Video").strip()
    ext = ".mp4" if parsed_path.lower().endswith(".m3u8") else get_media_extension(url)
    clean_headers = _sanitize_http_headers(payload.headers)
    video_id = str(uuid.uuid4())

    is_hidden = bool(payload.is_hidden)
    clean_folder = (payload.folder_path or "").strip()

    doc = VideoModel(
        video_id=video_id,
        title=title,
        source="URL",
        url=url,
        file_size_bytes=0,
        status="DOWNLOADING",
        owner_username=current_user["username"],
        is_hidden=is_hidden,
        folder_path=clean_folder,
    ).model_dump()
    created = await repo.create_video(doc)

    transfers[video_id] = {
        "video_id": video_id,
        "owner_username": current_user["username"],
        "title": title,
        "source": "URL",
        "is_hidden": is_hidden,
        "status": "DOWNLOADING",
        "stage": "Connecting to URL",
        "downloaded_bytes": 0,
        "total_bytes": 0,
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    broker = _get_broker(request)
    await broker.set_transfer(video_id, transfers[video_id])
    url_job_payload = {
        "video_id": video_id,
        "url": url,
        "dest_path": str(app_settings.videos_dir / f"{video_id}{ext}"),
        "title": title,
        "owner_username": current_user["username"],
        "headers": clean_headers,
        "is_hidden": is_hidden,
    }
    await broker.enqueue_job(
        "download_url",
        url_job_payload,
        local_runner=lambda: run_download_url_job(repo, app_settings, broker, url_job_payload),
        force_local=_must_run_locally(request),
    )
    return {"status": "queued", "video": created}


@router.get("/transfers/active")
async def get_active_transfers(
    request: Request,
    include_hidden: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return active and recent media transfers belonging to the current user."""
    try:
        from backend.routes.discover import refresh_torrent_transfers
    except ImportError:
        from routes.discover import refresh_torrent_transfers
    try:
        await refresh_torrent_transfers(request)
    except Exception:
        pass
    app_settings = _get_settings(request)
    is_admin = _is_admin_user(current_user, app_settings)
    broker = _get_broker(request)
    visible = await broker.list_transfers(current_user["username"], is_admin, include_hidden=include_hidden)
    return {"transfers": visible}


@router.get("/transfers/stream")
async def stream_transfers(
    request: Request,
    once: bool = Query(False),
    include_hidden: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> StreamingResponse:
    """Server-Sent Events stream of the current user's live transfer progress."""
    app_settings = _get_settings(request)
    is_admin = _is_admin_user(current_user, app_settings)
    broker = _get_broker(request)

    async def _refresh() -> None:
        try:
            from backend.routes.discover import refresh_torrent_transfers
        except ImportError:  # pragma: no cover
            from routes.discover import refresh_torrent_transfers  # type: ignore
        await refresh_torrent_transfers(request)

    return StreamingResponse(
        broker.iter_sse_events(
            current_user["username"],
            is_admin,
            extra_refresh_fn=_refresh,
            once=once,
            include_hidden=include_hidden,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/transfers/clear-finished")
async def clear_finished_transfers(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove finished, failed, or stopped transfer cards for the current user."""
    app_settings = _get_settings(request)
    is_admin = _is_admin_user(current_user, app_settings)
    broker = _get_broker(request)
    cleared, visible = await broker.clear_finished(current_user["username"], is_admin)
    return {"cleared": cleared, "transfers": visible}


async def _ensure_transfer_owner(request: Request, video_id: str, current_user: Dict[str, Any]) -> None:
    app_settings = _get_settings(request)
    if _is_admin_user(current_user, app_settings):
        return
    transfers = _get_transfers(request)
    entry = transfers.get(video_id)
    if entry is not None:
        owner = entry.get("owner_username")
        if owner != current_user["username"]:
            raise HTTPException(status_code=404, detail=f"Transfer '{video_id}' not found.")
        return
    broker = _get_broker(request)
    b_entry = await broker.get_transfer(video_id) if broker is not None else None
    if b_entry is not None:
        if b_entry.get("owner_username") != current_user["username"]:
            raise HTTPException(status_code=404, detail=f"Transfer '{video_id}' not found.")
        return
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(video_id) if repo is not None else None
    if video is not None:
        if not _video_belongs_to_user(video, current_user, app_settings):
            raise HTTPException(status_code=404, detail=f"Transfer '{video_id}' not found.")
        return
    raise HTTPException(status_code=404, detail=f"Transfer '{video_id}' not found.")


@router.post("/transfers/{video_id}/pause")
async def pause_transfer_route(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Pause an active torrent transfer."""
    clean_id = validate_video_id(video_id)
    await _ensure_transfer_owner(request, clean_id, current_user)
    try:
        from backend.routes.discover import pause_torrent_transfer
    except ImportError:
        from routes.discover import pause_torrent_transfer
    return await pause_torrent_transfer(request, clean_id)


@router.post("/transfers/{video_id}/resume")
async def resume_transfer_route(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Resume a paused torrent transfer."""
    clean_id = validate_video_id(video_id)
    await _ensure_transfer_owner(request, clean_id, current_user)
    try:
        from backend.routes.discover import resume_torrent_transfer
    except ImportError:
        from routes.discover import resume_torrent_transfer
    return await resume_torrent_transfer(request, clean_id)


@router.delete("/transfers/{video_id}")
async def cancel_transfer_route(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Cancel an active transfer or dismiss a failed/stopped transfer and clean temp files."""
    clean_id = validate_video_id(video_id)
    await _ensure_transfer_owner(request, clean_id, current_user)
    try:
        from backend.routes.discover import cancel_torrent_transfer
    except ImportError:
        from routes.discover import cancel_torrent_transfer
    return await cancel_torrent_transfer(request, clean_id, current_user=current_user)


@router.post("/upload")
async def upload_local_media(
    request: Request,
    file: UploadFile = File(...),
    folder_path: str = Form(""),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Upload a video file directly from browser drag-and-drop into local storage."""
    _assert_can_write(current_user)
    app_settings = _get_settings(request)
    try:
        content_len = max(0, int(request.headers.get("content-length") or 0))
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid Content-Length header.") from exc
    _ensure_ssd_reserve_available(app_settings, incoming_bytes=content_len)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    transfers = _get_transfers(request)

    raw_name = Path(file.filename or "uploaded_video.mp4").name
    ext = Path(raw_name).suffix.lower()
    if ext not in MEDIA_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported media extension '{ext}'. Allowed: {', '.join(sorted(MEDIA_EXTENSIONS))}",
        )

    clean_folder = "/".join(
        seg.strip() for seg in str(folder_path or "").replace("\\", "/").split("/")
        if seg.strip() and seg.strip() not in (".", "..")
    )
    target_dir = (app_settings.videos_dir / clean_folder) if clean_folder else app_settings.videos_dir
    validate_storage_path(target_dir, storage_dir=app_settings.storage_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    video_id = str(uuid.uuid4())
    dest_path = target_dir / f"{video_id}{ext}"
    part_path = target_dir / f"{video_id}.{uuid.uuid4().hex}.part"

    transfers[video_id] = {
        "video_id": video_id,
        "owner_username": current_user["username"],
        "title": Path(raw_name).stem,
        "source": "UPLOAD",
        "status": "DOWNLOADING",
        "stage": "Receiving uploaded file",
        "downloaded_bytes": 0,
        "total_bytes": 0,
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    written = 0
    next_reserve_check = 16 * 1024 * 1024
    try:
        fh = await asyncio.to_thread(open, part_path, "wb")
        try:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                await asyncio.to_thread(fh.write, chunk)
                written += len(chunk)
                if written >= next_reserve_check:
                    _ensure_ssd_reserve_available(app_settings, incoming_bytes=0)
                    next_reserve_check = written + 16 * 1024 * 1024
                transfers[video_id]["downloaded_bytes"] = written
        finally:
            await asyncio.to_thread(fh.close)

        await asyncio.to_thread(os.replace, str(part_path), str(dest_path))
    except Exception as exc:
        if part_path.exists():
            part_path.unlink(missing_ok=True)
        transfers[video_id].update({"status": "FAILED", "error": str(exc)})
        raise HTTPException(status_code=500, detail=f"Upload failed: {exc}") from exc

    raw_stem = Path(raw_name).stem
    parsed_meta = parse_media_filename(raw_stem)
    doc = VideoModel(
        video_id=video_id,
        title=raw_stem,
        source="LOCAL",
        local_path=str(dest_path),
        file_size_bytes=written,
        status="LOCAL_READY",
        folder_path=clean_folder,
        owner_username=current_user["username"],
        media_type=parsed_meta.get("media_type"),
        series_name=parsed_meta.get("series_name"),
        season_number=parsed_meta.get("season_number"),
        episode_number=parsed_meta.get("episode_number"),
        release_year=parsed_meta.get("release_year"),
    ).model_dump()
    created = await repo.create_video(doc)

    broker = _get_broker(request)
    await broker.set_transfer(video_id, transfers[video_id])
    meta_job_payload = {
        "video_id": video_id,
        "local_path": str(dest_path),
        "owner_username": current_user["username"],
        "title": Path(raw_name).stem,
        "source": "UPLOAD",
    }
    await broker.enqueue_job(
        "extract_metadata",
        meta_job_payload,
        local_runner=lambda: run_extract_metadata_job(repo, app_settings, broker, meta_job_payload),
        force_local=_must_run_locally(request),
    )
    return {"status": "uploaded", "video": created}


class UploadToDriveRequest(BaseModel):
    folder_id: Optional[str] = None
    delete_local: bool = False


@router.post("/{video_id}/upload-drive")
async def upload_local_video_to_drive(
    video_id: str,
    request: Request,
    payload: Optional[UploadToDriveRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Stream a local video file to the current user's Google Drive folder."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found")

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
    if local_path is None or not local_path.is_file():
        raise HTTPException(status_code=400, detail="Local video file not available for upload.")

    username = current_user["username"]
    cfg = await drive_catalog.get_drive_config(username=username)
    auth_type = str(cfg.get("auth_type") or "").strip().lower()
    if auth_type == "api_key":
        raise HTTPException(
            status_code=400,
            detail="Active auth mode is API Key (read-only). Connect Google Sign-In in Google Drive first.",
        )

    provider = await _get_cloud_provider(request, username=username)
    if provider is None or not hasattr(provider, "upload_file"):
        raise HTTPException(
            status_code=400,
            detail="Google Drive is not configured. Open Google Drive and sign in first.",
        )

    req_folder = payload.folder_id if payload else None
    delete_local = bool(payload.delete_local) if payload else False
    target_folder = drive_catalog.extract_drive_id(req_folder) or (cfg.get("folder_id") or "").strip() or None
    if not target_folder:
        folders = cfg.get("drive_folders") or []
        if folders and isinstance(folders[0], dict):
            target_folder = (folders[0].get("folder_id") or "").strip() or None

    file_size = local_path.stat().st_size
    ext = local_path.suffix or ".mp4"
    raw_title = str(video.get("title") or clean_id).strip()
    upload_name = raw_title if raw_title.lower().endswith(ext.lower()) else f"{raw_title}{ext}"

    transfers = _get_transfers(request)
    transfer_key = f"gdrive-up-{clean_id}"
    if transfers.get(transfer_key, {}).get("status") == "DOWNLOADING":
        return {
            "status": "uploading",
            "video_id": clean_id,
            "transfer_id": transfer_key,
            "folder_id": target_folder or "root",
        }

    transfers[transfer_key] = {
        "video_id": transfer_key,
        "owner_username": username,
        "title": f"Drive Upload · {raw_title}",
        "source": "GDRIVE_UPLOAD",
        "status": "DOWNLOADING",
        "stage": "Starting Google Drive upload...",
        "downloaded_bytes": 0,
        "total_bytes": file_size,
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    broker = _get_broker(request)
    await broker.set_transfer(transfer_key, transfers[transfer_key])
    upload_job_payload = {
        "video_id": clean_id,
        "transfer_id": transfer_key,
        "owner_username": username,
        "local_path": str(local_path),
        "file_size_bytes": file_size,
        "upload_name": upload_name,
        "folder_id": target_folder,
        "delete_local": delete_local,
        "title": raw_title,
    }
    await broker.enqueue_job(
        "upload_drive",
        upload_job_payload,
        local_runner=lambda: run_upload_drive_job(
            repo, app_settings, broker, upload_job_payload, provider_override=provider
        ),
        force_local=_must_run_locally(request),
    )
    return {
        "status": "uploading",
        "video_id": clean_id,
        "transfer_id": transfer_key,
        "folder_id": target_folder or "root",
    }


@router.post("/bulk")
async def bulk_media_action(
    payload: BulkActionRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Apply a batch action (favorite, watch_later, watched, delete, download) to selected videos."""
    action = payload.action.strip().lower()
    allowed = {"delete", "favorite", "unfavorite", "watch_later", "unwatch_later", "watched", "unwatched", "download"}
    if action not in allowed:
        raise HTTPException(status_code=400, detail=f"Unsupported bulk action: {action}")

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    processed = 0
    failed: List[str] = []
    deleted_ids: Set[str] = set()

    for raw_id in payload.video_ids:
        try:
            clean_id = validate_video_id(raw_id)
            item = await repo.get_by_id(clean_id)
            if not item or not _video_belongs_to_user(item, current_user, app_settings):
                failed.append(raw_id)
                continue
            if action == "delete":
                await repo.delete_video(clean_id)
                _cleanup_video_disk_artifacts(app_settings, clean_id)
                if item.get("local_path"):
                    try:
                        p = validate_storage_path(item["local_path"], storage_dir=app_settings.storage_dir)
                        if p.is_file():
                            p.unlink()
                    except Exception:
                        pass
                deleted_ids.add(clean_id)
                processed += 1
            elif action in ("favorite", "unfavorite"):
                if await repo.update_video(clean_id, {"is_favorite": action == "favorite"}):
                    processed += 1
            elif action in ("watch_later", "unwatch_later"):
                if await repo.update_video(clean_id, {"watch_later": action == "watch_later"}):
                    processed += 1
            elif action in ("watched", "unwatched"):
                if await repo.update_video(clean_id, {"watched": action == "watched"}):
                    processed += 1
            elif action == "download":
                await download_cloud_media_to_local(clean_id, request, current_user=current_user)
                processed += 1
        except Exception:
            failed.append(raw_id)

    if deleted_ids:
        try:
            await remove_videos_from_all_continue_watching(repo, deleted_ids)
        except Exception:
            pass
        invalidate_storage_cache()

    return {"action": action, "processed": processed, "failed": failed}


@router.post("/clear-cache")
async def clear_cloud_local_cache(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Delete locally cached video payloads for GDRIVE items belonging to current user."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = _is_admin_user(current_user, app_settings)
    try:
        items, _ = await repo.list_videos(
            skip=0,
            limit=5000,
            owner_username=None if is_admin else current_user["username"],
            include_unowned=is_admin,
            include_hidden=True,
        )
    except TypeError:
        items, _ = await repo.list_videos(
            skip=0,
            limit=5000,
            owner_username=None if is_admin else current_user["username"],
            include_unowned=is_admin,
        )

    cleared_count = 0
    freed_bytes = 0
    for item in items:
        if item.get("source") != "GDRIVE" or not item.get("local_path"):
            continue
        try:
            lp = validate_storage_path(item["local_path"], storage_dir=app_settings.storage_dir)
            if lp.is_file():
                freed_bytes += lp.stat().st_size
                lp.unlink()
            await repo.update_video(item["video_id"], {"status": "REMOTE_ONLY", "local_path": None})
            cleared_count += 1
        except Exception:
            pass

    if cleared_count > 0:
        invalidate_storage_cache()

    return {"cleared_count": cleared_count, "freed_bytes": freed_bytes}


@router.get("/vault-info", include_in_schema=False)
async def get_secret_vault_info(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return the configured secret web vault route path for authenticated clients."""
    _assert_can_write(current_user)
    app_settings = _get_settings(request)
    slug = (getattr(app_settings, "SECRET_VAULT_SLUG", "vault-9x7k") or "vault-9x7k").strip() or "vault-9x7k"
    return {"vault_path": f"/v/{slug}"}


def _sanitize_rg_favorite_item(raw: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    gif_id = str(raw.get("id") or "").strip()
    hd_url = str(raw.get("hdUrl") or raw.get("hd_url") or "").strip()
    sd_url = str(raw.get("sdUrl") or raw.get("sd_url") or "").strip()
    if not gif_id or (not hd_url and not sd_url):
        return None
    tags_raw = raw.get("tags")
    tags = [str(t).strip()[:40] for t in tags_raw[:10] if str(t).strip()] if isinstance(tags_raw, list) else []
    return {
        "id": gif_id[:64],
        "hdUrl": hd_url[:512],
        "sdUrl": sd_url[:512],
        "posterUrl": str(raw.get("posterUrl") or "")[:512],
        "thumbnailUrl": str(raw.get("thumbnailUrl") or "")[:512],
        "duration": float(raw.get("duration") or 0),
        "views": int(raw.get("views") or 0),
        "likes": int(raw.get("likes") or 0),
        "hasAudio": bool(raw.get("hasAudio")),
        "userName": str(raw.get("userName") or "")[:80],
        "tags": tags,
        "niches": [str(n).strip()[:40] for n in (raw.get("niches") or [])[:6] if str(n).strip()],
        "createdAt": int(raw.get("createdAt") or 0),
    }


@router.get("/privacy-prefs", include_in_schema=False)
async def get_user_privacy_prefs(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_privacy_{current_user['username']}")
    if not isinstance(stored, dict):
        return PrivacyPrefsPayload().model_dump()
    return {
        "lock_enabled": bool(stored.get("lock_enabled", False)),
        "pin_hash": str(stored.get("pin_hash") or ""),
        "biometric_enabled": bool(stored.get("biometric_enabled", False)),
        "recents_blackout": bool(stored.get("recents_blackout", False)),
        "panic_enabled": bool(stored.get("panic_enabled", True)),
    }


@router.put("/privacy-prefs", include_in_schema=False)
async def save_user_privacy_prefs(
    payload: PrivacyPrefsPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    doc = {
        "lock_enabled": bool(payload.lock_enabled),
        "pin_hash": str(payload.pin_hash or "")[:128],
        "biometric_enabled": bool(payload.biometric_enabled),
        "recents_blackout": bool(payload.recents_blackout),
        "panic_enabled": bool(payload.panic_enabled),
    }
    await repo.save_setting(f"user_privacy_{current_user['username']}", doc)
    return doc


@router.get("/rg-favorites", include_in_schema=False)
async def get_user_rg_favorites(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_rg_favorites_{current_user['username']}")
    raw_items = stored.get("items") if isinstance(stored, dict) else []
    items = []
    if isinstance(raw_items, list):
        for entry in raw_items:
            clean = _sanitize_rg_favorite_item(entry)
            if clean is not None:
                items.append(clean)
    return {"items": items, "count": len(items)}


@router.put("/rg-favorites", include_in_schema=False)
async def save_user_rg_favorites(
    payload: RgFavoritesPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    seen_ids = set()
    cleaned: List[Dict[str, Any]] = []
    for entry in (payload.items or [])[:300]:
        clean = _sanitize_rg_favorite_item(entry)
        if clean is None or clean["id"] in seen_ids:
            continue
        seen_ids.add(clean["id"])
        cleaned.append(clean)
    await repo.save_setting(
        f"user_rg_favorites_{current_user['username']}",
        {"items": cleaned},
    )
    return {"items": cleaned, "count": len(cleaned)}


def _sanitize_browser_bookmarks(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw[:200]:
        if not isinstance(entry, dict):
            continue
        url = str(entry.get("url") or "").strip()[:1024]
        if not url:
            continue
        out.append({
            "id": str(entry.get("id") or "")[:64] or f"bm-{len(out)}",
            "url": url,
            "title": str(entry.get("title") or "")[:200],
            "addedAt": int(entry.get("addedAt") or 0),
        })
    return out


def _sanitize_browser_history(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw[:150]:
        if not isinstance(entry, dict):
            continue
        url = str(entry.get("url") or "").strip()[:1024]
        if not url:
            continue
        out.append({
            "id": str(entry.get("id") or "")[:64] or f"h-{len(out)}",
            "url": url,
            "title": str(entry.get("title") or "")[:200],
            "visitedAt": int(entry.get("visitedAt") or 0),
        })
    return out


def _sanitize_browser_speed_dials(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for entry in raw[:60]:
        if not isinstance(entry, dict):
            continue
        url = str(entry.get("url") or "").strip()[:1024]
        label = str(entry.get("label") or "").strip()[:80]
        if not url or not label:
            continue
        item: Dict[str, Any] = {
            "id": str(entry.get("id") or "")[:64] or f"dial-{len(out)}",
            "label": label,
            "url": url,
            "short": str(entry.get("short") or "")[:8],
            "color": str(entry.get("color") or "#6366f1")[:32],
        }
        folder = str(entry.get("folder") or "").strip()[:40]
        if folder:
            item["folder"] = folder
        out.append(item)
    return out


def _sanitize_browser_prefs(raw: Any) -> Dict[str, Any]:
    data = raw if isinstance(raw, dict) else {}
    return {
        "autoMute": bool(data.get("autoMute", True)),
        "autoSkipGates": bool(data.get("autoSkipGates", True)),
        "strictPopupLock": bool(data.get("strictPopupLock", True)),
        "searchEngine": str(data.get("searchEngine") or "ddg").strip()[:32] or "ddg",
    }


def _normalize_browser_doc(stored: Any) -> Dict[str, Any]:
    doc = stored if isinstance(stored, dict) else {}
    return {
        "has_saved": bool(doc.get("has_saved", False)),
        "bookmarks": _sanitize_browser_bookmarks(doc.get("bookmarks")),
        "history": _sanitize_browser_history(doc.get("history")),
        "speed_dials": _sanitize_browser_speed_dials(doc["speed_dials"]) if doc.get("speed_dials") is not None else None,
        "prefs": _sanitize_browser_prefs(doc["prefs"]) if isinstance(doc.get("prefs"), dict) else None,
        "lifetime_blocked": max(0, int(doc.get("lifetime_blocked") or 0)),
    }


def _normalize_app_prefs_doc(stored: Any) -> Dict[str, Any]:
    doc = stored if isinstance(stored, dict) else {}
    vm = str(doc.get("web_view_mode") or "grid").strip().lower()
    if vm not in {"grid", "list", "folders"}:
        vm = "grid"
    theme = str(doc.get("web_theme") or "dark").strip().lower()
    if theme not in {"dark", "light"}:
        theme = "dark"
    return {
        "has_saved": bool(doc.get("has_saved", False)),
        "rg_trans_focus": bool(doc.get("rg_trans_focus", True)),
        "web_view_mode": vm,
        "web_autoplay_next": bool(doc.get("web_autoplay_next", True)),
        "web_theme": theme,
        "dismissed_update_commit": str(doc.get("dismissed_update_commit") or "")[:128],
    }


@router.get("/user-prefs/browser", include_in_schema=False)
async def get_user_browser_data(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_browser_data_{current_user['username']}")
    return _normalize_browser_doc(stored)


@router.put("/user-prefs/browser", include_in_schema=False)
async def save_user_browser_data(
    payload: BrowserDataPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    key = f"user_browser_data_{current_user['username']}"
    current = _normalize_browser_doc(await repo.get_setting(key))
    if payload.bookmarks is not None:
        current["bookmarks"] = _sanitize_browser_bookmarks(payload.bookmarks)
    if payload.history is not None:
        current["history"] = _sanitize_browser_history(payload.history)
    if payload.speed_dials is not None:
        current["speed_dials"] = _sanitize_browser_speed_dials(payload.speed_dials)
    if payload.prefs is not None:
        current["prefs"] = _sanitize_browser_prefs(payload.prefs)
    if payload.lifetime_blocked is not None:
        current["lifetime_blocked"] = max(0, int(payload.lifetime_blocked))
    current["has_saved"] = True
    await repo.save_setting(key, current)
    return current


@router.get("/user-prefs/app", include_in_schema=False)
async def get_user_app_prefs(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_app_prefs_{current_user['username']}")
    return _normalize_app_prefs_doc(stored)


@router.put("/user-prefs/app", include_in_schema=False)
async def save_user_app_prefs(
    payload: AppPrefsPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    key = f"user_app_prefs_{current_user['username']}"
    current = _normalize_app_prefs_doc(await repo.get_setting(key))
    if payload.rg_trans_focus is not None:
        current["rg_trans_focus"] = bool(payload.rg_trans_focus)
    if payload.web_view_mode is not None:
        vm = str(payload.web_view_mode).strip().lower()
        current["web_view_mode"] = vm if vm in {"grid", "list", "folders"} else "grid"
    if payload.web_autoplay_next is not None:
        current["web_autoplay_next"] = bool(payload.web_autoplay_next)
    if payload.web_theme is not None:
        th = str(payload.web_theme).strip().lower()
        current["web_theme"] = th if th in {"dark", "light"} else "dark"
    if payload.dismissed_update_commit is not None:
        current["dismissed_update_commit"] = str(payload.dismissed_update_commit)[:128]
    current["has_saved"] = True
    await repo.save_setting(key, current)
    return current


@router.get("/travel-pack-manifest", include_in_schema=False)
async def get_travel_pack_manifest(
    request: Request,
    limit: int = Query(40, ge=1, le=80),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return prioritized server RG favorites + ready hidden vault videos for offline caching."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    username = current_user["username"]
    is_admin = _is_admin_user(current_user, app_settings)

    manifest: List[Dict[str, Any]] = []
    seen_keys = set()

    # 1. Server-synced RG favorites first
    stored_favs = await repo.get_setting(f"user_rg_favorites_{username}")
    raw_favs = stored_favs.get("items") if isinstance(stored_favs, dict) else []
    if isinstance(raw_favs, list):
        for raw in raw_favs:
            clean = _sanitize_rg_favorite_item(raw)
            if clean is None:
                continue
            key = f"rg:{clean['id']}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            stream_url = clean["hdUrl"] or clean["sdUrl"]
            fallback_url = clean["sdUrl"] or clean["hdUrl"]
            manifest.append(
                {
                    "id": clean["id"],
                    "source": "rg",
                    "title": (f"@{clean['userName']}" if clean["userName"] else f"RG {clean['id']}"),
                    "url": stream_url,
                    "fallback_url": fallback_url,
                    "poster_url": clean.get("posterUrl") or clean.get("thumbnailUrl") or "",
                    "duration": float(clean.get("duration") or 0),
                    "user_name": clean.get("userName") or "",
                    "tags": clean.get("tags") or [],
                    "needs_auth": False,
                }
            )
            if len(manifest) >= limit:
                return {"items": manifest, "count": len(manifest), "max_items": limit}

    # 2. Hidden vault videos ready on server (smallest first so travel pack fills quickly)
    hidden_items, _ = await repo.list_videos(
        skip=0,
        limit=200,
        owner_username=None if is_admin else username,
        include_unowned=is_admin,
        only_hidden=True,
    )
    ready_hidden = [
        v
        for v in hidden_items
        if str(v.get("status") or "").upper() in ("LOCAL_READY", "READY")
    ]
    ready_hidden.sort(key=lambda v: (int(v.get("file_size_bytes") or 0) or 10**12))
    for v in ready_hidden:
        vid = str(v.get("video_id") or "").strip()
        if not vid:
            continue
        key = f"vault:{vid}"
        if key in seen_keys:
            continue
        seen_keys.add(key)
        manifest.append(
            {
                "id": vid,
                "source": "vault",
                "title": str(v.get("title") or "Vault Video"),
                "url": f"/api/media/{vid}/stream?download=1",
                "fallback_url": f"/api/media/{vid}/stream",
                "poster_url": str(v.get("poster_url") or ""),
                "duration": float(v.get("duration_seconds") or 0),
                "user_name": "vault",
                "tags": ["vault"],
                "needs_auth": True,
            }
        )
        if len(manifest) >= limit:
            break

    return {"items": manifest, "count": len(manifest), "max_items": limit}


class FollowedCreatorsPayload(BaseModel):
    creators: List[Dict[str, Any]] = Field(default_factory=list)


_ALLOWED_REDDIT_SUBS = {
    "tgirls": "Tgirls",
    "transporn": "transporn",
    "transonfemale": "TransOnFemale",
    "transonmale": "TransOnMale",
    "shemales": "shemales",
    "traps": "traps",
}
_RG_ID_EXTRACT_RE = re.compile(
    r"redgifs\.com/(?:watch|ifr)/([a-z0-9]+)|thumbs\d*\.redgifs\.com/([A-Za-z0-9_-]+?)(?:-\w+)?\.(?:mp4|jpg|webp)",
    re.IGNORECASE,
)


@router.get("/followed-creators", include_in_schema=False)
async def get_followed_creators(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    stored = await repo.get_setting(f"user_followed_creators_{current_user['username']}")
    raw = stored.get("creators") if isinstance(stored, dict) else []
    clean: List[Dict[str, Any]] = []
    if isinstance(raw, list):
        for entry in raw:
            if not isinstance(entry, dict):
                continue
            handle = str(entry.get("handle") or "").strip().lstrip("@")
            src = str(entry.get("source") or "rg").strip().lower()
            if handle:
                clean.append({
                    "handle": handle[:80],
                    "source": src[:20],
                    "added_at": int(entry.get("added_at") or 0),
                })
    return {"creators": clean}


@router.put("/followed-creators", include_in_schema=False)
async def save_followed_creators(
    payload: FollowedCreatorsPayload,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    seen: Set[str] = set()
    cleaned: List[Dict[str, Any]] = []
    for entry in (payload.creators or [])[:100]:
        if not isinstance(entry, dict):
            continue
        handle = str(entry.get("handle") or "").strip().lstrip("@")
        src = str(entry.get("source") or "rg").strip().lower() or "rg"
        key = f"{src}:{handle.lower()}"
        if not handle or key in seen:
            continue
        seen.add(key)
        cleaned.append({
            "handle": handle[:80],
            "source": src[:20],
            "added_at": int(entry.get("added_at") or int(time.time() * 1000)),
        })
    await repo.save_setting(
        f"user_followed_creators_{current_user['username']}",
        {"creators": cleaned},
    )
    return {"creators": cleaned, "count": len(cleaned)}


@router.get("/adult-feeds/eporner", include_in_schema=False)
async def fetch_eporner_trans_feed(
    query: str = Query("trans"),
    page: int = Query(1, ge=1, le=50),
    per_page: int = Query(24, ge=6, le=40),
    order: str = Query("top-weekly"),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Fetch trans-focused HD/4K videos via Eporner's official v2 JSON API (through server/VPN)."""
    _ = current_user
    clean_q = (query or "trans").strip()[:120] or "trans"
    if "trans" not in clean_q.lower() and "shemale" not in clean_q.lower() and "ts" not in clean_q.lower().split():
        clean_q = f"trans {clean_q}"
    safe_order = order if order in {"top-weekly", "top-monthly", "latest", "longest", "most-popular"} else "top-weekly"

    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(
                "https://www.eporner.com/api/v2/video/search/",
                params={
                    "query": clean_q,
                    "per_page": per_page,
                    "page": page,
                    "thumbsize": "big",
                    "order": safe_order,
                    "gay": 1,
                    "lq": 0,
                    "format": "json",
                },
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36"},
            )
            if resp.status_code != 200:
                raise HTTPException(status_code=502, detail=f"Eporner upstream HTTP {resp.status_code}")
            data = resp.json()
    except HTTPException:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"Eporner feed unavailable: {exc}") from exc

    videos = data.get("videos") if isinstance(data, dict) else []
    items: List[Dict[str, Any]] = []
    for v in videos or []:
        if not isinstance(v, dict) or not v.get("id") or not v.get("url"):
            continue
        def_thumb = (v.get("default_thumb") or {}).get("src") if isinstance(v.get("default_thumb"), dict) else ""
        kw = str(v.get("keywords") or "")
        tags = [t.strip() for t in kw.split(",") if t.strip()][:6]
        items.append({
            "id": str(v.get("id")),
            "title": str(v.get("title") or "Eporner Video"),
            "duration_sec": int(v.get("length_sec") or 0),
            "views": int(v.get("views") or 0),
            "rate": str(v.get("rate") or ""),
            "poster": str(def_thumb or ""),
            "embed_url": str(v.get("embed") or ""),
            "url": str(v.get("url")),
            "tags": tags,
        })
    return {
        "items": items,
        "page": page,
        "total_pages": int(data.get("total_pages") or 1) if isinstance(data, dict) else 1,
    }


@router.get("/adult-feeds/reddit", include_in_schema=False)
async def fetch_reddit_trans_feed(
    sub: str = Query("Tgirls"),
    sort: str = Query("hot"),
    limit: int = Query(30, ge=5, le=60),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Fetch & deduplicate trans clips from curated Reddit communities via server/VPN."""
    _ = current_user
    clean_sub = _ALLOWED_REDDIT_SUBS.get((sub or "Tgirls").strip().lower())
    if not clean_sub:
        raise HTTPException(status_code=400, detail="Unsupported subreddit selection.")
    safe_sort = sort if sort in {"hot", "top", "new"} else "hot"
    params: Dict[str, Any] = {"limit": limit, "raw_json": 1}
    if safe_sort == "top":
        params["t"] = "week"

    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(
                f"https://www.reddit.com/r/{clean_sub}/{safe_sort}.json",
                params=params,
                headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
                    "Accept": "application/json",
                },
            )
            if resp.status_code != 200:
                raise HTTPException(status_code=502, detail=f"Reddit upstream HTTP {resp.status_code}")
            data = resp.json()
    except HTTPException:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"Reddit feed unavailable: {exc}") from exc

    children = ((data.get("data") or {}).get("children") or []) if isinstance(data, dict) else []
    seen_canon: Set[str] = set()
    items: List[Dict[str, Any]] = []
    for child in children:
        post = child.get("data") if isinstance(child, dict) else None
        if not isinstance(post, dict) or post.get("stickied"):
            continue
        post_url = str(post.get("url_overridden_by_dest") or post.get("url") or "").strip()
        rg_match = _RG_ID_EXTRACT_RE.search(post_url)
        rg_id = (rg_match.group(1) or rg_match.group(2) or "").lower() if rg_match else ""

        reddit_video = ((post.get("secure_media") or {}).get("reddit_video") or {})
        fallback_mp4 = str(reddit_video.get("fallback_url") or "").strip() if isinstance(reddit_video, dict) else ""
        direct_mp4 = post_url if re.search(r"\.(?:mp4|webm|m4v)(?:[?#]|$)", post_url, re.I) else ""
        media_url = fallback_mp4 or direct_mp4

        if not rg_id and not media_url:
            continue

        canon_key = f"rg:{rg_id}" if rg_id else re.sub(r"[?#].*$", "", media_url)
        if canon_key in seen_canon:
            continue
        seen_canon.add(canon_key)

        poster = ""
        preview = post.get("preview")
        if isinstance(preview, dict):
            imgs = preview.get("images")
            if isinstance(imgs, list) and imgs and isinstance(imgs[0], dict):
                poster = str((imgs[0].get("source") or {}).get("url") or "")
        if not poster:
            thumb = str(post.get("thumbnail") or "")
            if thumb.startswith("http"):
                poster = thumb

        items.append({
            "id": str(post.get("id") or canon_key),
            "canonical_key": canon_key,
            "source": "reddit",
            "title": str(post.get("title") or clean_sub),
            "author": str(post.get("author") or "reddit"),
            "subreddit": clean_sub,
            "score": int(post.get("score") or 0),
            "url": f"https://www.reddit.com{post.get('permalink', '')}",
            "media_url": media_url,
            "poster_url": poster,
            "rg_id": rg_id,
            "is_video": True,
        })

    return {"items": items, "subreddit": clean_sub, "count": len(items)}


@router.get("/folders")
async def list_media_folders(
    request: Request,
    include_hidden: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return folder/collection summaries aggregated from the user's catalog."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = _is_admin_user(current_user, app_settings)
    items, _ = await repo.list_videos(
        skip=0,
        limit=5000,
        owner_username=None if is_admin else current_user["username"],
        include_unowned=is_admin,
        include_hidden=include_hidden,
    )
    folder_map: Dict[str, Dict[str, Any]] = {}
    internal_id_folder_re = re.compile(r"^(?:discover|stremio)-[0-9a-f]{8,}(?:-\d+)?$", re.IGNORECASE)
    for item in items:
        raw_fp = (item.get("folder_path") or "").strip().strip("/")
        if not raw_fp:
            continue
        first_seg = raw_fp.split("/")[0]
        if internal_id_folder_re.match(raw_fp) or internal_id_folder_re.match(first_seg):
            fp = "Downloads"
        else:
            fp = raw_fp
        if fp not in folder_map:
            folder_map[fp] = {
                "path": fp,
                "name": fp.split("/")[-1],
                "count": 0,
                "poster_url": item.get("poster_url"),
            }
        folder_map[fp]["count"] += 1
        if not folder_map[fp]["poster_url"] and item.get("poster_url"):
            folder_map[fp]["poster_url"] = item.get("poster_url")
    folders = sorted(folder_map.values(), key=lambda x: x["path"].lower())
    return {"folders": folders}


@router.get("/{video_id}")
async def get_media_detail(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Retrieve detailed metadata for a single video item."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item or not _video_belongs_to_user(item, current_user, app_settings):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Media item with ID '{clean_id}' was not found.",
        )
    enriched = dict(item)
    enriched["direct_play_compatible"] = is_direct_play_compatible(enriched)
    return enriched


@router.delete("/{video_id}")
async def delete_media_item(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Delete a media item and its associated metadata."""
    _assert_can_write(current_user)
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item or not _video_belongs_to_user(item, current_user, app_settings):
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

    try:
        await remove_videos_from_all_continue_watching(repo, {clean_id})
    except Exception:
        pass
    invalidate_storage_cache()

    return {"deleted": True, "video_id": clean_id}


@router.post("/{video_id}/progress")
async def save_watch_progress(
    video_id: str,
    payload: WatchProgressRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Persist playback resume position and watched flag for a video."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item or not _video_belongs_to_user(item, current_user, app_settings):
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
    if not updated:
        raise HTTPException(status_code=404, detail=f"Media item with ID '{clean_id}' was not found.")
    return {
        "video_id": clean_id,
        "last_position_seconds": updated.get("last_position_seconds", pos),
        "watched": updated.get("watched", watched),
        "duration_seconds": updated.get("duration_seconds", duration),
    }


@router.post("/{video_id}/flags")
async def update_media_flags(
    video_id: str,
    payload: MediaFlagsRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Update favorite, watch_later, watched, or folder_path flags."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    item = await repo.get_by_id(clean_id)
    if not item or not _video_belongs_to_user(item, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Media item with ID '{clean_id}' was not found.")
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        return item

    updated = await repo.update_video(clean_id, updates)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Media item with ID '{clean_id}' was not found.")
    return updated


@router.post("/{video_id}/download")
async def download_cloud_media_to_local(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Download a remote Drive video into local persistent storage for offline/fast playback."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    transfers = _get_transfers(request)

    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    # Fast-path: already downloaded to local storage
    existing_local: Optional[Path] = None
    if video.get("local_path"):
        try:
            cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
            if cand.is_file():
                existing_local = cand
        except HTTPException:
            existing_local = None
    if existing_local is None:
        for ext_cand in (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts"):
            cand = app_settings.videos_dir / f"{clean_id}{ext_cand}"
            if cand.is_file():
                existing_local = cand
                break
    if existing_local is not None and existing_local.is_file():
        if video.get("status") != "LOCAL_READY":
            await repo.update_video(
                clean_id, {"status": "LOCAL_READY", "local_path": str(existing_local)}
            )
        return {"status": "already_ready", "video_id": clean_id}

    broker = _get_broker(request)
    existing_transfer = transfers.get(clean_id) or await broker.get_transfer(clean_id)
    if existing_transfer and existing_transfer.get("status") in ("DOWNLOADING", "PROCESSING"):
        return {"status": "already_downloading", "video_id": clean_id}

    _ensure_ssd_reserve_available(app_settings, incoming_bytes=int(video.get("file_size_bytes") or 0))

    drive_file_id = video.get("drive_file_id")
    if not drive_file_id:
        raise HTTPException(status_code=400, detail="Video is not linked to a cloud file.")

    cloud_owner = (video.get("owner_username") or "").strip() or current_user["username"]
    provider = await _get_cloud_provider(
        request,
        username=cloud_owner,
        account_id=video.get("drive_account_id"),
        account_email=video.get("drive_account_email"),
    )
    if provider is None:
        raise HTTPException(
            status_code=400,
            detail="Google Drive credentials are not configured.",
        )

    title = video.get("title", clean_id)
    ext = Path(title).suffix.lower()
    if ext not in MEDIA_EXTENSIONS:
        ext = ".mp4"
    dest_path = app_settings.videos_dir / f"{clean_id}{ext}"

    await repo.update_video(clean_id, {"status": "DOWNLOADING"})
    transfers[clean_id] = {
        "video_id": clean_id,
        "owner_username": current_user["username"],
        "title": title,
        "source": "GDRIVE",
        "status": "DOWNLOADING",
        "stage": "Downloading from Google Drive",
        "downloaded_bytes": 0,
        "total_bytes": int(video.get("file_size_bytes") or 0),
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "percentage": 0.0,
        "error": None,
        "updated_at": datetime.utcnow().isoformat(),
    }

    await broker.set_transfer(clean_id, transfers[clean_id])
    download_job_payload = {
        "video_id": clean_id,
        "owner_username": cloud_owner,
        "drive_file_id": drive_file_id,
        "drive_account_id": video.get("drive_account_id"),
        "drive_account_email": video.get("drive_account_email"),
        "dest_path": str(dest_path),
        "title": title,
        "file_size_bytes": int(video.get("file_size_bytes") or 0),
    }
    await broker.enqueue_job(
        "download_drive",
        download_job_payload,
        local_runner=lambda: run_download_drive_job(
            repo, app_settings, broker, download_job_payload, provider_override=provider
        ),
        force_local=_must_run_locally(request),
    )
    return {"status": "queued", "video_id": clean_id}


@router.post("/{video_id}/probe")
async def probe_and_extract_tracks(
    video_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Re-probe a local media file and extract audio/subtitle tracks & sprites."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    local_path = None
    if video.get("local_path"):
        cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
        if cand.is_file():
            local_path = cand
    if not local_path:
        for ext in MEDIA_EXTENSIONS:
            cand = app_settings.videos_dir / f"{clean_id}{ext}"
            if cand.is_file():
                local_path = cand
                break

    if not local_path:
        raise HTTPException(
            status_code=400,
            detail="Track probing requires a locally downloaded file. Save the video locally first.",
        )

    await _extract_and_save_metadata(repo, app_settings, clean_id, local_path)
    updated = await repo.get_by_id(clean_id)
    return updated or video


def _build_download_disposition(
    video: Dict[str, Any],
    local_path: Optional[Path] = None,
    mime_type: str = "video/mp4",
) -> str:
    """Build an RFC 5987 safe Content-Disposition attachment header for device downloads."""
    raw_name = str(video.get("title") or video.get("video_id") or "video").strip()
    clean_name = re.sub(r'[\\/:*?"<>|\r\n]+', "_", raw_name).strip(" .") or "video"

    valid_exts = (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts")
    lower = clean_name.lower()
    has_ext = any(lower.endswith(ext) for ext in valid_exts)
    if not has_ext:
        if local_path is not None and local_path.suffix.lower() in valid_exts:
            ext = local_path.suffix.lower()
        else:
            mime_map = {
                "video/x-matroska": ".mkv",
                "video/webm": ".webm",
                "video/quicktime": ".mov",
                "video/x-msvideo": ".avi",
                "video/mp2t": ".ts",
                "video/x-m4v": ".m4v",
            }
            ext = mime_map.get((mime_type or "").lower().split(";")[0].strip(), ".mp4")
        clean_name = f"{clean_name}{ext}"

    ascii_fallback = (
        clean_name.encode("ascii", "ignore").decode("ascii").replace('"', "_") or "video.mp4"
    )
    quoted_utf8 = quote(clean_name, safe="")
    return f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quoted_utf8}'


@router.api_route("/{video_id}/stream", methods=["GET", "HEAD"])
async def stream_media(
    video_id: str,
    request: Request,
    download: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Stream media file using RFC 9110 HTTP Range progressive streaming.

    Supports both local files and transparent proxy streaming from cloud storage.
    """
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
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
        for ext in (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts"):
            cand = app_settings.videos_dir / f"{clean_id}{ext}"
            if cand.is_file():
                local_path = cand
                break

    range_header = request.headers.get("range") or request.headers.get("Range")

    # Local file streaming (non-blocking)
    if local_path and local_path.is_file():
        file_size = local_path.stat().st_size
        mime_type = get_media_mime_type(local_path.name)
        cache_control = "no-store" if download else "private, max-age=3600"
        base_headers: Dict[str, str] = {
            "Content-Type": mime_type,
            "Accept-Ranges": "bytes",
            "Cache-Control": cache_control,
            "ETag": f'"{clean_id}-{file_size}"',
            "X-Content-Type-Options": "nosniff",
        }
        if download:
            base_headers["Content-Disposition"] = _build_download_disposition(
                video, local_path=local_path, mime_type=mime_type
            )

        if request.method == "HEAD":
            return PlainResponse(
                content=b"",
                status_code=status.HTTP_200_OK,
                headers={
                    **base_headers,
                    "Content-Length": str(file_size),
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
                headers={**base_headers, "Content-Length": "0"},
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
                    **base_headers,
                    "Content-Length": str(file_size),
                },
            )

        start, end = byte_range
        content_length = end - start + 1
        return StreamingResponse(
            _async_file_reader(local_path, start=start, length=content_length),
            status_code=status.HTTP_206_PARTIAL_CONTENT,
            headers={
                **base_headers,
                "Content-Range": format_content_range(start, end, file_size),
                "Content-Length": str(content_length),
            },
        )

    # Cloud / StorageProvider proxy streaming
    cloud_owner = (video.get("owner_username") or "").strip() or current_user["username"]
    storage_provider = await _get_cloud_provider(
        request,
        username=cloud_owner,
        account_id=video.get("drive_account_id"),
        account_email=video.get("drive_account_email"),
    )
    drive_file_id = video.get("drive_file_id")

    if storage_provider and drive_file_id:
        try:
            meta = await drive_stream_accelerator.get_metadata_cached(storage_provider, drive_file_id)
            file_size = meta.size
            mime_type = meta.mime_type or "video/mp4"
            cache_control = "no-store" if download else "private, max-age=3600"
            cloud_base_headers: Dict[str, str] = {
                "Content-Type": mime_type,
                "Accept-Ranges": "bytes",
                "Cache-Control": cache_control,
                "ETag": f'"{clean_id}-{file_size}"',
                "X-Content-Type-Options": "nosniff",
                "X-Cloud-Stream": "gdrive",
            }
            if download:
                cloud_base_headers["Content-Disposition"] = _build_download_disposition(
                    video, local_path=None, mime_type=mime_type
                )

            if request.method == "HEAD":
                return PlainResponse(
                    content=b"",
                    status_code=status.HTTP_200_OK,
                    headers={
                        **cloud_base_headers,
                        "Content-Length": str(file_size),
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
                    headers={**cloud_base_headers, "Content-Length": "0"},
                )

            try:
                byte_range = select_byte_range(
                    range_header, file_size, CLOUD_STREAM_BURST_BYTES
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
                    **cloud_base_headers,
                    "X-Stream-Cache": (
                        "hit"
                        if drive_stream_accelerator.is_range_cached(
                            storage_provider, drive_file_id, start
                        )
                        else "miss"
                    ),
                    "Content-Length": str(file_size),
                }
            else:
                start, end = byte_range
                content_length = end - start + 1
                status_code = status.HTTP_206_PARTIAL_CONTENT
                headers = {
                    **cloud_base_headers,
                    "X-Stream-Cache": (
                        "hit"
                        if drive_stream_accelerator.is_range_cached(
                            storage_provider, drive_file_id, start
                        )
                        else "miss"
                    ),
                    "Content-Range": format_content_range(start, end, file_size),
                    "Content-Length": str(content_length),
                }

            async def cloud_stream():
                async for chunk in drive_stream_accelerator.stream_range_fast(
                    storage_provider,
                    drive_file_id,
                    start,
                    end,
                    file_size,
                    video_id=clean_id,
                ):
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
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Response:
    """Stream an isolated audio track for HTML5 multi-track companion audio sync."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    if track_index < 0:
        raise HTTPException(status_code=400, detail="Invalid audio track index")

    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id) if repo is not None else None
    if video is not None and not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")
    if video is None and not getattr(app_settings, "DISABLE_AUTH", False) and not _is_admin_user(current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    audio_path = resolve_metadata_asset(
        clean_id, f"audio_track_{track_index}.m4a", storage_dir=app_settings.storage_dir
    )
    needs_extract = await _is_audio_m4a_corrupt(audio_path)
    if needs_extract:
        # On-demand extraction / self-healing fallback for missing or corrupt .m4a tracks
        lock_key = f"{clean_id}:{track_index}"
        lock = _AUDIO_EXTRACT_LOCKS.setdefault(lock_key, asyncio.Lock())
        try:
            async with lock:
                still_bad = await _is_audio_m4a_corrupt(audio_path)
                if still_bad:
                    if audio_path.is_file():
                        try:
                            audio_path.unlink()
                            _VALIDATED_M4A_CACHE.pop(str(audio_path), None)
                        except OSError:
                            pass
                    if video is None and repo is not None:
                        video = await repo.get_by_id(clean_id)
                    local_video: Optional[Path] = None
                    if video and video.get("local_path"):
                        try:
                            cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
                            if cand.is_file():
                                local_video = cand
                        except HTTPException:
                            local_video = None
                    if local_video is None:
                        for ext in MEDIA_EXTENSIONS:
                            cand = app_settings.videos_dir / f"{clean_id}{ext}"
                            if cand.is_file():
                                local_video = cand
                                break
                    if local_video is not None and video:
                        tracks = video.get("audio_tracks") or []
                        codec = ""
                        if 0 <= track_index < len(tracks):
                            codec = str(tracks[track_index].get("codec") or "")
                        await extract_single_audio_track(
                            local_video, audio_path.parent, track_index, codec=codec
                        )
                        _VALIDATED_M4A_CACHE.pop(str(audio_path), None)
        finally:
            if not lock.locked() and _AUDIO_EXTRACT_LOCKS.get(lock_key) is lock:
                _AUDIO_EXTRACT_LOCKS.pop(lock_key, None)

    if await _is_audio_m4a_corrupt(audio_path):
        raise HTTPException(
            status_code=404,
            detail=f"Audio track {track_index} for video '{clean_id}' not found.",
        )

    file_size = audio_path.stat().st_size
    etag = f'"{clean_id}-a{track_index}-{file_size}"'
    range_header = request.headers.get("range") or request.headers.get("Range")

    if request.method == "HEAD":
        return PlainResponse(
            content=b"",
            status_code=200,
            headers={
                "Content-Type": "audio/mp4",
                "Content-Length": str(file_size),
                "Accept-Ranges": "bytes",
                "Cache-Control": "private, max-age=3600",
                "ETag": etag,
            },
        )

    try:
        byte_range = select_byte_range(range_header, file_size, AUDIO_STREAM_BURST_BYTES)
    except UnsatisfiableRange:
        return PlainResponse(
            status_code=416, headers={"Content-Range": f"bytes */{file_size}"}
        )

    if byte_range is None:
        return FileResponse(
            audio_path,
            media_type="audio/mp4",
            headers={
                "Accept-Ranges": "bytes",
                "Cache-Control": "private, max-age=3600",
                "ETag": etag,
            },
        )

    start, end = byte_range
    content_length = end - start + 1

    return StreamingResponse(
        _async_file_reader(
            audio_path, start=start, length=content_length, chunk_size=AUDIO_READ_CHUNK_BYTES
        ),
        status_code=206,
        headers={
            "Content-Type": "audio/mp4",
            "Content-Range": format_content_range(start, end, file_size),
            "Content-Length": str(content_length),
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=3600",
            "ETag": etag,
        },
    )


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

    vtt_path = resolve_metadata_asset(
        clean_id, "thumbnails.vtt", storage_dir=app_settings.storage_dir
    )
    sprites_path = resolve_metadata_asset(
        clean_id, "sprites.jpg", storage_dir=app_settings.storage_dir
    )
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
                            info = await probe_video(src_file)
                            dur = float(info.get("duration") or 0.0)
                        if dur > 0:
                            ok, _, _ = await generate_vtt_sprites(src_file, meta_dir, vid, dur)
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
            headers={
                "X-Sprites-Status": "generating"
                if clean_id in _SPRITE_GEN_INFLIGHT
                else "unavailable"
            },
        )
    content = await asyncio.to_thread(vtt_path.read_text, encoding="utf-8")
    raw_qs = f"?{request.url.query}" if request.url.query else ""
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

    sprites_path = resolve_metadata_asset(
        clean_id, "sprites.jpg", storage_dir=app_settings.storage_dir
    )
    if not sprites_path.is_file():
        raise HTTPException(status_code=404, detail="Sprites not found")
    return FileResponse(sprites_path, media_type="image/jpeg")


class SubtitleFetchRequest(BaseModel):
    url: str
    language: str = "eng"
    label: str = "Subtitles"


class LocalHlsStartRequest(BaseModel):
    start_seconds: float = 0.0
    quality: str = "source"
    audio_track: Optional[int] = None


class PlaybackTelemetryRequest(BaseModel):
    video_id: str
    startup_ms: Optional[float] = None
    rebuffer_count: int = 0
    error_message: Optional[str] = None
    quality: str = "auto"
    platform: str = "web"


class MetadataEnrichRequest(BaseModel):
    query: Optional[str] = None
    year: Optional[int] = None
    media_type: Optional[str] = None
    force: bool = False
    clean_title: Optional[str] = None
    poster_url: Optional[str] = None
    imdb_id: Optional[str] = None
    tmdb_id: Optional[str] = None
    imdb_rating: Optional[str] = None
    release_year: Optional[int] = None
    overview: Optional[str] = None
    genres: Optional[List[str]] = None


@router.post("/enrich-library")
async def enrich_user_library(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Parse messy movie/TV filenames and enrich missing posters, ratings, and series tags."""
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = _is_admin_user(current_user, app_settings)
    items, _ = await repo.list_videos(
        skip=0,
        limit=200,
        owner_username=None if is_admin else current_user["username"],
        include_unowned=is_admin,
    )
    candidates = [
        v for v in items
        if (
            not v.get("imdb_id")
            or not v.get("poster_url")
            or str(v.get("poster_url") or "").startswith("/metadata/")
            or not v.get("media_type")
        )
    ][:40]
    sem = asyncio.Semaphore(4)

    async def _worker(vid: Dict[str, Any]) -> bool:
        async with sem:
            try:
                await enrich_video_record(repo, vid, app_settings)
                return True
            except Exception:
                return False

    results = await asyncio.gather(*[_worker(v) for v in candidates])
    enriched_count = sum(1 for ok in results if ok)
    return {"checked": len(candidates), "enriched": enriched_count}


@router.get("/{video_id}/metadata-search")
async def search_video_metadata_candidates(
    video_id: str,
    request: Request,
    q: Optional[str] = Query(None),
    media_type: str = Query("movie"),
    year: Optional[int] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Search TMDB/catalog candidates so users can fix wrong poster matches cleanly."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    parsed = parse_media_filename(video.get("title") or clean_id)
    query_str = (q or parsed.get("series_name") or parsed.get("clean_title") or "").strip()
    kind = media_type if media_type in ("movie", "series") else str(parsed.get("media_type") or "movie")
    candidates = await search_metadata_candidates(
        query_str,
        media_type=kind,
        release_year=year or parsed.get("release_year"),
        tmdb_api_key=getattr(app_settings, "TMDB_API_KEY", ""),
        catalog_url=getattr(app_settings, "CATALOG_PROVIDER_URL", "https://v3-cinemeta.strem.io"),
        limit=8,
    )
    return {"candidates": candidates}


@router.post("/{video_id}/metadata-enrich")
async def enrich_single_video(
    video_id: str,
    request: Request,
    payload: Optional[MetadataEnrichRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Parse title and fetch or apply poster/rating/episode metadata for a single video."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    explicit: Optional[Dict[str, Any]] = None
    if payload and (payload.clean_title or payload.poster_url or payload.imdb_id):
        explicit = {
            "clean_title": payload.clean_title,
            "poster_url": payload.poster_url,
            "imdb_id": payload.imdb_id,
            "tmdb_id": payload.tmdb_id,
            "imdb_rating": payload.imdb_rating,
            "release_year": payload.release_year,
            "overview": payload.overview,
            "genres": payload.genres or [],
            "media_type": payload.media_type,
        }
    return await enrich_video_record(
        repo,
        video,
        app_settings,
        force=bool(payload.force) if payload else False,
        override_query=payload.query if payload else None,
        override_year=payload.year if payload else None,
        override_media_type=payload.media_type if payload else None,
        explicit_candidate=explicit,
    )


@router.get("/{video_id}/subtitles/search")
async def search_subtitles_for_video(
    video_id: str,
    request: Request,
    q: Optional[str] = Query(None),
    lang: str = Query("eng"),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Search OpenSubtitles for matching subtitle files for this video."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    subs = await search_external_subtitles(
        video,
        query=(q or "").strip(),
        language=lang,
        opensubtitles_api_key=getattr(app_settings, "OPENSUBTITLES_API_KEY", ""),
        addon_url=getattr(app_settings, "OPENSUBTITLES_ADDON_URL", "https://opensubtitles-v3.strem.io"),
        catalog_url=getattr(app_settings, "CATALOG_PROVIDER_URL", "https://v3-cinemeta.strem.io"),
    )
    return {"subtitles": subs}


@router.post("/{video_id}/subtitles/fetch")
async def fetch_external_subtitle_to_video(
    video_id: str,
    payload: SubtitleFetchRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Download an external .srt/.vtt subtitle, convert to WebVTT, and attach to the video."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    try:
        safe_url = await asyncio.to_thread(validate_subtitle_url, payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    max_bytes = 5 * 1024 * 1024
    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=False) as client:
            cur_url = safe_url
            raw_text = ""
            for _ in range(4):
                resp = await client.get(cur_url)
                if 300 <= resp.status_code < 400 and resp.headers.get("location"):
                    next_url = str(getattr(resp, "url", cur_url).join(resp.headers["location"])) if hasattr(getattr(resp, "url", None), "join") else resp.headers["location"]
                    cur_url = await asyncio.to_thread(validate_subtitle_url, next_url)
                    continue
                resp.raise_for_status()
                cl_hdr = resp.headers.get("content-length") if isinstance(getattr(resp, "headers", None), dict) else None
                if cl_hdr:
                    try:
                        if int(cl_hdr) > max_bytes:
                            raise HTTPException(status_code=400, detail="Subtitle file exceeds 5 MB limit.")
                    except ValueError:
                        pass
                if len(resp.content) > max_bytes:
                    raise HTTPException(status_code=400, detail="Subtitle file exceeds 5 MB limit.")
                raw_text = resp.text
                break
            else:
                raise HTTPException(status_code=502, detail="Too many redirects downloading subtitle.")
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not download subtitle: {exc}") from exc

    vtt_text = srt_to_webvtt(raw_text)
    existing_tracks = list(video.get("subtitle_tracks") or [])
    used_indices = [
        int(t.get("track_index") if t.get("track_index") is not None else t.get("index", -1))
        for t in existing_tracks
        if isinstance(t, dict)
    ]
    next_idx = max([99, *used_indices]) + 1

    target_path = resolve_metadata_asset(
        clean_id, f"sub_track_{next_idx}.vtt", storage_dir=app_settings.storage_dir
    )
    target_path.parent.mkdir(parents=True, exist_ok=True)
    await asyncio.to_thread(target_path.write_text, vtt_text, encoding="utf-8")

    track_obj = {
        "index": next_idx,
        "track_index": next_idx,
        "language": (payload.language or "eng").strip() or "eng",
        "title": (payload.label or "External Subtitles").strip()[:80],
    }
    existing_tracks.append(track_obj)
    updated = await repo.update_video(clean_id, {"subtitle_tracks": existing_tracks})
    return {
        "track": track_obj,
        "subtitle_url": f"/api/media/{clean_id}/subtitles/{next_idx}",
        "video": updated or {**video, "subtitle_tracks": existing_tracks},
    }


def _resolve_local_media_path(video: Dict[str, Any], app_settings: Any) -> Optional[Path]:
    """Locate the verified local media file for a catalog video if present on disk."""
    clean_id = str(video.get("video_id") or "").strip()
    local_path: Optional[Path] = None
    if video.get("local_path"):
        try:
            cand = validate_storage_path(video["local_path"], storage_dir=app_settings.storage_dir)
            if cand.is_file():
                local_path = cand
        except HTTPException:
            local_path = None
    if local_path is None and clean_id:
        for ext in MEDIA_EXTENSIONS:
            cand = app_settings.videos_dir / f"{clean_id}{ext}"
            if cand.is_file():
                local_path = cand
                break
    return local_path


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
    sig_params = create_signed_media_params(
        clean_id, current_user["username"], scope="media", ttl_seconds=ttl
    )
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
            probe_info = await probe_video(local_path)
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


@router.post("/telemetry/playback")
async def record_playback_telemetry(
    payload: PlaybackTelemetryRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Record client playback startup latency, rebuffer count, or errors for Admin analytics."""
    event = playback_analytics.record_event(
        username=str(current_user.get("username") or "user"),
        video_id=payload.video_id,
        startup_ms=payload.startup_ms,
        rebuffer_count=payload.rebuffer_count,
        error_message=payload.error_message,
        quality=payload.quality,
        platform=payload.platform,
    )
    return {"recorded": True, "event": event}


@router.get("/admin/analytics")
async def admin_playback_analytics(
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Return server playback health metrics, bandwidth, and per-user storage quotas."""
    hls_mgr = getattr(request.app.state, "hls_manager", None)
    active_hls = len(getattr(hls_mgr, "sessions", {}) or {})
    transfers = _get_transfers(request)
    summary = playback_analytics.summary(active_hls_streams=active_hls, transfers=transfers)

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    default_quota = int(getattr(app_settings, "USER_STORAGE_QUOTA_BYTES", 50 * 1024 * 1024 * 1024) or (50 * 1024**3))
    user_buckets: Dict[str, Dict[str, Any]] = {}
    try:
        try:
            items, _ = await repo.list_videos(skip=0, limit=5000, include_hidden=True)
        except TypeError:
            items, _ = await repo.list_videos(skip=0, limit=5000)
        for item in items:
            owner = str(item.get("owner_username") or "admin")
            bucket = user_buckets.setdefault(
                owner,
                {
                    "username": owner,
                    "video_count": 0,
                    "local_bytes": 0,
                    "cloud_bytes": 0,
                    "total_bytes": 0,
                    "quota_bytes": default_quota,
                },
            )
            lp = str(item.get("local_path") or "")
            has_local = bool(lp) and Path(lp).is_file()
            is_cloud = str(item.get("status") or "").upper() == "REMOTE_ONLY"
            if has_local:
                sz = max(0, int(item.get("file_size_bytes") or 0))
                bucket["video_count"] += 1
                bucket["local_bytes"] += sz
                bucket["total_bytes"] += sz
            elif is_cloud:
                sz = max(0, int(item.get("file_size_bytes") or 0))
                bucket["video_count"] += 1
                bucket["cloud_bytes"] += sz
                bucket["total_bytes"] += sz
    except Exception:
        pass

    user_storage = sorted(user_buckets.values(), key=lambda x: x["total_bytes"], reverse=True)
    return {**summary, "user_storage": user_storage}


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


@router.post("/deduplicate")
async def deduplicate_library(
    request: Request,
    include_hidden: bool = Query(True),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove duplicate titles, identical file fingerprints, and perceptual dHash copies."""
    try:
        from backend.routes.discover import _canonical_media_key
    except ImportError:
        from routes.discover import _canonical_media_key

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = current_user.get("role") == "admin" or getattr(app_settings, "DISABLE_AUTH", False)
    cur_user = str(current_user.get("username") or "").strip()
    all_items, _ = await repo.list_videos(
        skip=0,
        limit=5000,
        owner_username=None if is_admin else cur_user,
        include_unowned=is_admin,
        include_hidden=include_hidden,
    )

    scoped: List[Dict[str, Any]] = []
    for item in all_items:
        owner = str(item.get("owner_username") or "").strip()
        if not is_admin and owner and cur_user and owner != cur_user:
            continue
        scoped.append(item)

    n = len(scoped)
    parent = list(range(n))

    def _find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def _union(a: int, b: int) -> None:
        ra, rb = _find(a), _find(b)
        if ra != rb:
            parent[rb] = ra

    generic_titles = {"", "web video", "external video", "untitled", "untitled video", "video"}
    by_canon: Dict[tuple[str, str], int] = {}
    by_hash: Dict[tuple[str, str], int] = {}
    dhash_by_owner: Dict[str, List[tuple[int, List[str], float]]] = {}

    for idx, item in enumerate(scoped):
        owner = str(item.get("owner_username") or "").strip()
        imdb_key, title_key = _canonical_media_key(
            item.get("title"),
            imdb_id=item.get("imdb_id"),
            season=item.get("season_number"),
            episode=item.get("episode_number"),
        )
        raw_clean = str(item.get("title") or "").strip().lower()
        canon = imdb_key or ("" if raw_clean in generic_titles else title_key)
        if canon:
            k = (owner, canon)
            if k in by_canon:
                _union(by_canon[k], idx)
            else:
                by_canon[k] = idx

        c_hash = str(item.get("content_hash") or "").strip()
        if c_hash:
            hk = (owner, c_hash)
            if hk in by_hash:
                _union(by_hash[hk], idx)
            else:
                by_hash[hk] = idx

        v_fp = item.get("visual_dhash")
        if isinstance(v_fp, list) and len(v_fp) >= 2:
            dur = float(item.get("duration_seconds") or 0.0)
            prev_list = dhash_by_owner.setdefault(owner, [])
            for prev_idx, prev_fp, prev_dur in prev_list:
                if visual_fingerprints_match(v_fp, dur, prev_fp, prev_dur):
                    _union(prev_idx, idx)
                    break
            prev_list.append((idx, v_fp, dur))

    clusters: Dict[int, List[Dict[str, Any]]] = {}
    for idx, item in enumerate(scoped):
        clusters.setdefault(_find(idx), []).append(item)

    removed_ids: List[str] = []
    kept_count = 0
    for group in clusters.values():
        if len(group) <= 1:
            kept_count += len(group)
            continue
        group.sort(
            key=lambda it: (
                1 if str(it.get("status") or "").upper() in {"LOCAL_READY", "READY"} else 0,
                int(it.get("width") or 0) * int(it.get("height") or 0),
                int(it.get("file_size_bytes") or 0),
                1 if it.get("poster_url") else 0,
                float(it.get("last_position_seconds") or 0),
            ),
            reverse=True,
        )
        keeper = group[0]
        kept_count += 1
        keeper_path = str(keeper.get("local_path") or "").strip()
        for dup in group[1:]:
            dup_id = str(dup.get("video_id") or "")
            if not dup_id:
                continue
            dup_path = str(dup.get("local_path") or "").strip()
            if dup_path and dup_path != keeper_path:
                try:
                    cand = validate_storage_path(dup_path, storage_dir=app_settings.storage_dir)
                    if cand.is_file():
                        cand.unlink(missing_ok=True)
                except Exception:
                    pass
            await repo.delete_video(dup_id)
            _cleanup_video_disk_artifacts(app_settings, dup_id)
            removed_ids.append(dup_id)

    if removed_ids:
        try:
            await remove_videos_from_all_continue_watching(repo, set(removed_ids))
        except Exception:
            pass
        invalidate_storage_cache()

    return {
        "removed_count": len(removed_ids),
        "kept_count": kept_count,
        "removed_ids": removed_ids,
    }
