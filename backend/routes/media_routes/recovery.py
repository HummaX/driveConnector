"""Metadata extraction and interrupted job recovery helpers."""

import asyncio
from datetime import datetime
import logging
import os
from pathlib import Path
import shutil
import struct
import sys
import uuid
from typing import Any, Dict, Optional

from fastapi import HTTPException

try:
    from backend.media_enrichment import enrich_video_record, parse_media_filename
    from backend.metadata import (
        compute_file_fingerprint,
        extract_tracks_single_pass,
        extract_visual_fingerprint,
        format_resolution_tag,
        generate_poster,
        generate_vtt_sprites,
        is_usable_embedded_title,
        probe_video,
        validate_storage_path,
        validate_video_id,
    )
except ImportError:
    from media_enrichment import enrich_video_record, parse_media_filename  # type: ignore
    from metadata import (
        compute_file_fingerprint,
        extract_tracks_single_pass,
        extract_visual_fingerprint,
        format_resolution_tag,
        generate_poster,
        generate_vtt_sprites,
        is_usable_embedded_title,
        probe_video,
        validate_storage_path,
        validate_video_id,
    )

from .file_helpers import MEDIA_EXTENSIONS, _is_internal_media_title
from .helpers import _dep

logger = logging.getLogger("driveconnector.media")


def mp4_needs_faststart(file_path: Path) -> bool:
    """Fast (<1 ms) top-level ISO BMFF box scan: True if moov sits after mdat or file is fragmented (moof)."""
    if not file_path.is_file() or file_path.suffix.lower() not in (".mp4", ".m4v", ".mov"):
        return False
    try:
        file_size = file_path.stat().st_size
        if file_size < 64:
            return False
        saw_moov = False
        saw_mdat = False
        with open(file_path, "rb") as fh:
            pos = 0
            for _ in range(128):
                if pos + 8 > file_size:
                    break
                fh.seek(pos)
                hdr = fh.read(8)
                if len(hdr) < 8:
                    break
                box_size, box_type = struct.unpack(">I4s", hdr)
                if box_size == 1:
                    ext = fh.read(8)
                    if len(ext) < 8:
                        break
                    box_size = struct.unpack(">Q", ext)[0]
                elif box_size == 0:
                    box_size = file_size - pos
                if box_size < 8:
                    break
                if box_type == b"moof":
                    # Fragmented MP4 causes dozens of tiny Range round-trips & 0:00 duration on ExoPlayer
                    return True
                if box_type == b"moov":
                    saw_moov = True
                    if saw_mdat:
                        return True
                elif box_type == b"mdat":
                    saw_mdat = True
                    if not saw_moov:
                        return True
                pos += box_size
        return saw_mdat and not saw_moov
    except OSError:
        return False


async def ensure_mp4_faststart(file_path: Path) -> bool:
    """Zero-reencode stream-copy remux moving moov atom to byte 0 and de-fragmenting MP4 for instant playback."""
    if not shutil.which("ffmpeg"):
        return False
    needs = await asyncio.to_thread(mp4_needs_faststart, file_path)
    if not needs:
        return False
    orig_size = file_path.stat().st_size
    tmp_path = file_path.with_name(f"{file_path.stem}.faststart.{uuid.uuid4().hex[:8]}{file_path.suffix}")
    cmd = [
        "ffmpeg",
        "-y",
        "-nostdin",
        "-v",
        "error",
        "-i",
        str(file_path),
        "-map",
        "0:v?",
        "-map",
        "0:a?",
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        str(tmp_path),
    ]
    proc = None
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=300.0)
        if proc.returncode != 0 or not tmp_path.is_file():
            err_txt = (stderr_b or b"").decode("utf-8", errors="ignore").strip()[:160]
            logger.warning("MP4 faststart remux skipped for %s: %s", file_path.name, err_txt)
            tmp_path.unlink(missing_ok=True)
            return False
        new_size = tmp_path.stat().st_size
        if new_size < int(orig_size * 0.75):
            logger.warning("MP4 faststart output unexpectedly small (%d vs %d) for %s; keeping original", new_size, orig_size, file_path.name)
            tmp_path.unlink(missing_ok=True)
            return False
        await asyncio.to_thread(os.replace, str(tmp_path), str(file_path))
        logger.info("Optimized MP4 faststart for %s (%d -> %d bytes)", file_path.name, orig_size, new_size)
        return True
    except BaseException as exc:
        if proc is not None and proc.returncode is None:
            try:
                proc.kill()
            except Exception:
                pass
            try:
                await proc.wait()
            except Exception:
                pass
        tmp_path.unlink(missing_ok=True)
        if isinstance(exc, asyncio.CancelledError):
            raise
        logger.warning("MP4 faststart remux error for %s: %s", file_path.name, exc)
        return False


