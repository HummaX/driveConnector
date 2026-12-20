"""Build metadata and storage breakdown calculation helpers."""

import asyncio
from datetime import datetime, timezone
import os
from pathlib import Path
import shutil
import subprocess
import time
from typing import Any, Dict, Optional

_BUILD_META_CACHE: Optional[Dict[str, str]] = None
_STORAGE_CACHE: Dict[str, tuple[float, Dict[str, int]]] = {}
_STORAGE_CACHE_TTL = 15.0


def _get_build_metadata() -> Dict[str, str]:
    """Return cached repository version, short git commit, and last-updated timestamp."""
    global _BUILD_META_CACHE
    if _BUILD_META_CACHE is not None:
        return dict(_BUILD_META_CACHE)

    repo_root = Path(__file__).resolve().parents[2]
    git_commit = (os.getenv("APP_GIT_COMMIT") or "").strip()
    last_updated = (os.getenv("APP_LAST_UPDATED") or "").strip()

    if not git_commit or not last_updated:
        try:
            proc = subprocess.run(
                ["git", "log", "-1", "--format=%h|%cI"],
                cwd=str(repo_root),
                capture_output=True,
                text=True,
                timeout=2,
            )
            if proc.returncode == 0 and "|" in proc.stdout:
                raw_commit, raw_date = proc.stdout.strip().split("|", 1)
                if not git_commit and raw_commit.strip():
                    git_commit = raw_commit.strip()
                if not last_updated and raw_date.strip():
                    last_updated = raw_date.strip()
        except Exception:
            pass

    if not git_commit:
        git_commit = "main"
    if not last_updated:
        try:
            last_updated = datetime.fromtimestamp(Path(__file__).stat().st_mtime, tz=timezone.utc).isoformat()
        except Exception:
            last_updated = datetime.now(timezone.utc).isoformat()

    _BUILD_META_CACHE = {
        "version": "2.1.0",
        "git_commit": git_commit,
        "last_updated": last_updated,
        "repo_name": "HummaX/driveConnector",
        "repo_url": "https://github.com/HummaX/driveConnector",
    }
    return dict(_BUILD_META_CACHE)


def _dir_size_bytes(path: Path) -> int:
    total = 0
    if not path.exists():
        return 0
    for entry in path.rglob("*"):
        if entry.is_file():
            try:
                total += entry.stat().st_size
            except OSError:
                pass
    return total


def invalidate_storage_cache() -> None:
    """Clear the cached storage breakdown snapshot after catalog or disk mutations."""
    _STORAGE_CACHE.clear()


async def compute_storage_breakdown(app_settings: Any, repo: Any) -> Dict[str, Any]:
    """Compute disk breakdown across videos, metadata/sprites, database, and cloud cache."""
    storage_dir = app_settings.storage_dir

    def _measure_disk() -> Dict[str, int]:
        cache_key = str(storage_dir.resolve())
        now = time.monotonic()
        cached = _STORAGE_CACHE.get(cache_key)
        if cached and (now - cached[0]) < _STORAGE_CACHE_TTL:
            return dict(cached[1])

        videos_bytes = _dir_size_bytes(app_settings.videos_dir)
        disk_video_count = 0
        if app_settings.videos_dir.exists():
            for entry in app_settings.videos_dir.rglob("*"):
                if (
                    entry.is_file()
                    and not entry.name.startswith(".")
                    and entry.suffix.lower() not in {".part", ".tmp", ".crdownload"}
                ):
                    disk_video_count += 1
        metadata_dir = app_settings.metadata_dir
        sprites_dir = app_settings.sprites_dir
        metadata_bytes = _dir_size_bytes(metadata_dir)
        try:
            sprites_resolved = sprites_dir.resolve()
            meta_resolved = metadata_dir.resolve()
            if sprites_resolved != meta_resolved and meta_resolved not in sprites_resolved.parents:
                metadata_bytes += _dir_size_bytes(sprites_dir)
        except OSError:
            pass
        total_disk = used_disk = free_disk = 0
        if storage_dir.exists():
            usage = shutil.disk_usage(storage_dir)
            total_disk, used_disk, free_disk = usage.total, usage.used, usage.free
        result = {
            "videos_bytes": videos_bytes,
            "video_count": disk_video_count,
            "metadata_bytes": metadata_bytes,
            "db_bytes": 0,
            "total_bytes": total_disk,
            "used_bytes": used_disk,
            "free_bytes": free_disk,
        }
        _STORAGE_CACHE[cache_key] = (now, result)
        return dict(result)

    measured = await asyncio.to_thread(_measure_disk)
    if repo is not None and hasattr(repo, "db"):
        try:
            stats = await repo.db.command("dbStats")
            mongo_bytes = int(stats.get("storageSize") or 0) + int(stats.get("indexSize") or 0)
            if mongo_bytes <= 0:
                mongo_bytes = int(stats.get("dataSize") or 0) + int(stats.get("indexSize") or 0)
            if mongo_bytes > 0:
                measured["db_bytes"] = mongo_bytes
        except Exception:
            pass

    cloud_cached_bytes = 0
    cloud_cached_count = 0
    local_ready_count = 0
    local_only_count = 0
    if repo is not None:
        try:
            try:
                items, _ = await repo.list_videos(skip=0, limit=5000, include_hidden=True)
            except TypeError:
                items, _ = await repo.list_videos(skip=0, limit=5000)

            def _stat_items() -> tuple[int, int, int, int]:
                c_bytes = 0
                c_count = 0
                l_ready = 0
                l_only = 0
                for item in items:
                    src = str(item.get("source") or "").upper()
                    lp = str(item.get("local_path") or "")
                    has_local = bool(lp) and Path(lp).is_file()
                    if has_local:
                        l_ready += 1
                        if src in ("GDRIVE", "DRIVE"):
                            c_count += 1
                            try:
                                c_bytes += Path(lp).stat().st_size
                            except OSError:
                                pass
                        else:
                            l_only += 1
                return c_bytes, c_count, l_ready, l_only

            cloud_cached_bytes, cloud_cached_count, local_ready_count, local_only_count = await asyncio.to_thread(_stat_items)
            measured["catalog_count"] = len([it for it in items if not it.get("is_hidden")])
        except Exception:
            pass

    measured["video_count"] = max(int(measured.get("video_count") or 0), local_ready_count)
    measured["local_only_count"] = local_only_count
    measured["cloud_cached_bytes"] = cloud_cached_bytes
    measured["cloud_cached_count"] = cloud_cached_count
    measured["storage_path"] = str(storage_dir)
    repo_cls = type(repo).__name__.lower() if repo is not None else "none"
    if "mongo" in repo_cls:
        measured["db_backend"] = "mongodb"
    elif "memory" in repo_cls:
        measured["db_backend"] = "memory"
    else:
        measured["db_backend"] = repo_cls
    return measured
