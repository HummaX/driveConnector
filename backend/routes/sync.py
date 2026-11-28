"""Google Drive synchronization and cloud configuration routes."""

from typing import Any, Dict, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel

try:
    from backend.auth import get_current_user
    from backend.config import settings
    from backend.database import get_repository
    import backend.drive_catalog as drive_catalog
    from backend.providers.rclone_gdrive import RcloneAuthManager
except ImportError:
    from auth import get_current_user
    from config import settings
    from database import get_repository
    import drive_catalog
    from providers.rclone_gdrive import RcloneAuthManager

router = APIRouter(
    prefix="/api/sync",
    tags=["sync"],
    dependencies=[Depends(get_current_user)],
)


class SyncConfigRequest(BaseModel):
    auth_type: Optional[str] = None
    api_key: Optional[str] = None
    service_account_json: Optional[str] = None
    oauth_token: Optional[str] = None
    rclone_token: Optional[str] = None
    folder_id: Optional[str] = None
    clear_credentials: Optional[bool] = False


class RcloneFinishRequest(BaseModel):
    callback_url: str
    session_id: Optional[str] = None
    folder_id: Optional[str] = None


def _get_rclone_auth_manager(request: Request) -> RcloneAuthManager:
    mgr = getattr(request.app.state, "rclone_auth_manager", None)
    if mgr is None:
        mgr = RcloneAuthManager()
        request.app.state.rclone_auth_manager = mgr
    return mgr


class SyncTriggerRequest(BaseModel):
    folder_id: Optional[str] = None
    root_label: Optional[str] = None


class AddFolderRequest(BaseModel):
    name: str
    folder_id: str


class SyncScheduleRequest(BaseModel):
    interval_minutes: int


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
    try:
        updated = await drive_catalog.save_drive_config(data)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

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
        drive_client = getattr(request.app.state, "drive_client", None)
        cfg = await drive_catalog.get_drive_config()
        folders = cfg.get("drive_folders") or []
        if not folder_id and folders and drive_client is None:
            total_cataloged = 0
            all_items = []
            for entry in folders:
                res = await drive_catalog.sync_drive_catalog(
                    folder_id=entry.get("folder_id"),
                    repo_override=getattr(request.app.state, "repository", None) or get_repository(),
                    root_label=entry.get("name", ""),
                )
                total_cataloged += res.get("total_cataloged", 0)
                all_items.extend(res.get("items", []))
            return {"status": "success", "total_cataloged": total_cataloged, "items": all_items}

        result = await sync_service.trigger_sync(folder_id=folder_id)
        return result
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Synchronization failed: {str(e)}",
        )


@router.get("/folders")
async def list_sync_folders() -> Dict[str, Any]:
    """List configured Drive sync folders and auto-sync interval."""
    cfg = await drive_catalog.get_drive_config()
    return {
        "folders": cfg.get("drive_folders") or [],
        "auto_sync_interval_minutes": int(cfg.get("auto_sync_interval_minutes") or 0),
    }


@router.post("/folders")
async def add_sync_folder(payload: AddFolderRequest) -> Dict[str, Any]:
    """Register an additional Google Drive folder source."""
    clean_id = drive_catalog.extract_drive_id(payload.folder_id)
    if not clean_id:
        raise HTTPException(status_code=400, detail="Invalid Google Drive folder link or ID.")
    name = payload.name.strip() or clean_id
    cfg = await drive_catalog.get_drive_config()
    folders = list(cfg.get("drive_folders") or [])
    entry = {
        "id": str(uuid.uuid4()),
        "name": name,
        "folder_id": clean_id,
    }
    folders.append(entry)
    updated = await drive_catalog.save_drive_config({"drive_folders": folders})
    return {"folders": updated.get("drive_folders") or [], "added": entry}


@router.delete("/folders/{entry_id}")
async def remove_sync_folder(entry_id: str) -> Dict[str, Any]:
    """Remove a configured Google Drive folder source."""
    cfg = await drive_catalog.get_drive_config()
    folders = list(cfg.get("drive_folders") or [])
    filtered = [f for f in folders if f.get("id") != entry_id]
    if len(filtered) == len(folders):
        raise HTTPException(status_code=404, detail="Drive folder entry not found.")
    updated = await drive_catalog.save_drive_config({"drive_folders": filtered})
    return {"folders": updated.get("drive_folders") or [], "deleted": True}


@router.post("/schedule")
async def update_sync_schedule(payload: SyncScheduleRequest) -> Dict[str, Any]:
    """Set periodic automatic Drive catalog sync interval in minutes (0 disables)."""
    if payload.interval_minutes < 0 or payload.interval_minutes > 1440:
        raise HTTPException(status_code=400, detail="interval_minutes must be between 0 and 1440.")
    updated = await drive_catalog.save_drive_config(
        {"auto_sync_interval_minutes": payload.interval_minutes}
    )
    return {"auto_sync_interval_minutes": int(updated.get("auto_sync_interval_minutes") or 0)}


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


@router.get("/rclone/status")
async def get_rclone_google_auth_status(request: Request) -> Dict[str, Any]:
    """Return whether an in-UI rclone Google Sign-In session is currently active."""
    mgr = _get_rclone_auth_manager(request)
    return await mgr.get_status()


@router.post("/rclone/start")
async def start_rclone_google_auth(request: Request) -> Dict[str, Any]:
    """Start an interactive rclone Google Drive sign-in session from the server UI."""
    mgr = _get_rclone_auth_manager(request)
    try:
        return await mgr.start_auth()
    except RuntimeError as exc:
        msg = str(exc)
        code = status.HTTP_503_SERVICE_UNAVAILABLE if "not installed" in msg.lower() else status.HTTP_400_BAD_REQUEST
        raise HTTPException(status_code=code, detail=msg) from exc
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/rclone/finish")
async def finish_rclone_google_auth(
    payload: RcloneFinishRequest,
    request: Request,
) -> Dict[str, Any]:
    """Complete the rclone Google Sign-In flow with the pasted localhost callback URL and save credentials."""
    mgr = _get_rclone_auth_manager(request)
    try:
        res = await mgr.finish_auth(payload.callback_url, session_id=payload.session_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    save_payload: Dict[str, Any] = {
        "auth_type": "rclone",
        "rclone_token": res["token_json"],
    }
    if payload.folder_id is not None and payload.folder_id.strip():
        save_payload["folder_id"] = payload.folder_id.strip()

    updated = await drive_catalog.save_drive_config(save_payload)

    old_provider = getattr(request.app.state, "cloud_provider", None)
    request.app.state.cloud_provider = None
    if old_provider is not None and hasattr(old_provider, "close"):
        try:
            await old_provider.close()
        except Exception:
            pass

    return {
        "connected": True,
        "config": drive_catalog.mask_drive_config(updated),
    }


@router.post("/rclone/cancel")
async def cancel_rclone_google_auth(request: Request) -> Dict[str, Any]:
    """Cancel any pending in-UI rclone Google Sign-In session."""
    mgr = _get_rclone_auth_manager(request)
    await mgr.cancel_auth()
    return {"cancelled": True}