async def repair_existing_non_faststart_mp4s(app_settings: Any) -> int:
    """Background startup pass: optimize any existing non-faststart/fragmented MP4s in videos_dir."""
    videos_dir = getattr(app_settings, "videos_dir", None)
    if not videos_dir or not Path(videos_dir).is_dir():
        return 0
    repaired = 0
    try:
        candidates = sorted(Path(videos_dir).glob("*.mp4"))
        for fp in candidates:
            if ".part" in fp.name or ".faststart." in fp.name:
                continue
            try:
                if await ensure_mp4_faststart(fp):
                    repaired += 1
            except Exception:
                continue
    except Exception as exc:
        logger.debug("Faststart background scan notice: %s", exc)
    if repaired:
        logger.info("Startup faststart optimizer fixed %d MP4 file(s) for instant playback", repaired)
    return repaired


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
        if file_path.suffix.lower() in (".mp4", ".m4v", ".mov"):
            _set_stage("Optimizing MP4 for instant playback...", 10.0)
            if await ensure_mp4_faststart(file_path):
                try:
                    updates["file_size_bytes"] = file_path.stat().st_size
                except OSError:
                    pass
        _set_stage("Preparing playback & audio tracks...", 15.0)
        info = await _dep("probe_video", probe_video)(file_path)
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
            if await _dep("generate_poster", generate_poster)(file_path, poster_path, offset_seconds=offset):
                updates["poster_url"] = f"/metadata/{video_id}/poster.jpg"
        else:
            updates["poster_url"] = f"/metadata/{video_id}/poster.jpg"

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
        audio_tracks, subtitle_tracks = await _dep("extract_tracks_single_pass", extract_tracks_single_pass)(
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
            ok, _, _ = await _dep("generate_vtt_sprites", generate_vtt_sprites)(file_path, meta_dir, video_id, duration)
            if ok:
                updates["vtt_url"] = f"/api/media/{video_id}/thumbnails.vtt"

        content_fp = await asyncio.to_thread(_dep("compute_file_fingerprint", compute_file_fingerprint), file_path)
        if content_fp:
            updates["content_hash"] = content_fp
        visual_fp = await _dep("extract_visual_fingerprint", extract_visual_fingerprint)(file_path, duration)
        if visual_fp:
            updates["visual_dhash"] = visual_fp

        await repo.update_video(video_id, updates)
        if "unittest" not in sys.modules:
            try:
                latest_doc = await repo.get_by_id(video_id)
                if (
                    latest_doc
                    and not latest_doc.get("is_hidden")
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
    summary = {"recovered_ready": 0, "reset_remote": 0, "marked_failed": 0, "resumed_metadata": 0}
    if repo is None:
        return summary

    stale_items = []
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
            for pattern in (f"{clean_id}.part", f"{clean_id}.*.part*", f"tmp_{clean_id}_*.mp4"):
                for part_candidate in app_settings.videos_dir.glob(pattern):
                    if part_candidate.is_file():
                        try:
                            part_candidate.unlink()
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
                {"status": "LOCAL_READY", "local_path": str(local_file), "file_size_bytes": file_size},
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
                        "owner_username": video.get("owner_username") or "",
                        "title": video.get("title") or local_file.stem,
                        "source": video.get("source") or "LOCAL",
                        "is_hidden": bool(video.get("is_hidden", False)),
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
                        await _dep("_extract_and_save_metadata", _extract_and_save_metadata)(
                            repo, app_settings, target_id, target_path, transfer_entry=target_entry
                        )
                    if target_entry is not None:
                        target_entry.update({
                            "status": "LOCAL_READY",
                            "stage": "Ready to stream",
                            "percentage": 100.0,
                            "updated_at": datetime.utcnow().isoformat(),
                        })

                asyncio.create_task(_resume_meta())
                summary["resumed_metadata"] += 1
        elif video.get("drive_file_id"):
            await repo.update_video(vid_id, {"status": "REMOTE_ONLY", "local_path": None})
            summary["reset_remote"] += 1
        else:
            await repo.update_video(vid_id, {"status": "FAILED", "local_path": None})
            summary["marked_failed"] += 1

    return summary
