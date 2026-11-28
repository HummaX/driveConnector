"""Google Drive synchronization and cloud configuration routes."""

from typing import Any, Dict, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from googleapiclient.errors import HttpError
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


async def _reset_user_cloud_provider(request: Request, username: str) -> None:
    by_user = getattr(request.app.state, "cloud_providers_by_user", None)
    if isinstance(by_user, dict):
        old_user_prov = by_user.pop(username, None)
        if old_user_prov is not None and hasattr(old_user_prov, "close"):
            try:
                await old_user_prov.close()
            except Exception:
                pass
    old_provider = getattr(request.app.state, "cloud_provider", None)
    request.app.state.cloud_provider = None
    if old_provider is not None and hasattr(old_provider, "close"):
        try:
            await old_provider.close()
        except Exception:
            pass


@router.get("/config")
async def get_sync_configuration(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Retrieve masked cloud drive configuration for the current user."""
    username = current_user["username"]
    cfg = await drive_catalog.get_drive_config(username=username)
    masked = drive_catalog.mask_drive_config(cfg)
    if masked.get("configured") and not masked.get("drive_account"):
        drive_client = getattr(request.app.state, "drive_client", None)
        acct = await drive_catalog.fetch_drive_account_details(
            cfg, username=username, drive_service=drive_client
        )
        if acct:
            updated = await drive_catalog.save_drive_config({"drive_account": acct}, username=username)
            masked = drive_catalog.mask_drive_config(updated)
    return masked


@router.get("/drive-info")
async def get_attached_drive_info(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Refresh and return the attached Google Drive account profile, email, and storage quota."""
    username = current_user["username"]
    cfg = await drive_catalog.get_drive_config(username=username)
    masked = drive_catalog.mask_drive_config(cfg)
    if not masked.get("configured"):
        return {"connected": False, "drive_account": None, "config": masked}

    drive_client = getattr(request.app.state, "drive_client", None)
    acct = await drive_catalog.fetch_drive_account_details(
        cfg, username=username, drive_service=drive_client
    )
    if acct:
        updated = await drive_catalog.save_drive_config({"drive_account": acct}, username=username)
        masked = drive_catalog.mask_drive_config(updated)
    return {
        "connected": True,
        "drive_account": masked.get("drive_account"),
        "config": masked,
    }


@router.post("/config")
async def update_sync_configuration(
    payload: SyncConfigRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Update cloud storage credentials safely for the current user."""
    username = current_user["username"]
    data = payload.model_dump(exclude_unset=True)
    try:
        updated = await drive_catalog.save_drive_config(data, username=username)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    await _reset_user_cloud_provider(request, username)

    masked = drive_catalog.mask_drive_config(updated)
    if "folder_id" in data and masked.get("configured") and not data.get("clear_credentials"):
        drive_client = getattr(request.app.state, "drive_client", None)
        acct = await drive_catalog.fetch_drive_account_details(
            updated, username=username, drive_service=drive_client
        )
        if acct:
            updated = await drive_catalog.save_drive_config({"drive_account": acct}, username=username)
            masked = drive_catalog.mask_drive_config(updated)

    return masked


@router.post("/test")
async def test_sync_connection(
    payload: Optional[SyncConfigRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Test Google Drive connectivity with optional provisional credentials."""
    data = payload.model_dump(exclude_unset=True) if payload else None
    return await drive_catalog.test_drive_connection(test_params=data, username=current_user["username"])


@router.post("/trigger")
async def trigger_drive_sync(
    request: Request,
    payload: Optional[SyncTriggerRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Initiate Google Drive catalog synchronization for the current user."""
    username = current_user["username"]
    folder_id = payload.folder_id if payload else None

    # Retrieve or initialize DriveCatalogService from app state
    drive_service = getattr(request.app.state, "drive_client", None)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    sync_service = getattr(request.app.state, "drive_sync_service", None)
    if sync_service is None:
        sync_service = drive_catalog.DriveCatalogService(
            drive_service=drive_service, repository=repo
        )
        request.app.state.drive_sync_service = sync_service
    else:
        sync_service.drive_service = drive_service
        sync_service.repository = repo

    if sync_service.is_syncing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A synchronization process is already running. Please wait for completion.",
        )

    try:
        drive_client = getattr(request.app.state, "drive_client", None)
        cfg = await drive_catalog.get_drive_config(username=username)
        folders = cfg.get("drive_folders") or []
        if not folder_id and folders and drive_client is None:
            total_cataloged = 0
            all_items = []
            for entry in folders:
                res = await drive_catalog.sync_drive_catalog(
                    folder_id=entry.get("folder_id"),
                    repo_override=getattr(request.app.state, "repository", None) or get_repository(),
                    root_label=entry.get("name", ""),
                    username=username,
                )
                total_cataloged += res.get("total_cataloged", 0)
                all_items.extend(res.get("items", []))
            return {"status": "success", "total_cataloged": total_cataloged, "items": all_items}

        result = await sync_service.trigger_sync(folder_id=folder_id, username=username)
        return result
    except drive_catalog.DriveSyncRateLimitError as e:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(e),
        ) from e
    except HttpError as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=drive_catalog._format_drive_http_error(e),
        ) from e
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        ) from e
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(e),
        ) from e


@router.get("/folders")
async def list_sync_folders(
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """List configured Drive sync folders and auto-sync interval for current user."""
    cfg = await drive_catalog.get_drive_config(username=current_user["username"])
    return {
        "folders": cfg.get("drive_folders") or [],
        "auto_sync_interval_minutes": int(cfg.get("auto_sync_interval_minutes") or 0),
    }


@router.post("/folders")
async def add_sync_folder(
    payload: AddFolderRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Register an additional Google Drive folder source."""
    username = current_user["username"]
    clean_id = drive_catalog.extract_drive_id(payload.folder_id)
    if not clean_id:
        raise HTTPException(status_code=400, detail="Invalid Google Drive folder link or ID.")
    name = payload.name.strip() or clean_id
    cfg = await drive_catalog.get_drive_config(username=username)
    folders = list(cfg.get("drive_folders") or [])
    entry = {
        "id": str(uuid.uuid4()),
        "name": name,
        "folder_id": clean_id,
    }
    folders.append(entry)
    updated = await drive_catalog.save_drive_config({"drive_folders": folders}, username=username)
    return {"folders": updated.get("drive_folders") or [], "added": entry}


@router.delete("/folders/{entry_id}")
async def remove_sync_folder(
    entry_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove a configured Google Drive folder source."""
    username = current_user["username"]
    cfg = await drive_catalog.get_drive_config(username=username)
    folders = list(cfg.get("drive_folders") or [])
    filtered = [f for f in folders if f.get("id") != entry_id]
    if len(filtered) == len(folders):
        raise HTTPException(status_code=404, detail="Drive folder entry not found.")
    updated = await drive_catalog.save_drive_config({"drive_folders": filtered}, username=username)
    return {"folders": updated.get("drive_folders") or [], "deleted": True}


@router.post("/schedule")
async def update_sync_schedule(
    payload: SyncScheduleRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Set periodic automatic Drive catalog sync interval in minutes (0 disables)."""
    if payload.interval_minutes < 0 or payload.interval_minutes > 1440:
        raise HTTPException(status_code=400, detail="interval_minutes must be between 0 and 1440.")
    updated = await drive_catalog.save_drive_config(
        {"auto_sync_interval_minutes": payload.interval_minutes},
        username=current_user["username"],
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
async def get_rclone_google_auth_status(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return whether an in-UI rclone Google Sign-In session is currently active."""
    mgr = _get_rclone_auth_manager(request)
    return await mgr.get_status(username=current_user["username"])


@router.post("/rclone/start")
async def start_rclone_google_auth(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Start an interactive rclone Google Drive sign-in session from the server UI."""
    mgr = _get_rclone_auth_manager(request)
    try:
        return await mgr.start_auth(username=current_user["username"])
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
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Complete the rclone Google Sign-In flow with the pasted localhost callback URL and save credentials."""
    username = current_user["username"]
    mgr = _get_rclone_auth_manager(request)
    try:
        res = await mgr.finish_auth(payload.callback_url, session_id=payload.session_id, username=username)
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

    updated = await drive_catalog.save_drive_config(save_payload, username=username)
    await _reset_user_cloud_provider(request, username)

    drive_client = getattr(request.app.state, "drive_client", None)
    acct = await drive_catalog.fetch_drive_account_details(
        updated, username=username, drive_service=drive_client
    )
    if acct:
        updated = await drive_catalog.save_drive_config({"drive_account": acct}, username=username)

    return {
        "connected": True,
        "config": drive_catalog.mask_drive_config(updated),
    }


@router.post("/rclone/cancel")
async def cancel_rclone_google_auth(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Cancel any pending in-UI rclone Google Sign-In session."""
    mgr = _get_rclone_auth_manager(request)
    await mgr.cancel_auth(username=current_user["username"])
    return {"cancelled": True}
