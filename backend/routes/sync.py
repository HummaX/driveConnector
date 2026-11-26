"""Google Drive synchronization and cloud configuration routes."""

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel

try:
    from backend.auth import get_current_user
    from backend.config import settings
    from backend.database import get_repository
    import backend.drive_catalog as drive_catalog
except ImportError:
    from auth import get_current_user
    from config import settings
    from database import get_repository
    import drive_catalog

router = APIRouter(prefix="/api/sync", tags=["sync"])


class SyncConfigRequest(BaseModel):
    auth_type: Optional[str] = None
    api_key: Optional[str] = None
    service_account_json: Optional[str] = None
    folder_id: Optional[str] = None
    clear_credentials: Optional[bool] = False


class SyncTriggerRequest(BaseModel):
    folder_id: Optional[str] = None


@router.get("/config")
async def get_sync_configuration() -> Dict[str, Any]:
    """Retrieve masked cloud drive configuration for UI presentation."""
    cfg = await drive_catalog.get_drive_config()
    return drive_catalog.mask_drive_config(cfg)


@router.post("/config")
async def update_sync_configuration(
    payload: SyncConfigRequest,
    request: Request,
) -> Dict[str, Any]:
    """Update cloud storage credentials safely."""
    data = payload.model_dump(exclude_unset=True)
    updated = await drive_catalog.save_drive_config(data)

    # Reset cached cloud_provider so subsequent streams pick up new credentials
    old_provider = getattr(request.app.state, "cloud_provider", None)
    request.app.state.cloud_provider = None
    if old_provider is not None and hasattr(old_provider, "close"):
        try:
            await old_provider.close()
        except Exception:
            pass

    return drive_catalog.mask_drive_config(updated)


@router.post("/test")
async def test_sync_connection(
    payload: Optional[SyncConfigRequest] = None,
) -> Dict[str, Any]:
    """Test Google Drive connectivity with optional provisional credentials."""
    data = payload.model_dump(exclude_unset=True) if payload else None
    return await drive_catalog.test_drive_connection(test_params=data)


@router.post("/trigger")
async def trigger_drive_sync(
    request: Request,
    payload: Optional[SyncTriggerRequest] = None,
) -> Dict[str, Any]:
    """Initiate Google Drive catalog synchronization with concurrency protection."""
    folder_id = payload.folder_id if payload else None

    # Retrieve or initialize DriveCatalogService from app state
    sync_service = getattr(request.app.state, "drive_sync_service", None)
    if sync_service is None:
        drive_service = getattr(request.app.state, "drive_client", None)
        repo = getattr(request.app.state, "repository", None) or get_repository()
        sync_service = drive_catalog.DriveCatalogService(
            drive_service=drive_service, repository=repo
        )
        request.app.state.drive_sync_service = sync_service

    if sync_service.is_syncing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A synchronization process is already running. Please wait for completion.",
        )

    try:
        result = await sync_service.trigger_sync(folder_id=folder_id)
        return result
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Synchronization failed: {str(e)}",
        )


@router.get("/status")
async def get_sync_status(request: Request) -> Dict[str, Any]:
    """Check whether a catalog sync is currently active."""
    sync_service = getattr(request.app.state, "drive_sync_service", None)
    is_syncing = sync_service.is_syncing if sync_service else False
    last_result = sync_service.last_result if sync_service else None
    return {
        "is_syncing": is_syncing,
        "last_result": last_result,
    }
