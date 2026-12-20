"""Catalog discovery, torrent streaming, RAM-backed HLS session control, and WebP sprite routes.

This thin façade aggregates domain sub-routers under `backend/routes/discover_routes/`
and re-exports trackers, helpers, and patchable symbols for backwards compatibility.
"""

import socket

from fastapi import APIRouter
import httpx

try:
    from backend.torrent_client import (
        add_magnet,
        apply_torrent_speed_preferences,
        delete_torrent,
        get_torrent_files,
        get_torrent_transfer_stats,
        get_torrents,
        is_torrent_client_available,
        pause_torrent,
        prioritize_torrent_files,
        resume_torrent,
        set_torrent_file_priority,
    )
    from backend.torrent_parser import parse_torrent_filename

    from backend.routes.discover_routes import (
        catalog_meta,
        catalog_streams,
        download_season,
        downloads,
        hls,
        sprites,
        vpn_status,
        wireguard,
    )
    from backend.routes.discover_routes.catalog_meta import _CATALOG_CACHE, get_discover_meta
    from backend.routes.discover_routes.catalog_streams import list_discover_streams, parse_provider_stream
    from backend.routes.discover_routes.download_season import download_discover_season
    from backend.routes.discover_routes.downloads import download_discover_stream
    from backend.routes.discover_routes.helpers import (
        _assert_hls_session_owner,
        _assert_sprite_owner,
        _canonical_media_key,
        _effective_stream_engine_url,
        _get_download_tasks,
        _get_hls_manager,
        _get_settings,
        _get_sprite_queue,
        _get_transfers,
        _normalize_addon_base,
        _require_vpn_connected,
        _resolve_media_source,
    )
    from backend.routes.discover_routes.schemas import (
        DEFAULT_PUBLIC_TRACKERS,
        ENGINE_ULTRA_FAST_SETTINGS,
        MEDIA_EXTENSIONS,
        DiscoverDownloadRequest,
        HLSSeekRequest,
        HLSStartRequest,
        SeasonPackDownloadRequest,
        SpriteEnqueueRequest,
    )
    from backend.routes.discover_routes.torrent_controls import (
        cancel_torrent_transfer,
        pause_torrent_transfer,
        resume_torrent_transfer,
    )
    from backend.routes.discover_routes.torrent_paths import (
        _build_discover_dest_path,
        _finalize_downloaded_video,
    )
    from backend.routes.discover_routes.torrent_state import (
        _STREAM_ENGINE_TUNED_AT,
        _apply_stream_engine_speed_profile,
        _bootstrap_stream_engine,
        parse_stream_engine_stats,
        recover_torrent_transfers_on_startup,
        refresh_torrent_transfers,
    )
    from backend.routes.discover_routes.torrent_watcher import _spawn_torrent_watcher
    from backend.routes.discover_routes.vpn_geo import (
        _ENDPOINT_GEO_CACHE,
        _infer_country_code_from_profile,
        _lookup_endpoint_geo,
        infer_vpn_name,
        iso2_to_flag_emoji,
        resolve_country_info,
    )
    from backend.routes.discover_routes.vpn_status import VPNStatusTracker, _get_vpn_tracker, get_vpn_status
    from backend.routes.discover_routes.vpn_traffic import VPNTrafficTracker, _get_vpn_traffic_tracker
    from backend.routes.discover_routes.wireguard_parser import parse_and_sanitize_wireguard_conf
