"""Drive catalog sync trigger, multi-folder management, and sync schedule endpoints."""

import logging
from typing import Any, Dict, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from googleapiclient.errors import HttpError

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
    import backend.drive_accounts as drive_accounts
    import backend.drive_catalog as drive_catalog
except ImportError:
    from auth import get_current_user
    from database import get_repository
    import drive_accounts  # type: ignore
    import drive_catalog

from .helpers import AddFolderRequest, SyncScheduleRequest, SyncTriggerRequest, _dep

logger = logging.getLogger("driveconnector.sync")
router = APIRouter()


@router.post("/trigger")
async def trigger_drive_sync(
    request: Request,
    payload: Optional[SyncTriggerRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Initiate Google Drive catalog synchronization for the current user."""
    username = current_user["username"]
    folder_id = payload.folder_id if payload else None

    dc_mod = _dep("drive_catalog", drive_catalog)
    da_mod = _dep("drive_accounts", drive_accounts)

    drive_service = getattr(request.app.state, "drive_client", None)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    services_by_user = getattr(request.app.state, "drive_sync_services_by_user", None)
    if not isinstance(services_by_user, dict):
        services_by_user = {}
        request.app.state.drive_sync_services_by_user = services_by_user
    sync_service = services_by_user.get(username)
    if sync_service is None:
        sync_service = dc_mod.DriveCatalogService(drive_service=drive_service, repository=repo)
        services_by_user[username] = sync_service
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
        requested_account_id = (payload.account_id or "").strip() if payload else ""
        if requested_account_id and requested_account_id != "primary":
            try:
                sec_acct = await da_mod.get_drive_account(repo, username, requested_account_id)
            except KeyError as exc:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
            sec_cfg = {
                "auth_type": sec_acct.get("auth_type") or "oauth",
                "oauth_token": sec_acct.get("oauth_token") or "",
                "drive_account": sec_acct.get("drive_account"),
            }
            return await dc_mod.sync_drive_catalog(
                folder_id=folder_id,
                repo_override=repo,
                username=username,
                custom_config=sec_cfg,
                drive_account_email=sec_acct.get("email"),
                drive_account_id=sec_acct["account_id"],
            )

        cfg = await dc_mod.get_drive_config(username=username)
        folders = cfg.get("drive_folders") or []
        if not folder_id and folders and drive_client is None:
            total_cataloged = 0
            all_items = []
            for entry in folders:
                res = await dc_mod.sync_drive_catalog(
                    folder_id=entry.get("folder_id"),
                    repo_override=repo,
                    root_label=entry.get("name", ""),
                    username=username,
                )
                total_cataloged += res.get("total_cataloged", 0)
                all_items.extend(res.get("items", []))
            result: Dict[str, Any] = {"status": "success", "total_cataloged": total_cataloged, "items": all_items}
        else:
            result = await sync_service.trigger_sync(folder_id=folder_id, username=username)

        if not folder_id and drive_client is None and requested_account_id != "primary":
            all_accts = await da_mod.list_drive_accounts(repo, username, include_secrets=True)
            for sec in all_accts:
                if sec.get("is_primary"):
                    continue
                try:
                    sec_cfg = {
                        "auth_type": sec.get("auth_type") or "oauth",
                        "oauth_token": sec.get("oauth_token") or "",
                        "drive_account": sec.get("drive_account"),
                    }
                    sec_res = await dc_mod.sync_drive_catalog(
                        folder_id=None,
                        repo_override=repo,
                        username=username,
                        custom_config=sec_cfg,
                        drive_account_email=sec.get("email"),
                        drive_account_id=sec["account_id"],
                    )
                    result["total_cataloged"] = int(result.get("total_cataloged") or 0) + int(
                        sec_res.get("total_cataloged") or 0
                    )
                    if isinstance(result.get("items"), list) and isinstance(sec_res.get("items"), list):
                        result["items"].extend(sec_res["items"])
                except Exception as sec_exc:
                    logger.warning(
                        "Secondary Google Drive sync skipped for %s (%s): %s",
                        sec.get("email") or sec.get("account_id"),
                        username,
                        sec_exc,
                    )
        return result
    except dc_mod.DriveSyncRateLimitError as e:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(e)) from e
    except HttpError as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=dc_mod._format_drive_http_error(e),
        ) from e
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e)) from e
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e)) from e


@router.get("/folders")
async def list_sync_folders(current_user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
    """List configured Drive sync folders and auto-sync interval for current user."""
    dc_mod = _dep("drive_catalog", drive_catalog)
    cfg = await dc_mod.get_drive_config(username=current_user["username"])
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
    dc_mod = _dep("drive_catalog", drive_catalog)
    clean_id = dc_mod.extract_drive_id(payload.folder_id)
    if not clean_id:
        raise HTTPException(status_code=400, detail="Invalid Google Drive folder link or ID.")
    name = payload.name.strip() or clean_id
    cfg = await dc_mod.get_drive_config(username=username)
    folders = list(cfg.get("drive_folders") or [])
    entry = {"id": str(uuid.uuid4()), "name": name, "folder_id": clean_id}
    folders.append(entry)
    updated = await dc_mod.save_drive_config({"drive_folders": folders}, username=username)
    return {"folders": updated.get("drive_folders") or [], "added": entry}


@router.delete("/folders/{entry_id}")
async def remove_sync_folder(
    entry_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove a configured Google Drive folder source."""
    username = current_user["username"]
    dc_mod = _dep("drive_catalog", drive_catalog)
    cfg = await dc_mod.get_drive_config(username=username)
    folders = list(cfg.get("drive_folders") or [])
    filtered = [f for f in folders if f.get("id") != entry_id]
    if len(filtered) == len(folders):
        raise HTTPException(status_code=404, detail="Drive folder entry not found.")
    updated = await dc_mod.save_drive_config({"drive_folders": filtered}, username=username)
    return {"folders": updated.get("drive_folders") or [], "deleted": True}


@router.post("/schedule")
async def update_sync_schedule(
    payload: SyncScheduleRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Set periodic automatic Drive catalog sync interval in minutes (0 disables)."""
    if payload.interval_minutes < 0 or payload.interval_minutes > 1440:
        raise HTTPException(status_code=400, detail="interval_minutes must be between 0 and 1440.")
    dc_mod = _dep("drive_catalog", drive_catalog)
    updated = await dc_mod.save_drive_config(
        {"auto_sync_interval_minutes": payload.interval_minutes},
        username=current_user["username"],
    )
    return {"auto_sync_interval_minutes": int(updated.get("auto_sync_interval_minutes") or 0)}


@router.get("/status")
async def get_sync_status(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Check whether a catalog sync is currently active for the current user."""
    username = current_user["username"]
    services_by_user = getattr(request.app.state, "drive_sync_services_by_user", None)
    sync_service = services_by_user.get(username) if isinstance(services_by_user, dict) else None
    raw_last = sync_service.last_result if sync_service else None
    summary_last = None
    if isinstance(raw_last, dict):
        summary_last = {
            "status": raw_last.get("status"),
            "total_cataloged": int(raw_last.get("total_cataloged") or 0),
        }
    return {
        "is_syncing": bool(sync_service.is_syncing) if sync_service else False,
        "last_result": summary_last,
    }
