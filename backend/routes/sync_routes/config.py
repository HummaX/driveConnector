"""Google Drive credential config, drive-info, and connectivity test routes."""

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
    import backend.drive_catalog as drive_catalog
except ImportError:
    from auth import get_current_user
    from database import get_repository
    import drive_catalog

from .helpers import (
    SyncConfigRequest,
    _dep,
    _get_settings,
    _is_admin_user,
    _purge_disconnected_drive_videos,
    _reset_user_cloud_provider,
)

router = APIRouter()


@router.get("/config")
async def get_sync_configuration(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Retrieve masked cloud drive configuration for the current user."""
    username = current_user["username"]
    allow_global = _is_admin_user(current_user, _get_settings(request))
    dc_mod = _dep("drive_catalog", drive_catalog)
    cfg = await dc_mod.get_drive_config(username=username)
    masked = dc_mod.mask_drive_config(cfg, allow_global_fallback=allow_global)
    if masked.get("configured") and not masked.get("drive_account"):
        drive_client = getattr(request.app.state, "drive_client", None)
        acct = await dc_mod.fetch_drive_account_details(cfg, username=username, drive_service=drive_client)
        if acct:
            updated = await dc_mod.save_drive_config({"drive_account": acct}, username=username)
            masked = dc_mod.mask_drive_config(updated, allow_global_fallback=allow_global)
    return masked


@router.get("/drive-info")
async def get_attached_drive_info(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Refresh and return the attached Google Drive account profile, email, and storage quota."""
    username = current_user["username"]
    allow_global = _is_admin_user(current_user, _get_settings(request))
    dc_mod = _dep("drive_catalog", drive_catalog)
    cfg = await dc_mod.get_drive_config(username=username)
    masked = dc_mod.mask_drive_config(cfg, allow_global_fallback=allow_global)
    if not masked.get("configured"):
        return {"connected": False, "drive_account": None, "config": masked}

    drive_client = getattr(request.app.state, "drive_client", None)
    acct = await dc_mod.fetch_drive_account_details(cfg, username=username, drive_service=drive_client)
    if acct:
        updated = await dc_mod.save_drive_config({"drive_account": acct}, username=username)
        masked = dc_mod.mask_drive_config(updated, allow_global_fallback=allow_global)
    return {"connected": True, "drive_account": masked.get("drive_account"), "config": masked}


@router.post("/config")
async def update_sync_configuration(
    payload: SyncConfigRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Update cloud storage credentials safely for the current user."""
    username = current_user["username"]
    data = payload.model_dump(exclude_unset=True)
    dc_mod = _dep("drive_catalog", drive_catalog)
    prev_email: Optional[str] = None
    if data.get("clear_credentials"):
        prev_cfg = await dc_mod.get_drive_config(username=username)
        prev_da = prev_cfg.get("drive_account")
        if isinstance(prev_da, dict):
            prev_email = str(prev_da.get("email") or "").strip().lower() or None

    try:
        updated = await dc_mod.save_drive_config(data, username=username)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    await _reset_user_cloud_provider(request, username)

    allow_global = _is_admin_user(current_user, _get_settings(request))
    masked = dc_mod.mask_drive_config(updated, allow_global_fallback=allow_global)
    if data.get("clear_credentials"):
        repo = getattr(request.app.state, "repository", None) or get_repository()
        removed_count, _ = await _purge_disconnected_drive_videos(
            repo,
            username,
            is_admin=allow_global,
            target_account_id="primary",
            target_email=prev_email,
        )
        masked["removed_cloud_videos"] = removed_count
    elif "folder_id" in data and masked.get("configured"):
        drive_client = getattr(request.app.state, "drive_client", None)
        acct = await dc_mod.fetch_drive_account_details(updated, username=username, drive_service=drive_client)
        if acct:
            updated = await dc_mod.save_drive_config({"drive_account": acct}, username=username)
            masked = dc_mod.mask_drive_config(updated, allow_global_fallback=allow_global)

    return masked


@router.post("/test")
async def test_sync_connection(
    payload: Optional[SyncConfigRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Test Google Drive connectivity with optional provisional credentials."""
    data = payload.model_dump(exclude_unset=True) if payload else None
    dc_mod = _dep("drive_catalog", drive_catalog)
    return await dc_mod.test_drive_connection(test_params=data, username=current_user["username"])
