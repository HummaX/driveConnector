"""FastAPI Application Factory for driveConnector.

Enables zero-dependency isolated testing with pure in-memory fixtures
and clean dependency injection.
"""

from contextlib import asynccontextmanager
import asyncio
import hmac
import logging
from pathlib import Path
import time
from typing import Any, Optional
import uuid

from fastapi import Depends, FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.auth import (
    device_session_store,
    get_current_user_flexible,
    rate_limiter,
    refresh_token_store,
    web_code_store,
)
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
from backend.hls_manager import HLSSessionManager
from backend.legal_pages import PRIVACY_POLICY_HTML, TERMS_OF_SERVICE_HTML
from backend.media_enrichment import backfill_missing_networks
from backend.metadata import resolve_metadata_asset
from backend.observability import configure_logging, init_sentry_if_configured, metrics_registry
from backend.providers.base import StorageProvider
from backend.providers.local import LocalFileSystemProvider
from backend.redis_queue import TransferJobBroker
from backend.routes.auth import router as auth_router
from backend.routes.client_sessions import router as client_sessions_router
from backend.routes.health import router as health_router
from backend.routes.media import (
    auto_reset_catalog_on_new_server,
    reconcile_catalog_with_disk,
    recover_interrupted_jobs,
    router as media_router,
)
from backend.routes.playlists import router as playlists_router
from backend.routes.discover import recover_torrent_transfers_on_startup, router as discover_router
from backend.routes.sync import (
    _purge_disconnected_drive_videos,
    oauth_callback_router as sync_oauth_callback_router,
    router as sync_router,
)
from backend.sprite_worker import AnimatedSpriteQueue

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
    if not testing:
        configure_logging(
            getattr(app_settings, "LOG_LEVEL", "INFO"),
            getattr(app_settings, "LOG_FORMAT", "text"),
        )
        init_sentry_if_configured(
            getattr(app_settings, "SENTRY_DSN", ""),
            getattr(app_settings, "ENVIRONMENT", "production"),
        )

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
        refresh_token_store.attach_repository(None)
        device_session_store.attach_repository(None)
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
        auto_sync_task = None
        network_backfill_task = None
        try:
            await app.state.transfer_broker.connect()
            if app.state.transfer_broker.use_redis and app.state.transfer_broker.redis is not None:
                rate_limiter.attach_redis(app.state.transfer_broker.redis)
                refresh_token_store.attach_redis(app.state.transfer_broker.redis)
                web_code_store.attach_redis(app.state.transfer_broker.redis)
                device_session_store.attach_redis(app.state.transfer_broker.redis)
        except Exception as e:
            logger.info(f"Transfer broker notice: {e}")
        if not testing and db is None:
            try:
                await init_db()
                app.state.repository = get_repository()
            except Exception as e:
                logger.error(f"Failed to initialize MongoDB: {e}")
                raise

            device_session_store.attach_repository(app.state.repository)
            refresh_token_store.attach_repository(app.state.repository)
            try:
                auto_reset = await auto_reset_catalog_on_new_server(
                    app.state.repository,
                    app_settings,
                    transfers=app.state.transfers,
                )
                if auto_reset.get("status") == "migrated_reset":
                    logger.warning(
                        "New server detected (%s -> %s): auto-reset catalog (%d old videos & %d continue-watching entries cleared); users and Google Drive data preserved",
                        auto_reset.get("previous_instance_id"),
                        auto_reset.get("instance_id"),
                        auto_reset.get("deleted_videos", 0),
                        auto_reset.get("cleared_continue_watching", 0),
                    )
                elif auto_reset.get("status") == "registered":
                    logger.info("Registered server instance fingerprint %s", auto_reset.get("instance_id"))
            except Exception as e:
                logger.warning(f"Server fingerprint catalog check notice: {e}")

            try:
                collapsed = await device_session_store.consolidate_duplicates()
                if collapsed:
                    logger.info("Startup consolidated %d duplicate device login sessions", collapsed)
            except Exception as e:
                logger.debug(f"Device session consolidation notice: {e}")

            try:
                await drive_catalog.load_drive_config_from_db()
            except Exception as e:
                logger.info(f"Drive config restore notice: {e}")

            try:
                recovery = await recover_interrupted_jobs(
                    app.state.repository, app_settings, app.state.transfers, resume_metadata=True
                )
                if any(recovery.values()):
                    logger.info("Startup recovery summary: %s", recovery)
            except Exception as e:
                logger.warning(f"Startup recovery notice: {e}")

            try:
                reconciled = await reconcile_catalog_with_disk(
                    app.state.repository,
                    app_settings,
                    active_transfers=app.state.transfers,
                )
                if reconciled.get("pruned_orphans") or reconciled.get("downgraded_cloud"):
                    logger.info(
                        "Startup catalog reconciliation: pruned %d orphan records, downgraded %d missing cloud cache items",
                        reconciled.get("pruned_orphans", 0),
                        reconciled.get("downgraded_cloud", 0),
                    )
            except Exception as e:
                logger.warning(f"Startup catalog reconciliation notice: {e}")

            try:
                removed_cloud, _ = await _purge_disconnected_drive_videos(
                    app.state.repository,
                    getattr(app_settings, "ADMIN_USERNAME", "admin"),
                    is_admin=True,
                    include_all_cloud=False,
                )
                if removed_cloud:
                    logger.info("Startup cleanup removed %d disconnected Google Drive videos", removed_cloud)
            except Exception as e:
                logger.warning(f"Startup disconnected Drive cleanup notice: {e}")

            try:
                recovered_torrents = await recover_torrent_transfers_on_startup(app)
                if recovered_torrents:
                    logger.info("Re-attached %d in-flight cloud downloads", recovered_torrents)
            except Exception as e:
                logger.info(f"Download startup recovery notice: {e}")

        # Seed Admin User if not testing
        if not testing:
            device_session_store.attach_repository(app.state.repository)
            refresh_token_store.attach_repository(app.state.repository)
            try:
                from backend.auth import init_admin_user
                await init_admin_user(app.state.repository)
            except Exception as e:
                logger.info(f"Admin initialization notice: {e}")

            async def _auto_sync_loop():
                last_runs: dict[str, float] = {}
                last_enrich = 0.0
                while True:
                    await asyncio.sleep(60)
                    try:
                        now_mono = time.monotonic()
                        if (now_mono - last_enrich) >= 300:
                            last_enrich = now_mono
                            try:
                                from backend.media_enrichment import enrich_video_record

                                unmatched, _ = await app.state.repository.list_videos(skip=0, limit=100)
                                todo = [
                                    v
                                    for v in unmatched
                                    if not v.get("imdb_id")
                                    or not v.get("poster_url")
                                    or str(v.get("poster_url") or "").startswith("/metadata/")
                                    or not v.get("media_type")
                                    or v.get("network") is None
                                ][:10]
                                for vid_doc in todo:
                                    try:
                                        await enrich_video_record(app.state.repository, vid_doc, app_settings)
                                    except Exception:
                                        pass
                            except Exception as exc:
                                logger.debug("Background auto-match notice: %s", exc)

                        sync_svc = getattr(app.state, "drive_sync_service", None)
                        if sync_svc is None:
                            sync_svc = drive_catalog.DriveCatalogService(
                                drive_service=getattr(app.state, "drive_client", None),
                                repository=app.state.repository,
                            )
                            app.state.drive_sync_service = sync_svc

                        targets: list[tuple[Optional[str], dict]] = []
                        seen_users: set[str] = set()
                        try:
                            all_users = await app.state.repository.list_users()
                        except Exception:
                            all_users = []
                        for udoc in all_users:
                            uname = str(udoc.get("username") or "").strip()
                            if not uname or uname in seen_users or udoc.get("disabled"):
                                continue
                            seen_users.add(uname)
                            ucfg = await drive_catalog.get_drive_config(username=uname)
                            targets.append((uname, ucfg))

                        global_cfg = drive_catalog.get_active_drive_config()
                        if int(global_cfg.get("auto_sync_interval_minutes") or 0) > 0:
                            targets.append((None, global_cfg))

                        for uname, cfg in targets:
                            interval = int(cfg.get("auto_sync_interval_minutes") or 0)
                            if interval <= 0:
                                continue
                            run_key = f"user:{uname}" if uname else "__global__"
                            last_ts = last_runs.get(run_key, 0.0)
                            if (now_mono - last_ts) < interval * 60:
                                continue
                            last_runs[run_key] = now_mono
                            folders = cfg.get("drive_folders") or []
                            if folders:
                                for entry in folders:
                                    fid = entry.get("folder_id")
                                    if fid:
                                        await drive_catalog.sync_drive_catalog(
                                            folder_id=fid,
                                            service_override=getattr(app.state, "drive_client", None),
                                            repo_override=app.state.repository,
                                            root_label=entry.get("name", ""),
                                            username=uname,
                                        )
                            elif cfg.get("folder_id") or cfg.get("service_account_json"):
                                if uname is None:
                                    if not sync_svc.is_syncing:
                                        await sync_svc.trigger_sync()
                                else:
                                    await drive_catalog.sync_drive_catalog(
                                        folder_id=cfg.get("folder_id"),
                                        service_override=getattr(app.state, "drive_client", None),
                                        repo_override=app.state.repository,
                                        username=uname,
                                    )
                    except asyncio.CancelledError:
                        break
                    except Exception as exc:
                        logger.warning("Auto-sync tick skipped: %s", exc)

            auto_sync_task = asyncio.create_task(_auto_sync_loop())
            network_backfill_task = asyncio.create_task(backfill_missing_networks(app.state.repository))
            app.state.hls_manager.cleanup_orphaned_dirs()
            app.state.hls_manager.start_reaper()

        yield

        # Shutdown cleanup
        if network_backfill_task is not None:
            network_backfill_task.cancel()
            try:
                await network_backfill_task
            except asyncio.CancelledError:
                pass
        try:
            await app.state.hls_manager.shutdown()
        except Exception:
            pass
        try:
            await app.state.sprite_queue.shutdown()
        except Exception:
            pass
        if auto_sync_task is not None:
            auto_sync_task.cancel()
            try:
                await auto_sync_task
            except asyncio.CancelledError:
                pass

        dl_tasks = getattr(app.state, "download_tasks", None)
        if isinstance(dl_tasks, dict):
            for t in list(dl_tasks.values()):
                if t is not None and hasattr(t, "done") and not t.done():
                    t.cancel()
            for t in list(dl_tasks.values()):
                if t is not None and hasattr(t, "__await__"):
                    try:
                        await t
                    except (asyncio.CancelledError, Exception):
                        pass

        cloud_provider = getattr(app.state, "cloud_provider", None)
        if cloud_provider is not None and hasattr(cloud_provider, "close"):
            try:
                await cloud_provider.close()
            except Exception:
                pass
        by_user_providers = getattr(app.state, "cloud_providers_by_user", None)
        if isinstance(by_user_providers, dict):
            for u_prov in list(by_user_providers.values()):
                if u_prov is not None and hasattr(u_prov, "close"):
                    try:
                        await u_prov.close()
                    except Exception:
                        pass

        if not testing and db is None:
            try:
                await close_db()
            except Exception:
                pass
        try:
            await app.state.transfer_broker.close()
        except Exception:
            pass

    app = FastAPI(
        title="driveConnector Media Server",
        description="Modern hybrid media streaming connector for cloud and local media.",
        version="2.1.0",
        lifespan=lifespan,
    )

    # Attach to application state immediately
    app.state.settings = app_settings
    app.state.repository = repo
    app.state.storage_provider = provider
    app.state.cloud_provider = None
    app.state.transfers = {}
    app.state.transfer_broker = TransferJobBroker(
        redis_url="" if testing else getattr(app_settings, "REDIS_URL", ""),
        transfers_mirror=app.state.transfers,
        local_concurrency=getattr(app_settings, "REDIS_WORKER_CONCURRENCY", 4),
    )
    app.state.hls_manager = HLSSessionManager(
        app_settings.hls_ram_dir,
        idle_timeout_seconds=getattr(app_settings, "HLS_SESSION_IDLE_SECONDS", 120),
        max_sessions=getattr(app_settings, "MAX_HLS_SESSIONS", 4),
    )
    app.state.sprite_queue = AnimatedSpriteQueue(
        app_settings.sprites_dir,
        max_concurrent=2,
        worker_threads=max(2, app_settings.processing_cpu_threads // 2),
    )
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

    # Security (CSRF for cookie-only mutations), Observability & Static Revalidation Middleware
    @app.middleware("http")
    async def observability_and_security_middleware(request: Request, call_next):
        req_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
        start_ts = time.perf_counter()

        # CSRF double-submit verification for browser cookie-only API mutations
        _csrf_exempt_paths = {
            "/api/auth/token",
            "/api/auth/register",
            "/api/auth/web-code/verify",
            "/api/auth/refresh",
            "/api/auth/logout",
        }
        if (
            getattr(app_settings, "CSRF_ENFORCE_COOKIE_AUTH", True)
            and request.method in ("POST", "PUT", "PATCH", "DELETE")
            and request.url.path.startswith("/api/")
            and request.url.path not in _csrf_exempt_paths
            and not request.headers.get("authorization")
            and "access_token" in request.cookies
        ):
            cookie_csrf = request.cookies.get("csrf_token", "")
            header_csrf = request.headers.get("X-CSRF-Token", "")
            if not cookie_csrf or not header_csrf or not hmac.compare_digest(header_csrf, cookie_csrf):
                return JSONResponse(
                    {"detail": "CSRF validation failed"},
                    status_code=status.HTTP_403_FORBIDDEN,
                    headers={"X-Request-ID": req_id},
                )

        response = await call_next(request)
        elapsed = time.perf_counter() - start_ts

        if request.url.path in ("/", "/admin") or request.url.path.startswith("/static/"):
            response.headers.setdefault("Cache-Control", "no-cache")
        response.headers.setdefault("X-Request-ID", req_id)

        try:
            metrics_registry.record_http_request(
                request.method, request.url.path, response.status_code, elapsed
            )
            metrics_registry.set_gauges(
                active_transfers=len(getattr(app.state, "transfers", {}) or {}),
                active_hls=len(getattr(getattr(app.state, "hls_manager", None), "sessions", {}) or {}),
            )
            logger.info(
                "http_request",
                extra={
                    "request_id": req_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status_code": response.status_code,
                    "duration_ms": round(elapsed * 1000.0, 2),
                },
            )
        except Exception:
            pass
        return response

    # Register modular API routers
    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(client_sessions_router)
    app.include_router(media_router)
    app.include_router(playlists_router)
    app.include_router(sync_router)
    app.include_router(sync_oauth_callback_router)
    app.include_router(discover_router)

    # Serve protected metadata assets (posters, hover previews, VTT, sprites) with tenant scoping
    @app.api_route(
        "/metadata/{video_id}/{asset_path:path}",
        methods=["GET", "HEAD"],
        include_in_schema=False,
    )
    async def serve_metadata_asset(
        video_id: str,
        asset_path: str,
        request: Request,
        current_user: dict = Depends(get_current_user_flexible),
    ):
        active_repo = getattr(request.app.state, "repository", None) or get_repository()
        video = await active_repo.get_by_id(video_id)
        is_admin = bool(
            current_user.get("role") == "admin"
            or current_user.get("username") == getattr(app_settings, "ADMIN_USERNAME", "admin")
        )
        if video is not None:
            owner = (video.get("owner_username") or "").strip()
            if not is_admin:
                if not owner or owner != current_user.get("username"):
                    return JSONResponse({"detail": "Metadata asset not found"}, status_code=404)
        elif not getattr(app_settings, "DISABLE_AUTH", False) and not is_admin:
            return JSONResponse({"detail": "Metadata asset not found"}, status_code=404)

        target = resolve_metadata_asset(video_id, asset_path, storage_dir=app_settings.storage_dir)
        if not target.is_file():
            return JSONResponse({"detail": "Metadata asset not found"}, status_code=404)
        cache_hdrs = {"Cache-Control": "private, max-age=86400", "Vary": "Accept"}
        if asset_path == "poster.jpg" and "image/webp" in request.headers.get("accept", "").lower():
            webp_target = target.with_suffix(".webp")
            if webp_target.is_file():
                return FileResponse(webp_target, media_type="image/webp", headers=cache_hdrs)
        return FileResponse(target, headers=cache_hdrs)

    # Mount static assets and root index
    static_dir = Path(__file__).resolve().parent / "static"

    # Prefer the compiled Vite + React + TypeScript SPA when it has been built
    spa_candidates = [
        Path("/app/frontend_dist"),
        Path(__file__).resolve().parents[1] / "frontend" / "dist",
    ]
    spa_dir = next((p for p in spa_candidates if (p / "index.html").is_file()), None)
    if spa_dir is not None and (spa_dir / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=str(spa_dir / "assets")), name="spa-assets")

    if static_dir.exists():
        app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

    @app.get("/", include_in_schema=False)
    async def serve_index():
        if spa_dir is not None:
            return FileResponse(spa_dir / "index.html", media_type="text/html")
        index_path = static_dir / "index.html"
        if index_path.is_file():
            return FileResponse(index_path, media_type="text/html")
        return JSONResponse({"status": "driveConnector API online"})

    @app.get("/admin", include_in_schema=False)
    async def serve_admin():
        if spa_dir is not None:
            return FileResponse(
                spa_dir / "index.html",
                media_type="text/html",
                headers={"Cache-Control": "no-cache"},
            )
        admin_path = static_dir / "admin.html"
        if admin_path.is_file():
            return FileResponse(
                admin_path,
                media_type="text/html",
                headers={"Cache-Control": "no-cache"},
            )
        return JSONResponse({"detail": "Admin UI not found"}, status_code=404)

    @app.get("/v/{slug}", include_in_schema=False)
    async def serve_secret_vault(slug: str):
        expected = (getattr(app_settings, "SECRET_VAULT_SLUG", "vault-9x7k") or "vault-9x7k").strip()
        if not hmac.compare_digest(slug.strip(), expected):
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        if spa_dir is not None:
            return FileResponse(
                spa_dir / "index.html",
                media_type="text/html",
                headers={"Cache-Control": "no-store"},
            )
        index_path = static_dir / "index.html"
        if index_path.is_file():
            return FileResponse(
                index_path,
                media_type="text/html",
                headers={"Cache-Control": "no-store"},
            )
        return HTMLResponse("<!doctype html><html><body>Private Vault</body></html>", headers={"Cache-Control": "no-store"})

    @app.get("/privacy", response_class=HTMLResponse, include_in_schema=False)
    async def serve_privacy_policy():
        return HTMLResponse(
            content=PRIVACY_POLICY_HTML,
            headers={"Cache-Control": "public, max-age=3600"},
        )

    @app.get("/terms", response_class=HTMLResponse, include_in_schema=False)
    async def serve_terms_of_service():
        return HTMLResponse(
            content=TERMS_OF_SERVICE_HTML,
            headers={"Cache-Control": "public, max-age=3600"},
        )

    return app


# Default ASGI application instance for production deployment
app = create_app()
