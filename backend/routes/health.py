"""Health check, system telemetry, and storage breakdown routes."""

import asyncio
from datetime import datetime
import os
import shutil
import time
from typing import Any, Dict

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, PlainTextResponse

try:
    from backend.auth import decode_access_token, require_admin
    from backend.config import settings as global_settings
    from backend.database import get_repository
    from backend.observability import metrics_registry
    from backend.routes.health_storage import (
        _STORAGE_CACHE,
        _dir_size_bytes,
        _get_build_metadata,
        compute_storage_breakdown,
        invalidate_storage_cache,
    )
except ImportError:
    from auth import decode_access_token, require_admin
    from config import settings as global_settings
    from database import get_repository
    from observability import metrics_registry
    from routes.health_storage import (  # type: ignore
        _STORAGE_CACHE,
        _dir_size_bytes,
        _get_build_metadata,
        compute_storage_breakdown,
        invalidate_storage_cache,
    )

router = APIRouter(prefix="/api", tags=["health"])
APP_START_TIME = time.time()


@router.api_route("/health", methods=["GET", "HEAD"])
async def health_check(request: Request) -> Any:
    """Liveness probe reporting service status, uptime, storage, and host telemetry."""
    if request.method == "HEAD":
        from fastapi.responses import Response as PlainResponse
        return PlainResponse(content=b"", status_code=200)

    uptime = time.time() - APP_START_TIME
    app_settings = getattr(request.app.state, "settings", None) or global_settings

    storage_dir = app_settings.storage_dir
    storage_stats = {"total_bytes": 0, "used_bytes": 0, "free_bytes": 0, "percent_free": 100.0}
    try:
        if await asyncio.to_thread(storage_dir.exists):
            usage = await asyncio.to_thread(shutil.disk_usage, storage_dir)
            total, free, used = usage.total, usage.free, usage.used
            percent_free = round((free / total) * 100, 2) if total > 0 else 0.0
            storage_stats = {
                "total_bytes": total,
                "used_bytes": used,
                "free_bytes": free,
                "percent_free": percent_free,
            }
    except Exception:
        pass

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
            db_status = "disconnected"

    # Determine if caller is genuinely authenticated (valid JWT Bearer/cookie, or DISABLE_AUTH)
    has_auth = bool(getattr(app_settings, "DISABLE_AUTH", False))
    if not has_auth:
        raw_tok = ""
        auth_hdr = (request.headers.get("authorization") or "").strip()
        if auth_hdr.lower().startswith("bearer "):
            raw_tok = auth_hdr[7:].strip()
        if not raw_tok:
            raw_tok = (request.cookies.get("access_token") or "").strip()
        if raw_tok:
            try:
                payload = decode_access_token(raw_tok, secret_key=app_settings.JWT_SECRET_KEY)
                has_auth = bool(payload and payload.get("sub"))
            except Exception:
                has_auth = False
    if not has_auth:
        return {
            "status": "healthy" if db_status == "connected" else "degraded",
            "database": db_status,
            "uptime_seconds": round(uptime, 2),
        }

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


@router.get("/health/storage-breakdown", dependencies=[Depends(require_admin)])
async def get_storage_breakdown(request: Request) -> Dict[str, Any]:
    """Return disk breakdown across videos, metadata/sprites, database, and cloud cache."""
    app_settings = getattr(request.app.state, "settings", None) or global_settings
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return await compute_storage_breakdown(app_settings, repo)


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


@router.get("/metrics", include_in_schema=False, dependencies=[Depends(require_admin)])
async def prometheus_metrics() -> PlainTextResponse:
    """Expose Prometheus text exposition format metrics."""
    return PlainTextResponse(
        content=metrics_registry.render_prometheus(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )


__all__ = [
    "router",
    "APP_START_TIME",
    "_STORAGE_CACHE",
    "_dir_size_bytes",
    "_get_build_metadata",
    "invalidate_storage_cache",
]
