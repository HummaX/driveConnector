"""Duplicate check and stream-engine fallback downloader for Discover streams."""

import asyncio
from datetime import datetime, timezone
import os
from pathlib import Path
import time
from typing import Any, Dict, Optional
import uuid

import httpx

from .helpers import _canonical_media_key, _dep, _get_download_tasks
from .torrent_paths import _build_discover_dest_path, _finalize_downloaded_video, _format_eta_words, _infer_stream_ext
from .stream_engine import _bootstrap_stream_engine


async def _find_existing_or_duplicate(
    *,
    repo: Any,
    app_settings: Any,
    transfers: Dict[str, Dict[str, Any]],
    user: Dict[str, Any],
    owner_name: str,
    video_id: str,
    existing: Optional[Dict[str, Any]],
    payload: Any,
    title: str,
) -> Optional[Dict[str, Any]]:
    """Return early payload if this release is already ready, active, or a library duplicate."""
    if existing and existing.get("status") == "LOCAL_READY" and existing.get("local_path"):
        if Path(existing["local_path"]).is_file():
            return {
                "status": "ready",
                "already_ready": True,
                "already_queued": False,
                "message": "Already downloaded and ready to play.",
                "video": existing,
            }

    if transfers.get(video_id, {}).get("status") in {"DOWNLOADING", "PROCESSING", "PAUSED"}:
        return {
            "status": "downloading",
            "already_ready": False,
            "already_queued": True,
            "message": "Added to downloads — download already in progress.",
            "video": existing,
            "transfer": transfers[video_id],
        }

    req_imdb_key, req_title_key = _canonical_media_key(
        payload.filename or title,
        imdb_id=payload.imdb_id,
        season=payload.season_number,
        episode=payload.episode_number,
    )
    if not req_title_key:
        _, req_title_key = _canonical_media_key(
            title,
            imdb_id=payload.imdb_id,
            season=payload.season_number,
            episode=payload.episode_number,
        )

    if payload.force or not (req_imdb_key or req_title_key):
        return None

    is_restricted = not getattr(app_settings, "DISABLE_AUTH", False) and user.get("role") != "admin"
    for tr in transfers.values():
        if tr.get("status") not in {"DOWNLOADING", "PROCESSING", "PAUSED"}:
            continue
        tr_owner = (tr.get("owner_username") or "").strip()
        if is_restricted and tr_owner and owner_name and tr_owner != owner_name:
            continue
        tr_imdb_key, tr_title_key = _canonical_media_key(tr.get("title") or tr.get("filename"))
        if (req_imdb_key and tr_imdb_key == req_imdb_key) or (req_title_key and tr_title_key == req_title_key):
            return {
                "status": "downloading",
                "already_ready": False,
                "already_queued": True,
                "duplicate": True,
                "message": "Already downloading — duplicate download skipped.",
                "transfer": tr,
            }

    all_existing, _ = await repo.list_videos(skip=0, limit=5000)
    for item in all_existing:
        item_status = str(item.get("status") or "").upper()
        if item_status not in {"LOCAL_READY", "READY", "REMOTE_ONLY", "DOWNLOADING", "PROCESSING"}:
            continue
        item_owner = (item.get("owner_username") or "").strip()
        if is_restricted and item_owner != owner_name:
            continue
        it_imdb_key, it_title_key = _canonical_media_key(
            item.get("title"),
            imdb_id=item.get("imdb_id"),
            season=item.get("season_number"),
            episode=item.get("episode_number"),
        )
        if (req_imdb_key and it_imdb_key == req_imdb_key) or (req_title_key and it_title_key == req_title_key):
            is_ready = item_status in {"LOCAL_READY", "READY", "REMOTE_ONLY"}
            return {
                "status": "ready" if is_ready else "downloading",
                "already_ready": is_ready,
                "already_queued": not is_ready,
                "duplicate": True,
                "message": "Already in your library — duplicate download prevented.",
                "video": item,
            }

    return None


