"""Google Drive synchronization and cloud configuration routes.

This thin façade aggregates domain sub-routers under `backend/routes/sync_routes/`
and re-exports helpers and patchable dependencies for backwards compatibility.
"""

from fastapi import APIRouter, Depends
import httpx

try:
    from backend.auth import get_current_user
    import backend.drive_accounts as drive_accounts
    import backend.drive_catalog as drive_catalog

    from backend.routes.sync_routes import accounts, config, files, oauth, oauth_client, trigger
    from backend.routes.sync_routes.helpers import (
        AddFolderRequest,
        SyncConfigRequest,
        SyncScheduleRequest,
        SyncTriggerRequest,
        _get_connected_drive_state,
        _get_settings,
        _has_existing_local_file,
        _is_admin_user,
        _purge_disconnected_drive_videos,
        _reset_user_cloud_provider,
    )
    from backend.routes.sync_routes.files import media_router as files_media_router
    from backend.routes.sync_routes.oauth import oauth_callback_router
    from backend.routes.sync_routes.oauth_helpers import (
        OAuthClientConfigRequest,
        OAuthStartRequest,
        _build_default_redirect_uri,
        _mask_client_id,
        _oauth_html_page,
        _parse_oauth_client_payload,
        _resolve_google_oauth_client,
    )
except ImportError:
    from auth import get_current_user
    import drive_accounts  # type: ignore
    import drive_catalog

    from routes.sync_routes import accounts, config, files, oauth, oauth_client, trigger  # type: ignore
    from routes.sync_routes.helpers import (  # type: ignore
        AddFolderRequest,
        SyncConfigRequest,
        SyncScheduleRequest,
        SyncTriggerRequest,
        _get_connected_drive_state,
        _get_settings,
        _has_existing_local_file,
        _is_admin_user,
        _purge_disconnected_drive_videos,
        _reset_user_cloud_provider,
    )
    from routes.sync_routes.files import media_router as files_media_router  # type: ignore
    from routes.sync_routes.oauth import oauth_callback_router  # type: ignore
    from routes.sync_routes.oauth_helpers import (  # type: ignore
        OAuthClientConfigRequest,
        OAuthStartRequest,
        _build_default_redirect_uri,
        _mask_client_id,
        _oauth_html_page,
        _parse_oauth_client_payload,
        _resolve_google_oauth_client,
    )

try:
    from backend.permissions import require_feature as _require_sync_feature
except ImportError:
    from permissions import require_feature as _require_sync_feature

router = APIRouter(
    prefix="/api/sync",
    tags=["sync"],
    dependencies=[Depends(_require_sync_feature("drive"))],
)

router.include_router(config.router)
router.include_router(trigger.router)
router.include_router(oauth.router)
router.include_router(oauth_client.router)
router.include_router(accounts.router)
router.include_router(files.router)

__all__ = [
    "router",
    "oauth_callback_router",
    "files_media_router",
    "httpx",
    "drive_accounts",
    "drive_catalog",
    "SyncConfigRequest",
    "SyncTriggerRequest",
    "AddFolderRequest",
    "SyncScheduleRequest",
    "OAuthClientConfigRequest",
    "OAuthStartRequest",
    "_reset_user_cloud_provider",
    "_get_settings",
    "_is_admin_user",
    "_has_existing_local_file",
    "_get_connected_drive_state",
    "_purge_disconnected_drive_videos",
    "_parse_oauth_client_payload",
    "_build_default_redirect_uri",
    "_resolve_google_oauth_client",
    "_mask_client_id",
    "_oauth_html_page",
]
