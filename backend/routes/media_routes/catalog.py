"""Local media scanning endpoint."""

import asyncio
from datetime import datetime
import os
from pathlib import Path
import re
from typing import Any, Dict, List
import uuid

from fastapi import APIRouter, Depends, Request

try:
    from backend.auth import require_admin
    from backend.database import VideoModel, get_repository
    from backend.media_enrichment import parse_media_filename
    from backend.routes.health import invalidate_storage_cache
except ImportError:
    from auth import require_admin
    from database import VideoModel, get_repository
    from media_enrichment import parse_media_filename  # type: ignore
    from routes.health import invalidate_storage_cache  # type: ignore

from .catalog_maintenance import reconcile_catalog_with_disk
from .file_helpers import MEDIA_EXTENSIONS
from .helpers import _dep, _get_settings, _get_transfers
from .recovery import _extract_and_save_metadata, recover_interrupted_jobs

router = APIRouter()


@router.post("/scan-local", dependencies=[Depends(require_admin)])
async def scan_local_media(request: Request) -> Dict[str, Any]:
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
        found = [e for e in videos_dir.rglob("*") if e.is_file() and e.suffix.lower() in MEDIA_EXTENSIONS]
        return sorted(found, key=lambda p: p.name.lower())

    disk_files = await asyncio.to_thread(_find_files)
    added_items: List[Dict[str, Any]] = []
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

        vid_id = str(uuid.uuid4())
        parsed_meta = parse_media_filename(fpath.stem)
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

        transfers[vid_id] = {
            "video_id": vid_id,
            "title": fpath.stem,
            "source": "LOCAL",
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
                await _dep("_extract_and_save_metadata", _extract_and_save_metadata)(
                    repo, app_settings, target_id, target_path, transfer_entry=transfers[target_id]
                )
            transfers[target_id].update({"status": "LOCAL_READY", "stage": "Ready to stream", "percentage": 100.0})

        asyncio.create_task(_scan_meta())

    recovery = await recover_interrupted_jobs(repo, app_settings, transfers, resume_metadata=True)
    invalidate_storage_cache()

    return {
        "scanned": len(disk_files),
        "added": len(added_items),
        "pruned": reconciled.get("pruned_orphans", 0),
        "downgraded_cloud": reconciled.get("downgraded_cloud", 0),
        "items": added_items,
        "recovered": recovery,
    }
