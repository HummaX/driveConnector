"""Multi-account Drive management, browsing, folder creation, and Drive-to-Drive transfer routes."""

from typing import Any, Dict, List, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel

try:
    from backend.auth import create_signed_media_params, get_current_user
    from backend.database import get_repository
    import backend.drive_accounts as drive_accounts
    from backend.drive_transfer import DriveTransferManager, browse_drive_folder, create_drive_folder
except ImportError:
    from auth import create_signed_media_params, get_current_user
    from database import get_repository
    import drive_accounts  # type: ignore
    from drive_transfer import DriveTransferManager, browse_drive_folder, create_drive_folder  # type: ignore

from .helpers import (
    _dep,
    _get_settings,
    _is_admin_user,
    _purge_disconnected_drive_videos,
    _reset_user_cloud_provider,
)

router = APIRouter()


def _get_drive_transfer_manager(request: Request) -> DriveTransferManager:
    mgr = getattr(request.app.state, "drive_transfer_manager", None)
    if mgr is None:
        mgr = DriveTransferManager()
        request.app.state.drive_transfer_manager = mgr
    return mgr


class CreateAccountFolderRequest(BaseModel):
    name: str
    parent_id: str = "root"


class DriveTransferItemInput(BaseModel):
    id: str
    name: str
    mime_type: Optional[str] = None
    size: int = 0
    is_folder: bool = False


class DriveTransferStartRequest(BaseModel):
    source_account_id: str
    dest_account_id: str
    items: List[DriveTransferItemInput]
    dest_folder_id: str = "root"
    mode: str = "copy"


class PurgeDisconnectedRequest(BaseModel):
    include_all_cloud: bool = False


@router.post("/purge-disconnected")
async def purge_disconnected_drive_videos(
    request: Request,
    payload: Optional[PurgeDisconnectedRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove disconnected/orphaned REMOTE_ONLY Drive catalog entries while preserving local files."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = _is_admin_user(current_user, _get_settings(request))
    force_all = bool(payload.include_all_cloud) if (payload and is_admin) else False
    removed_count, remaining_cloud_count = await _purge_disconnected_drive_videos(
        repo,
        current_user["username"],
        is_admin=is_admin,
        include_all_cloud=force_all,
    )
    return {"removed_count": removed_count, "remaining_cloud_count": remaining_cloud_count}


@router.get("/accounts")
async def list_connected_drive_accounts(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """List all Google Drive accounts linked by the current user for Drive-to-Drive transfers."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    accounts = await da_mod.list_drive_accounts(repo, current_user["username"], include_secrets=False)
    return {"accounts": accounts}


@router.delete("/accounts/{account_id}")
async def delete_connected_drive_account(
    account_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove a secondary Google Drive account for the current user."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    username = current_user["username"]
    removed_email: Optional[str] = None
    if account_id.strip() != "primary":
        try:
            acct = await da_mod.get_drive_account(repo, username, account_id)
            da = acct.get("drive_account") if isinstance(acct.get("drive_account"), dict) else {}
            removed_email = str(acct.get("email") or da.get("email") or "").strip().lower() or None
        except KeyError:
            removed_email = None

    try:
        await da_mod.remove_drive_account(repo, username, account_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    await _reset_user_cloud_provider(request, username)
    removed_count, _ = await _purge_disconnected_drive_videos(
        repo,
        username,
        is_admin=_is_admin_user(current_user, _get_settings(request)),
        target_account_id=account_id,
        target_email=removed_email,
    )
    return {"deleted": True, "account_id": account_id, "removed_cloud_videos": removed_count}


@router.get("/accounts/{account_id}/browse")
async def browse_connected_drive_account(
    account_id: str,
    request: Request,
    folder_id: str = Query("root"),
    search: str = Query(""),
    page_token: str = Query(""),
    fetch_all: bool = Query(True),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Browse folders and files on any connected Google Drive account."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    try:
        acct = await da_mod.get_drive_account(repo, current_user["username"], account_id)
        provider = da_mod.build_provider_for_account(acct)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    try:
        result = await browse_drive_folder(
            provider,
            folder_id=folder_id,
            search=search,
            page_token=page_token,
            fetch_all=fetch_all and not bool(page_token),
        )
        aid = quote(account_id, safe="")
        uname = current_user["username"]
        for it in result.get("items") or []:
            fid = it.get("id")
            if fid and it.get("has_thumbnail"):
                sig = create_signed_media_params(str(fid), uname, scope="media", ttl_seconds=3600)
                qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
                it["thumbnail_url"] = f"/api/sync/accounts/{aid}/files/{quote(str(fid), safe='')}/thumbnail?{qs}"
        return result
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    finally:
        await provider.close()


@router.post("/accounts/{account_id}/folders")
async def create_connected_drive_folder(
    account_id: str,
    payload: CreateAccountFolderRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Create a folder inside a connected Google Drive account."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    try:
        acct = await da_mod.get_drive_account(repo, current_user["username"], account_id)
        provider = da_mod.build_provider_for_account(acct)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    try:
        return await create_drive_folder(provider, payload.name, parent_id=payload.parent_id or "root")
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    finally:
        await provider.close()


@router.post("/transfer/start")
async def start_drive_to_drive_transfer(
    payload: DriveTransferStartRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Start a zero-disk streaming transfer between two connected Google Drive accounts."""
    if not payload.items:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Select at least one file or folder.")
    if payload.source_account_id == payload.dest_account_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Choose two different Google Drive accounts for source and destination.",
        )

    username = current_user["username"]
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    src_provider = None
    dst_provider = None
    try:
        src_acct = await da_mod.get_drive_account(repo, username, payload.source_account_id)
        dst_acct = await da_mod.get_drive_account(repo, username, payload.dest_account_id)
        src_provider = da_mod.build_provider_for_account(src_acct)
        dst_provider = da_mod.build_provider_for_account(dst_acct)
    except KeyError as exc:
        if src_provider is not None:
            await src_provider.close()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        if src_provider is not None:
            await src_provider.close()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception:
        if src_provider is not None:
            await src_provider.close()
        raise

    src_mask = da_mod.mask_drive_account(src_acct)
    dst_mask = da_mod.mask_drive_account(dst_acct)
    mgr = _get_drive_transfer_manager(request)
    try:
        job = await mgr.start_transfer(
            app=request.app,
            username=username,
            src_provider=src_provider,
            dst_provider=dst_provider,
            src_label=src_mask.get("email") or src_mask.get("label") or "Source Drive",
            dst_label=dst_mask.get("email") or dst_mask.get("label") or "Dest Drive",
            items=[it.model_dump() for it in payload.items],
            dest_folder_id=payload.dest_folder_id or "root",
            mode=payload.mode,
        )
    except Exception:
        for p in (src_provider, dst_provider):
            if p is not None:
                try:
                    await p.close()
                except Exception:
                    pass
        raise
    return {"transfer": job}


@router.get("/transfer/jobs")
async def list_drive_to_drive_transfers(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return active and recent Drive-to-Drive transfer jobs for the current user."""
    mgr = _get_drive_transfer_manager(request)
    return {"jobs": mgr.list_jobs(current_user["username"])}


@router.post("/transfer/{transfer_id}/cancel")
async def cancel_drive_to_drive_transfer(
    transfer_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Cancel an active Drive-to-Drive transfer job."""
    mgr = _get_drive_transfer_manager(request)
    try:
        job = mgr.cancel_job(transfer_id, current_user["username"])
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"cancelled": True, "transfer": job}
