"""Media catalog CRUD, local scanning, URL/Drive ingestion, and RFC 9110 Range streaming routes.

This thin façade aggregates domain sub-routers under `backend/routes/media_routes/` and
re-exports helpers, schemas, and patchable symbols for backwards compatibility.
"""

import shutil

from fastapi import APIRouter
import httpx

try:
    from backend.downloader import validate_external_url
    import backend.drive_accounts as drive_accounts
    import backend.drive_catalog as drive_catalog
    from backend.media_enrichment import validate_subtitle_url
    from backend.metadata import (
        compute_file_fingerprint,
        extract_tracks_single_pass,
        extract_visual_fingerprint,
        generate_poster,
        generate_vtt_sprites,
        probe_video,
    )
    from backend.transfer_jobs import run_download_url_job

    from backend.routes.media_routes import (
        analytics,
        audio_tracks,
        browser_app_prefs,
        catalog,
        cloud_download,
        dedup,
        enrichment,
        feeds,
        items,
        library,
        playback,
        streaming,
        subtitles_sprites,
        transfers,
        uploads,
        user_extras,
        user_prefs,
    )
    from backend.routes.media_routes.catalog import scan_local_media
    from backend.routes.media_routes.catalog_maintenance import (
        SERVER_INSTANCE_FILE,
        SERVER_INSTANCE_SETTING_KEY,
        auto_reset_catalog_on_new_server,
        reconcile_catalog_with_disk,
    )
    from backend.routes.media_routes.cloud_download import download_cloud_media_to_local
    from backend.routes.media_routes.dedup import deduplicate_library
    from backend.routes.media_routes.file_helpers import (
        AUDIO_READ_CHUNK_BYTES,
        AUDIO_STREAM_BURST_BYTES,
        CLOUD_STREAM_BURST_BYTES,
        MEDIA_EXTENSIONS,
        _async_file_reader,
        _build_download_disposition,
        _cleanup_video_disk_artifacts,
        _is_audio_m4a_corrupt,
        _is_internal_media_title,
        _resolve_local_media_path,
    )
    from backend.routes.media_routes.helpers import (
        _assert_can_write,
        _ensure_ssd_reserve_available,
        _get_broker,
        _get_cloud_provider,
        _get_settings,
        _get_transfers,
        _is_admin_user,
        _must_run_locally,
        _video_belongs_to_user,
    )
    from backend.routes.media_routes.library import list_media
    from backend.routes.media_routes.recovery import (
        _extract_and_save_metadata,
        recover_interrupted_jobs,
    )
    from backend.routes.media_routes.schemas import (
        AppPrefsPayload,
        BrowserDataPayload,
        BulkActionRequest,
        FollowedCreatorsPayload,
        IngestUrlRequest,
        LocalHlsStartRequest,
        MediaFlagsRequest,
        MetadataEnrichRequest,
        PlaybackTelemetryRequest,
        PrivacyPrefsPayload,
        RgFavoritesPayload,
        SubtitleFetchRequest,
        UploadToDriveRequest,
        WatchProgressRequest,
    )