def _spawn_stream_engine_download(
    *,
    request: Any,
    repo: Any,
    app_settings: Any,
    transfers: Dict[str, Dict[str, Any]],
    video_id: str,
    clean_hash: str,
    engine_base: str,
    source_url: str,
    torrent_url: Optional[str],
    payload: Any,
    title: str,
) -> None:
    """Spawn async HTTP stream-engine fallback download task."""
    tasks = _get_download_tasks(request)

    async def _run_stream_download() -> None:
        part_path = app_settings.videos_dir / f"{video_id}.{uuid.uuid4().hex}.part"
        dest_path: Optional[Path] = None
        httpx_mod = _dep("httpx", httpx)
        boot_fn = _dep("_bootstrap_stream_engine", _bootstrap_stream_engine)
        try:
            async with httpx_mod.AsyncClient(
                timeout=httpx.Timeout(15.0, read=180.0),
                follow_redirects=True,
            ) as client:
                if video_id in transfers:
                    transfers[video_id]["stage"] = "Connecting to sources..."
                await boot_fn(client, engine_base, clean_hash, extra_sources=payload.sources)
                if video_id in transfers:
                    transfers[video_id]["stage"] = "Connecting to sources..."
                    transfers[video_id]["updated_at"] = datetime.now(timezone.utc).isoformat()
                async with client.stream("GET", source_url) as resp:
                    if resp.status_code not in (200, 206):
                        raise RuntimeError(f"Download source unavailable (HTTP {resp.status_code})")

                    ext = _infer_stream_ext(
                        payload.filename,
                        resp.headers.get("content-type", ""),
                        resp.headers.get("content-disposition", ""),
                    )
                    dest_path = _build_discover_dest_path(
                        app_settings.videos_dir,
                        video_id,
                        title,
                        ext,
                        filename_hint=payload.filename,
                    )
                    try:
                        total_bytes = max(0, int(resp.headers.get("content-length") or 0))
                    except (TypeError, ValueError):
                        total_bytes = 0
                    if total_bytes > 0 and video_id in transfers:
                        transfers[video_id]["total_bytes"] = total_bytes

                    downloaded = 0
                    last_time = time.monotonic()
                    last_bytes = 0

                    def _open_part():
                        part_path.parent.mkdir(parents=True, exist_ok=True)
                        return open(part_path, "wb")

                    fh = await asyncio.to_thread(_open_part)
                    try:
                        async for chunk in resp.aiter_bytes(chunk_size=4 * 1024 * 1024):
                            await asyncio.to_thread(fh.write, chunk)
                            downloaded += len(chunk)
                            now = time.monotonic()
                            dt = now - last_time
                            cur_tr = transfers.get(video_id)
                            eff_total = total_bytes or (int(cur_tr.get("total_bytes") or 0) if cur_tr else 0)
                            if (dt >= 0.35 or (eff_total > 0 and downloaded >= eff_total)) and cur_tr is not None:
                                speed_bps = (downloaded - last_bytes) / dt if dt > 0 else 0.0
                                speed_mbs = round(speed_bps / (1024 * 1024), 2)
                                eta_sec = (
                                    int((eff_total - downloaded) / speed_bps)
                                    if speed_bps > 0 and eff_total > downloaded
                                    else 0
                                )
                                pct = round((downloaded / eff_total) * 100, 1) if eff_total > 0 else 0.0
                                peers = int(cur_tr.get("peers") or 0)
                                peer_suffix = f" ({peers} peers)" if peers > 0 else ""
                                stage_msg = (
                                    f"Will be ready in {_format_eta_words(eta_sec)}{peer_suffix}"
                                    if eta_sec > 0
                                    else f"Downloading via VPN{peer_suffix}"
                                )
                                cur_tr.update({
                                    "downloaded_bytes": downloaded,
                                    "total_bytes": eff_total,
                                    "speed_bytes_sec": int(speed_bps),
                                    "speed_mbs": speed_mbs,
                                    "eta_seconds": eta_sec,
                                    "percentage": min(100.0, pct),
                                    "stage": stage_msg,
                                    "updated_at": datetime.now(timezone.utc).isoformat(),
                                })
                                last_time = now
                                last_bytes = downloaded
                    finally:
                        await asyncio.to_thread(fh.close)

                    if downloaded == 0:
                        raise RuntimeError("Download engine returned 0 bytes (no sources or invalid file index).")

            if dest_path is None:
                dest_path = _build_discover_dest_path(
                    app_settings.videos_dir,
                    video_id,
                    title,
                    ".mp4",
                    filename_hint=payload.filename,
                )
            await asyncio.to_thread(os.replace, str(part_path), str(dest_path))
            try:
                async with httpx_mod.AsyncClient(timeout=2.0, follow_redirects=True) as cleanup_client:
                    await cleanup_client.get(f"{engine_base}/{clean_hash}/remove")
            except Exception:
                pass
            await _finalize_downloaded_video(
                repo, app_settings, transfers, video_id, dest_path, poster_url=payload.poster_url
            )
        except asyncio.CancelledError:
            if part_path.exists():
                try:
                    part_path.unlink()
                except Exception:
                    pass
            return
        except Exception as exc:
            if part_path.exists():
                try:
                    part_path.unlink()
                except Exception:
                    pass
            err_msg = str(exc)
            if torrent_url and "Cannot reach download stream engine" in err_msg:
                err_msg = f"Download engine is starting or unreachable at {torrent_url} — wait a few seconds and retry."
            await repo.update_video(video_id, {"status": "FAILED"})
            if video_id in transfers and transfers[video_id].get("status") != "CANCELLED":
                transfers[video_id].update({
                    "status": "FAILED",
                    "stage": "Download failed",
                    "speed_bytes_sec": 0,
                    "speed_mbs": 0.0,
                    "eta_seconds": 0,
                    "error": err_msg,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                })
        finally:
            cur_task = asyncio.current_task()
            if cur_task is not None and tasks.get(video_id) is cur_task:
                tasks.pop(video_id, None)

    tasks[video_id] = asyncio.create_task(_run_stream_download())
