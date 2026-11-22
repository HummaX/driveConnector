"""Health check and system telemetry route."""

from datetime import datetime
from pathlib import Path
import shutil
import time
from typing import Any, Dict

from fastapi import APIRouter, Depends, Request

try:
    from backend.config import settings
    from backend.database import get_repository
except ImportError:
    from config import settings
    from database import get_repository

router = APIRouter(prefix="/api", tags=["health"])

APP_START_TIME = time.time()


@router.api_route("/health", methods=["GET", "HEAD"])
async def health_check(request: Request) -> Any:
    """Liveness probe reporting service status, uptime, and storage capacity."""
    if request.method == "HEAD":
        from fastapi.responses import Response as PlainResponse
        return PlainResponse(content=b"", status_code=200)

    uptime = time.time() - APP_START_TIME

    # Check storage capacity
    storage_dir = Path(settings.STORAGE_DIR).resolve()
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

    # Check repository status
    repo = getattr(request.app.state, "repository", None) or get_repository()
    db_status = "connected" if repo is not None else "unavailable"

    return {
        "status": "healthy",
        "version": "2.0.0",
        "timestamp": datetime.utcnow().isoformat(),
        "uptime_seconds": round(uptime, 2),
        "database": db_status,
        "storage": storage_stats,
    }