except ImportError:
    from downloader import validate_external_url
    import drive_accounts  # type: ignore
    import drive_catalog
    from media_enrichment import validate_subtitle_url  # type: ignore
    from metadata import (
        compute_file_fingerprint,
        extract_tracks_single_pass,
        extract_visual_fingerprint,
        generate_poster,
        generate_vtt_sprites,
        probe_video,
    )
    from transfer_jobs import run_download_url_job  # type: ignore

    from routes.media_routes import (  # type: ignore
        analytics,
        audio_tracks,
        browser_app_prefs,
        catalog,
        cloud_download,
        dedup,
        enrichment,
        feeds,
        items,
        library,
        playback,
        streaming,
        subtitles_sprites,
        transfers,
        uploads,
        user_extras,
        user_prefs,
    )
    from routes.media_routes.catalog import scan_local_media  # type: ignore
    from routes.media_routes.catalog_maintenance import (  # type: ignore
        SERVER_INSTANCE_FILE,
        SERVER_INSTANCE_SETTING_KEY,
        auto_reset_catalog_on_new_server,
        reconcile_catalog_with_disk,
    )
    from routes.media_routes.cloud_download import download_cloud_media_to_local  # type: ignore
    from routes.media_routes.dedup import deduplicate_library  # type: ignore
    from routes.media_routes.file_helpers import (  # type: ignore
        AUDIO_READ_CHUNK_BYTES,
        AUDIO_STREAM_BURST_BYTES,
        CLOUD_STREAM_BURST_BYTES,
        MEDIA_EXTENSIONS,
        _async_file_reader,
        _build_download_disposition,
        _cleanup_video_disk_artifacts,
        _is_audio_m4a_corrupt,
        _is_internal_media_title,
        _resolve_local_media_path,
    )
    from routes.media_routes.helpers import (  # type: ignore
        _assert_can_write,
        _ensure_ssd_reserve_available,
        _get_broker,
        _get_cloud_provider,
        _get_settings,
        _get_transfers,
        _is_admin_user,
        _must_run_locally,
        _video_belongs_to_user,
    )
    from routes.media_routes.library import list_media  # type: ignore
    from routes.media_routes.recovery import (  # type: ignore
        _extract_and_save_metadata,
        recover_interrupted_jobs,
    )
    from routes.media_routes.schemas import (  # type: ignore
        AppPrefsPayload,
        BrowserDataPayload,
        BulkActionRequest,
        FollowedCreatorsPayload,
        IngestUrlRequest,
        LocalHlsStartRequest,
        MediaFlagsRequest,
        MetadataEnrichRequest,
        PlaybackTelemetryRequest,
        PrivacyPrefsPayload,
        RgFavoritesPayload,
        SubtitleFetchRequest,
        UploadToDriveRequest,
        WatchProgressRequest,
    )

router = APIRouter(prefix="/api/media", tags=["media"])

# Static paths MUST be registered before parameterized `/{video_id}` routes.
router.add_api_route("", list_media, methods=["GET"])
router.include_router(library.router)
router.include_router(catalog.router)
router.include_router(transfers.router)
router.include_router(uploads.router)
router.include_router(user_prefs.router)
router.include_router(browser_app_prefs.router)
router.include_router(user_extras.router)
router.include_router(feeds.router)
router.include_router(enrichment.router)
router.include_router(analytics.router)
router.include_router(dedup.router)

# Parameterized `/{video_id}` routes
router.include_router(items.router)
router.include_router(cloud_download.router)
router.include_router(streaming.router)
router.include_router(audio_tracks.router)
router.include_router(subtitles_sprites.router)
router.include_router(playback.router)

__all__ = [
    "router",
    "MEDIA_EXTENSIONS",
    "CLOUD_STREAM_BURST_BYTES",
    "AUDIO_STREAM_BURST_BYTES",
    "AUDIO_READ_CHUNK_BYTES",
    "SERVER_INSTANCE_FILE",
    "SERVER_INSTANCE_SETTING_KEY",
    "IngestUrlRequest",
    "WatchProgressRequest",
    "BulkActionRequest",
    "MediaFlagsRequest",
    "PrivacyPrefsPayload",
    "RgFavoritesPayload",
    "BrowserDataPayload",
    "AppPrefsPayload",
    "UploadToDriveRequest",
    "FollowedCreatorsPayload",
    "SubtitleFetchRequest",
    "LocalHlsStartRequest",
    "PlaybackTelemetryRequest",
    "MetadataEnrichRequest",
    "shutil",
    "httpx",
    "drive_accounts",
    "drive_catalog",
    "probe_video",
    "generate_poster",
    "extract_tracks_single_pass",
    "generate_vtt_sprites",
    "compute_file_fingerprint",
    "extract_visual_fingerprint",
    "validate_external_url",
    "validate_subtitle_url",
    "run_download_url_job",
    "_extract_and_save_metadata",
    "recover_interrupted_jobs",
    "reconcile_catalog_with_disk",
    "auto_reset_catalog_on_new_server",
    "_ensure_ssd_reserve_available",
    "_get_cloud_provider",
    "_build_download_disposition",
    "_is_audio_m4a_corrupt",
    "_video_belongs_to_user",
    "list_media",
    "scan_local_media",
    "download_cloud_media_to_local",
    "deduplicate_library",
]
