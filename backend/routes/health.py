"""Health check, system telemetry, and storage breakdown routes."""

import asyncio
from datetime import datetime, timezone
import os
from pathlib import Path
import shutil
import subprocess
import time
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, PlainTextResponse

try:
    from backend.auth import require_admin
    from backend.config import settings as global_settings
    from backend.database import get_repository
    from backend.observability import metrics_registry
except ImportError:
    from auth import require_admin
    from config import settings as global_settings
    from database import get_repository
    from observability import metrics_registry

router = APIRouter(prefix="/api", tags=["health"])

APP_START_TIME = time.time()
_BUILD_META_CACHE: Optional[Dict[str, str]] = None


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


@router.api_route("/health", methods=["GET", "HEAD"])
async def health_check(request: Request) -> Any:
    """Liveness probe reporting service status, uptime, storage, and host telemetry."""
    if request.method == "HEAD":
        from fastapi.responses import Response as PlainResponse
        return PlainResponse(content=b"", status_code=200)

    uptime = time.time() - APP_START_TIME
    app_settings = getattr(request.app.state, "settings", None) or global_settings

    # Check storage capacity
    storage_dir = app_settings.storage_dir
    storage_stats = {"total_bytes": 0, "used_bytes": 0, "free_bytes": 0, "percent_free": 100.0}
    try:
        if storage_dir.exists():
            usage = shutil.disk_usage(storage_dir)
            total = usage.total
            free = usage.free
            used = usage.used
            percent_free = round((free / total) * 100, 2) if total > 0 else 0.0
            storage_stats = {
                "total_bytes": total,
                "used_bytes": used,
                "free_bytes": free,
                "percent_free": percent_free,
            }
    except Exception:
        pass

    # Check repository status and backend type
    repo = getattr(request.app.state, "repository", None) or get_repository()
    db_status = "connected" if repo is not None else "unavailable"
    repo_cls = type(repo).__name__.lower() if repo is not None else "none"
    if "mongo" in repo_cls:
        db_backend = "mongodb"
    elif "memory" in repo_cls:
        db_backend = "memory"
    else:
        db_backend = repo_cls

    media_count = 0
    if repo is not None:
        try:
            _, media_count = await repo.list_videos(skip=0, limit=1)
        except Exception:
            pass

    system_stats: Dict[str, Any] = {
        "cpu_percent": 0.0,
        "ram_percent": 0.0,
        "ram_used_gb": 0.0,
        "ram_total_gb": 0.0,
        "budget": app_settings.resource_budget_summary(),
    }
    try:
        import psutil
        vm = psutil.virtual_memory()
        system_stats = {
            "cpu_percent": round(psutil.cpu_percent(interval=None), 1),
            "ram_percent": round(vm.percent, 1),
            "ram_used_gb": round(vm.used / (1024 ** 3), 2),
            "ram_total_gb": round(vm.total / (1024 ** 3), 2),
            "budget": app_settings.resource_budget_summary(),
        }
    except Exception:
        pass

    broker = getattr(request.app.state, "transfer_broker", None)
    use_redis = bool(getattr(broker, "use_redis", False))

    streamer_info: Dict[str, Any] = {"engine": "python-fastapi", "status": "connected"}
    streamer_url = (os.getenv("GO_STREAMER_URL") or "").strip().rstrip("/")
    if streamer_url:
        try:
            import httpx

            async with httpx.AsyncClient(timeout=0.4) as client:
                s_resp = await client.get(f"{streamer_url}/healthz")
                if s_resp.status_code == 200:
                    s_data = s_resp.json() or {}
                    streamer_info = {
                        "engine": s_data.get("engine") or "go-streamer",
                        "status": s_data.get("status") or "connected",
                        "bytes_served": int(s_data.get("bytes_served") or 0),
                        "direct_serves": int(s_data.get("direct_serves") or 0),
                        "proxied_fallbacks": int(s_data.get("proxied_fallbacks") or 0),
                        "active_streams": int(s_data.get("active_streams") or 0),
                    }
                else:
                    streamer_info = {"engine": "go-streamer", "status": f"http_{s_resp.status_code}"}
        except Exception:
            streamer_info = {"engine": "go-streamer", "status": "unreachable"}

    return {
        "status": "healthy",
        "version": "2.1.0",
        "timestamp": datetime.utcnow().isoformat(),
        "uptime_seconds": round(uptime, 2),
        "database": db_status,
        "db_backend": db_backend,
        "media_count": media_count,
        "queue": {"backend": "redis" if use_redis else "memory", "redis_connected": use_redis},
        "streamer": streamer_info,
        "storage_path": str(storage_dir),
        "storage": storage_stats,
        "system": system_stats,
        "build": await asyncio.to_thread(_get_build_metadata),
    }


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


_STORAGE_CACHE: Dict[str, tuple[float, Dict[str, int]]] = {}
_STORAGE_CACHE_TTL = 15.0


def invalidate_storage_cache() -> None:
    """Clear the cached storage breakdown snapshot after catalog or disk mutations."""
    _STORAGE_CACHE.clear()


@router.get("/health/storage-breakdown", dependencies=[Depends(require_admin)])
async def get_storage_breakdown(request: Request) -> Dict[str, Any]:
    """Return disk breakdown across videos, metadata/sprites, database, and cloud cache."""
    app_settings = getattr(request.app.state, "settings", None) or global_settings
    storage_dir = app_settings.storage_dir
    repo = getattr(request.app.state, "repository", None) or get_repository()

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
        db_bytes = 0
        total_disk = used_disk = free_disk = 0
        if storage_dir.exists():
            usage = shutil.disk_usage(storage_dir)
            total_disk, used_disk, free_disk = usage.total, usage.used, usage.free
        result = {
            "videos_bytes": videos_bytes,
            "video_count": disk_video_count,
            "metadata_bytes": metadata_bytes,
            "db_bytes": db_bytes,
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


@router.get("/health/live")
async def liveness_probe() -> Dict[str, str]:
    """Lightweight container liveness probe."""
    return {"status": "alive"}


@router.get("/health/ready")
async def readiness_probe(request: Request) -> Any:
    """Readiness probe checking DB repository, storage path writability, and Redis queue."""
    app_settings = getattr(request.app.state, "settings", None) or global_settings
    repo = getattr(request.app.state, "repository", None) or get_repository()
    db_ok = repo is not None
    if db_ok:
        try:
            await repo.list_videos(skip=0, limit=1)
        except Exception:
            db_ok = False

    storage_ok = False
    try:
        storage_dir = app_settings.storage_dir
        storage_dir.mkdir(parents=True, exist_ok=True)
        storage_ok = storage_dir.is_dir()
    except Exception:
        storage_ok = False

    broker = getattr(request.app.state, "transfer_broker", None)
    redis_ok = True
    if getattr(broker, "redis_url", ""):
        redis_ok = bool(getattr(broker, "use_redis", False))

    ready = db_ok and storage_ok
    payload = {
        "status": "ready" if ready else "degraded",
        "checks": {
            "database": db_ok,
            "storage": storage_ok,
            "redis": redis_ok,
        },
    }
    return JSONResponse(payload, status_code=200 if ready else 503)


@router.get("/metrics", include_in_schema=False)
async def prometheus_metrics() -> PlainTextResponse:
    """Expose Prometheus text exposition format metrics."""
    return PlainTextResponse(
        content=metrics_registry.render_prometheus(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )
