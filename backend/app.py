"""FastAPI Application Factory for driveConnector.

Enables zero-dependency isolated testing with pure in-memory fixtures
and clean dependency injection.
"""

from contextlib import asynccontextmanager
import logging
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.config import Settings, settings as global_settings
from backend.database import (
    AbstractMediaRepository,
    InMemoryMediaRepository,
    MongoMediaRepository,
    close_db,
    get_repository,
    init_db,
    set_repository,
)
import backend.drive_catalog as drive_catalog
from backend.metadata import resolve_metadata_asset
from backend.providers.base import StorageProvider
from backend.providers.local import LocalFileSystemProvider
from backend.routes.auth import router as auth_router
from backend.routes.health import router as health_router
from backend.routes.media import router as media_router
from backend.routes.sync import router as sync_router

logger = logging.getLogger("driveconnector")


def create_app(
    settings: Optional[Settings] = None,
    db: Optional[Any] = None,
    storage_provider: Optional[StorageProvider] = None,
    drive_client: Optional[Any] = None,
    testing: bool = False,
) -> FastAPI:
    """Instantiate and configure FastAPI application with modular routers and DI."""
    app_settings = settings or global_settings

    # 1. Initialize and attach persistence repository immediately to state
    if db is not None:
        if isinstance(db, AbstractMediaRepository):
            repo = db
        elif hasattr(db, "find_one") or hasattr(db, "collection"):
            repo = InMemoryMediaRepository()
        elif hasattr(db, "__getitem__"):
            repo = MongoMediaRepository(db)
        else:
            repo = InMemoryMediaRepository()
    elif testing:
        repo = InMemoryMediaRepository()
    else:
        repo = get_repository()

    set_repository(repo)

    # 2. Storage Provider Setup
    if storage_provider is not None:
        provider = storage_provider
    else:
        provider = LocalFileSystemProvider(app_settings.videos_dir)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if not testing and db is None:
            try:
                await init_db()
                app.state.repository = get_repository()
            except Exception as e:
                logger.warning(f"Failed to initialize DB: {e}.")
                set_repository(app.state.repository)

            try:
                await drive_catalog.load_drive_config_from_db()
            except Exception as e:
                logger.info(f"Drive config restore notice: {e}")

        # Seed Admin User if not testing
        if not testing:
            try:
                from backend.auth import init_admin_user
                await init_admin_user()
            except Exception as e:
                logger.info(f"Admin initialization notice: {e}")

        yield

        # Shutdown cleanup
        cloud_provider = getattr(app.state, "cloud_provider", None)
        if cloud_provider is not None and hasattr(cloud_provider, "close"):
            try:
                await cloud_provider.close()
            except Exception:
                pass

        if not testing and db is None:
            try:
                await close_db()
            except Exception:
                pass

    app = FastAPI(
        title="driveConnector Media Server",
        description="Modern hybrid media streaming connector for cloud and local media.",
        version="2.0.0",
        lifespan=lifespan,
    )

    # Attach to application state immediately
    app.state.settings = app_settings
    app.state.repository = repo
    app.state.storage_provider = provider
    app.state.cloud_provider = None
    app.state.transfers = {}
    if drive_client is not None:
        app.state.drive_client = drive_client

    # CORS Middleware (never combine wildcard origin with allow_credentials=True)
    allow_creds = False if app_settings.CORS_ORIGINS == ["*"] else True
    app.add_middleware(
        CORSMiddleware,
        allow_origins=app_settings.CORS_ORIGINS,
        allow_credentials=allow_creds,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Register modular API routers
    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(media_router)
    app.include_router(sync_router)

    # Serve protected metadata assets (posters, hover previews, VTT, sprites)
    @app.api_route("/metadata/{video_id}/{asset_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def serve_metadata_asset(video_id: str, asset_path: str, request: Request):
        target = resolve_metadata_asset(video_id, asset_path, storage_dir=app_settings.storage_dir)
        if not target.is_file():
            return JSONResponse({"detail": "Metadata asset not found"}, status_code=404)
        return FileResponse(target)

    # Mount static assets and root index
    static_dir = Path(__file__).resolve().parent / "static"
    if static_dir.exists():
        app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

        @app.get("/", include_in_schema=False)
        async def serve_index():
            index_path = static_dir / "index.html"
            if index_path.is_file():
                return FileResponse(index_path, media_type="text/html")
            return JSONResponse({"status": "driveConnector API online"})

    return app


# Default ASGI application instance for production deployment
app = create_app()
