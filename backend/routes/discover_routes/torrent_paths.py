"""Discover download destination pathing, finalization, and directory cleanup helpers."""

from datetime import datetime, timezone
from pathlib import Path
import re
import shutil
import sys
from typing import Any, Dict, List, Optional

from .schemas import MEDIA_EXTENSIONS


def _format_eta_words(seconds: int) -> str:
    sec = max(0, int(seconds or 0))
    if sec < 60:
        return f"{sec}s"
    mins, rem = divmod(sec, 60)
    if mins < 60:
        return f"{mins}m {rem}s"
    hrs, mins = divmod(mins, 60)
    return f"{hrs}h {mins:02d}m"


def _infer_stream_ext(
    filename: Optional[str] = None,
    content_type: str = "",
    content_disp: str = "",
) -> str:
    for candidate in (filename or "", content_disp or ""):
        low = candidate.lower()
        for ext in MEDIA_EXTENSIONS:
            if ext in low:
                return ext
    ct = (content_type or "").lower()
    if "matroska" in ct:
        return ".mkv"
    if "webm" in ct:
        return ".webm"
    if "quicktime" in ct:
        return ".mov"
    if "x-msvideo" in ct:
        return ".avi"
    return ".mp4"


def _build_discover_dest_path(
    videos_dir: Path,
    video_id: str,
    title: Optional[str],
    ext: str,
    filename_hint: Optional[str] = None,
    source_path: Optional[Path] = None,
) -> Path:
    """Choose a human-readable, collision-safe filename inside videos_dir for Discover downloads."""
    clean_ext = str(ext or ".mkv").strip().lower()
    if not clean_ext.startswith("."):
        clean_ext = f".{clean_ext}"

    def _is_internal_or_blank(val: str) -> bool:
        s = Path(val.strip()).stem.strip()
        if not s:
            return True
        if s.lower().startswith(("media ·", "media -")):
            return True
        return bool(
            re.fullmatch(r"(?:discover|stremio)-[0-9a-zA-Z_-]{8,}", s, re.IGNORECASE)
            or re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", s, re.IGNORECASE)
            or re.fullmatch(r"[0-9a-f]{16,}", s, re.IGNORECASE)
        )

    raw_base = ""
    for candidate in (title, Path(filename_hint).stem if filename_hint else ""):
        cand_str = str(candidate or "").strip()
        cand_stem = re.sub(
            r"\.(?:mp4|mkv|webm|mov|m4v|avi|ts|mpeg|mpg)$",
            "",
            cand_str,
            flags=re.IGNORECASE,
        ).strip()
        if cand_stem and not _is_internal_or_blank(cand_stem):
            raw_base = cand_stem
            break

    if not raw_base:
        return videos_dir / f"{video_id}{clean_ext}"

    sanitized = raw_base.replace(":", " - ")
    sanitized = re.sub(r'[<>"/\\|?*\x00-\x1f]', " ", sanitized)
    sanitized = re.sub(r"\s+", " ", sanitized).strip(" .")
    if len(sanitized) > 140:
        sanitized = sanitized[:140].rstrip(" .-")
    if not sanitized or _is_internal_or_blank(sanitized):
        return videos_dir / f"{video_id}{clean_ext}"

    src_resolved = source_path.resolve() if source_path is not None else None
    cand_path = videos_dir / f"{sanitized}{clean_ext}"
    if not cand_path.exists() or (src_resolved is not None and cand_path.resolve() == src_resolved):
        return cand_path

    short_id = re.sub(r"[^a-zA-Z0-9]", "", video_id)[-8:] or "copy"
    alt_path = videos_dir / f"{sanitized} [{short_id}]{clean_ext}"
    if not alt_path.exists() or (src_resolved is not None and alt_path.resolve() == src_resolved):
        return alt_path

    return videos_dir / f"{video_id}{clean_ext}"


async def _finalize_downloaded_video(
    repo: Any,
    app_settings: Any,
    transfers: Dict[str, Dict[str, Any]],
    video_id: str,
    dest_path: Path,
    poster_url: Optional[str] = None,
) -> None:
    """Probe metadata tracks for a completed torrent file and mark LOCAL_READY."""
    try:
        from backend.routes.media import _extract_and_save_metadata
    except ImportError:
        from routes.media import _extract_and_save_metadata

    final_size = dest_path.stat().st_size
    await repo.update_video(
        video_id,
        {"status": "PROCESSING", "local_path": str(dest_path), "file_size_bytes": final_size},
    )
    if video_id in transfers:
        transfers[video_id].update({
            "status": "PROCESSING",
            "stage": "Probing streams & preparing playback",
            "downloaded_bytes": final_size,
            "total_bytes": final_size,
            "speed_bytes_sec": 0,
            "speed_mbs": 0.0,
            "eta_seconds": 0,
            "percentage": 15.0,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })
    await _extract_and_save_metadata(
        repo, app_settings, video_id, dest_path, transfer_entry=transfers.get(video_id)
    )
    ready_updates: Dict[str, Any] = {"status": "LOCAL_READY"}
    if poster_url:
        ready_updates["poster_url"] = poster_url
    await repo.update_video(video_id, ready_updates)

    if "unittest" not in sys.modules:
        try:
            try:
                from backend.media_enrichment import enrich_video_record
            except ImportError:
                from media_enrichment import enrich_video_record  # type: ignore

            latest_doc = await repo.get_by_id(video_id)
            if latest_doc and (not latest_doc.get("imdb_id") or not latest_doc.get("overview")):
                await enrich_video_record(repo, latest_doc, app_settings)
        except Exception:
            pass

    if video_id in transfers:
        transfers[video_id].update({
            "status": "LOCAL_READY",
            "stage": "Ready to play",
            "percentage": 100.0,
            "eta_seconds": 0,
            "speed_bytes_sec": 0,
            "speed_mbs": 0.0,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })


def _active_torrent_siblings(
    transfers: Dict[str, Dict[str, Any]],
    infohash: str,
    exclude_video_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Return active/paused torrent transfers sharing the same infohash (season-pack siblings)."""
    clean_hash = (infohash or "").strip().lower()
    if not clean_hash:
        return []
    out: List[Dict[str, Any]] = []
    for vid, tr in transfers.items():
        if exclude_video_id and vid == exclude_video_id:
            continue
        if tr.get("engine") not in {"torrent_client", "qbittorrent"}:
            continue
        if str(tr.get("infohash") or "").strip().lower() != clean_hash:
            continue
        if tr.get("status") in {"DOWNLOADING", "PAUSED"}:
            out.append(tr)
    return out


def _cleanup_torrent_save_dir(videos_dir: Path, save_path: Optional[str], exclude_dir: Path) -> None:
    """Remove an empty/obsolete shared torrent job directory safely within videos_dir."""
    if not save_path:
        return
    root = videos_dir.resolve()
    leaf = Path(str(save_path).rstrip("/\\")).name
    if not leaf:
        return
    candidate = (videos_dir / leaf).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        return
    if candidate != root and candidate != exclude_dir.resolve() and candidate.is_dir():
        shutil.rmtree(str(candidate), ignore_errors=True)