except ImportError:
    from torrent_client import (
        add_magnet,
        apply_torrent_speed_preferences,
        delete_torrent,
        get_torrent_files,
        get_torrent_transfer_stats,
        get_torrents,
        is_torrent_client_available,
        pause_torrent,
        prioritize_torrent_files,
        resume_torrent,
        set_torrent_file_priority,
    )
    from torrent_parser import parse_torrent_filename

    from routes.discover_routes import (  # type: ignore
        catalog_meta,
        catalog_streams,
        download_season,
        downloads,
        hls,
        sprites,
        vpn_status,
        wireguard,
    )
    from routes.discover_routes.catalog_meta import _CATALOG_CACHE, get_discover_meta  # type: ignore
    from routes.discover_routes.catalog_streams import list_discover_streams, parse_provider_stream  # type: ignore
    from routes.discover_routes.download_season import download_discover_season  # type: ignore
    from routes.discover_routes.downloads import download_discover_stream  # type: ignore
    from routes.discover_routes.helpers import (  # type: ignore
        _assert_hls_session_owner,
        _assert_sprite_owner,
        _canonical_media_key,
        _effective_stream_engine_url,
        _get_download_tasks,
        _get_hls_manager,
        _get_settings,
        _get_sprite_queue,
        _get_transfers,
        _normalize_addon_base,
        _require_vpn_connected,
        _resolve_media_source,
    )
    from routes.discover_routes.schemas import (  # type: ignore
        DEFAULT_PUBLIC_TRACKERS,
        ENGINE_ULTRA_FAST_SETTINGS,
        MEDIA_EXTENSIONS,
        DiscoverDownloadRequest,
        HLSSeekRequest,
        HLSStartRequest,
        SeasonPackDownloadRequest,
        SpriteEnqueueRequest,
    )
    from routes.discover_routes.torrent_controls import (  # type: ignore
        cancel_torrent_transfer,
        pause_torrent_transfer,
        resume_torrent_transfer,
    )
    from routes.discover_routes.torrent_paths import (  # type: ignore
        _build_discover_dest_path,
        _finalize_downloaded_video,
    )
    from routes.discover_routes.torrent_state import (  # type: ignore
        _STREAM_ENGINE_TUNED_AT,
        _apply_stream_engine_speed_profile,
        _bootstrap_stream_engine,
        parse_stream_engine_stats,
        recover_torrent_transfers_on_startup,
        refresh_torrent_transfers,
    )
    from routes.discover_routes.torrent_watcher import _spawn_torrent_watcher  # type: ignore
    from routes.discover_routes.vpn_geo import (  # type: ignore
        _ENDPOINT_GEO_CACHE,
        _infer_country_code_from_profile,
        _lookup_endpoint_geo,
        infer_vpn_name,
        iso2_to_flag_emoji,
        resolve_country_info,
    )
    from routes.discover_routes.vpn_status import VPNStatusTracker, _get_vpn_tracker, get_vpn_status  # type: ignore
    from routes.discover_routes.vpn_traffic import VPNTrafficTracker, _get_vpn_traffic_tracker  # type: ignore
    from routes.discover_routes.wireguard_parser import parse_and_sanitize_wireguard_conf  # type: ignore

router = APIRouter(tags=["discover", "hls", "sprites"])

router.include_router(catalog_streams.router)
router.include_router(catalog_meta.router)
router.include_router(downloads.router)
router.include_router(download_season.router)
router.include_router(hls.router)
router.include_router(sprites.router)
router.include_router(vpn_status.router)
router.include_router(wireguard.router)

__all__ = [
    "router",
    "MEDIA_EXTENSIONS",
    "DEFAULT_PUBLIC_TRACKERS",
    "ENGINE_ULTRA_FAST_SETTINGS",
    "HLSStartRequest",
    "HLSSeekRequest",
    "SpriteEnqueueRequest",
    "DiscoverDownloadRequest",
    "SeasonPackDownloadRequest",
    "httpx",
    "socket",
    "add_magnet",
    "apply_torrent_speed_preferences",
    "delete_torrent",
    "get_torrent_files",
    "get_torrent_transfer_stats",
    "get_torrents",
    "is_torrent_client_available",
    "pause_torrent",
    "prioritize_torrent_files",
    "resume_torrent",
    "set_torrent_file_priority",
    "parse_torrent_filename",
    "parse_provider_stream",
    "list_discover_streams",
    "get_discover_meta",
    "download_discover_stream",
    "download_discover_season",
    "parse_stream_engine_stats",
    "recover_torrent_transfers_on_startup",
    "refresh_torrent_transfers",
    "pause_torrent_transfer",
    "resume_torrent_transfer",
    "cancel_torrent_transfer",
    "_spawn_torrent_watcher",
    "_bootstrap_stream_engine",
    "_apply_stream_engine_speed_profile",
    "_build_discover_dest_path",
    "_finalize_downloaded_video",
    "_canonical_media_key",
    "_effective_stream_engine_url",
    "_assert_hls_session_owner",
    "_assert_sprite_owner",
    "_get_hls_manager",
    "_get_sprite_queue",
    "_get_transfers",
    "_get_download_tasks",
    "_get_settings",
    "_normalize_addon_base",
    "_require_vpn_connected",
    "_resolve_media_source",
    "_CATALOG_CACHE",
    "_STREAM_ENGINE_TUNED_AT",
    "_ENDPOINT_GEO_CACHE",
    "VPNStatusTracker",
    "VPNTrafficTracker",
    "_get_vpn_tracker",
    "_get_vpn_traffic_tracker",
    "get_vpn_status",
    "iso2_to_flag_emoji",
    "resolve_country_info",
    "infer_vpn_name",
    "_infer_country_code_from_profile",
    "_lookup_endpoint_geo",
    "parse_and_sanitize_wireguard_conf",
]
