"""Modular route package for driveConnector."""

from backend.routes.auth import router as auth_router
from backend.routes.health import router as health_router
from backend.routes.media import router as media_router
from backend.routes.sync import router as sync_router

__all__ = ["health_router", "auth_router", "media_router", "sync_router"]
