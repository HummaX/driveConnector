"""Multi-account Drive management, unified browse, quotas, storage insights, and Drive-to-Drive transfers."""

import asyncio
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel

try:
    from backend.auth import create_signed_media_params, get_current_user
    from backend.database import get_repository
    import backend.drive_accounts as drive_accounts
    from backend.drive_manager import (
        browse_drive_items,
        compute_storage_insights,
        get_account_storage_quota,
    )
    from backend.drive_transfer import DriveTransferManager, create_drive_folder
    from backend.permissions import user_has_permission
except ImportError:
    from auth import create_signed_media_params, get_current_user
    from database import get_repository
    import drive_accounts  # type: ignore
    from drive_manager import (  # type: ignore
        browse_drive_items,
        compute_storage_insights,
        get_account_storage_quota,
    )
    from drive_transfer import DriveTransferManager, create_drive_folder  # type: ignore
    from permissions import user_has_permission  # type: ignore

from .helpers import (
    _dep,
    _get_settings,
    _is_admin_user,
    _purge_disconnected_drive_videos,
    _reset_user_cloud_provider,
)

router = APIRouter()


def _assert_drive_perm(user: Dict[str, Any]) -> None:
    if not user_has_permission(user, "drive"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Google Drive access required.")


def _get_drive_transfer_manager(request: Request) -> DriveTransferManager:
    mgr = getattr(request.app.state, "drive_transfer_manager", None)
    if mgr is None:
        mgr = DriveTransferManager()
        request.app.state.drive_transfer_manager = mgr
    return mgr


def _inject_signed_thumbnails(items: List[Dict[str, Any]], username: str, fallback_account_id: str) -> None:
    for it in items:
        fid = it.get("id")
        if fid and it.get("has_thumbnail"):
            acct = str(it.get("account_id") or fallback_account_id)
            aid = quote(acct, safe="")
            sig = create_signed_media_params(str(fid), username, scope="media", ttl_seconds=3600)
            qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
            it["thumbnail_url"] = f"/api/sync/accounts/{aid}/files/{quote(str(fid), safe='')}/thumbnail?{qs}"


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
    """List all Google Drive accounts linked by the current user."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    accounts = await da_mod.list_drive_accounts(repo, current_user["username"], include_secrets=False)
    return {"accounts": accounts}


@router.get("/accounts/quotas")
async def get_all_drive_account_quotas(
    request: Request,
    force: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return live per-account and combined storage quotas across every connected Google account."""
    _assert_drive_perm(current_user)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    raw_accounts = await da_mod.list_drive_accounts(repo, current_user["username"], include_secrets=True)

    async def _fetch_one(raw_acct: Dict[str, Any]) -> Dict[str, Any]:
        masked = da_mod.mask_drive_account(raw_acct)
        provider = None
        try:
            provider = da_mod.build_provider_for_account(raw_acct)
            key = f"{current_user['username']}:{masked['account_id']}"
            quota = await get_account_storage_quota(provider, key, force_refresh=force)
        except Exception:
            quota = {
                "limit_bytes": 0,
                "usage_bytes": 0,
                "usage_in_drive_bytes": 0,
                "usage_in_trash_bytes": 0,
                "free_bytes": 0,
                "percent_used": 0.0,
            }
        finally:
            if provider is not None:
                try:
                    await provider.close()
                except Exception:
                    pass
        return {**masked, "quota": quota}

    enriched = await asyncio.gather(*(_fetch_one(a) for a in raw_accounts)) if raw_accounts else []
    total_limit = sum(int((a.get("quota") or {}).get("limit_bytes") or 0) for a in enriched)
    total_used = sum(int((a.get("quota") or {}).get("usage_bytes") or 0) for a in enriched)
    total_trash = sum(int((a.get("quota") or {}).get("usage_in_trash_bytes") or 0) for a in enriched)
    return {
        "accounts": enriched,
        "combined_quota": {
            "limit_bytes": total_limit,
            "usage_bytes": total_used,
            "usage_in_trash_bytes": total_trash,
            "free_bytes": max(0, total_limit - total_used) if total_limit > 0 else 0,
            "percent_used": round((total_used / total_limit) * 100.0, 1) if total_limit > 0 else 0.0,
        },
    }


@router.get("/storage/insights")
async def get_drive_storage_insights(
    request: Request,
    account_id: str = Query("all"),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Scan connected Google Drive accounts for storage breakdown, largest files, and duplicate groups."""
    _assert_drive_perm(current_user)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    username = current_user["username"]
    raw_accounts = await da_mod.list_drive_accounts(repo, username, include_secrets=True)
    if account_id and account_id.strip().lower() != "all":
        raw_accounts = [a for a in raw_accounts if str(a.get("account_id") or "") == account_id.strip()]
        if not raw_accounts:
            raise HTTPException(status_code=404, detail="Selected Google Drive account was not found.")

    pairs: List[Tuple[Dict[str, Any], Any]] = []
    try:
        for raw_acct in raw_accounts:
            try:
                prov = da_mod.build_provider_for_account(raw_acct)
                pairs.append((da_mod.mask_drive_account(raw_acct), prov))
            except Exception:
                continue

        if not pairs:
            return {
                "combined_quota": {"limit_bytes": 0, "usage_bytes": 0, "usage_in_trash_bytes": 0, "free_bytes": 0, "percent_used": 0.0},
                "accounts": [],
                "scanned_files_total": 0,
                "categories": [],
                "largest_files": [],
                "duplicate_groups": [],
                "duplicate_reclaimable_bytes": 0,
            }

        insights = await compute_storage_insights(pairs)
        _inject_signed_thumbnails(insights.get("largest_files") or [], username, "primary")
        for grp in insights.get("duplicate_groups") or []:
            _inject_signed_thumbnails(grp.get("items") or [], username, "primary")
        return insights
    finally:
        for _, prov in pairs:
            try:
                await prov.close()
            except Exception:
                pass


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
    view: str = Query("my_drive"),
    folder_id: str = Query("root"),
    search: str = Query(""),
    file_type: str = Query("all"),
    min_size: int = Query(0, ge=0),
    modified_days: int = Query(0, ge=0),
    owner: str = Query("all"),
    starred_only: bool = Query(False),
    page_token: str = Query(""),
    page_size: int = Query(100, ge=1, le=500),
    fetch_all: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Browse folders, Drive views (my_drive, recent, starred, shared_with_me, shared_drives, trash), or 'all' accounts."""
    _assert_drive_perm(current_user)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    da_mod = _dep("drive_accounts", drive_accounts)
    username = current_user["username"]

    # Unified Multi-Account View & Search (account_id == "all")
    if account_id.strip().lower() == "all":
        raw_accounts = await da_mod.list_drive_accounts(repo, username, include_secrets=True)

        async def _browse_one(raw_acct: Dict[str, Any]) -> List[Dict[str, Any]]:
            masked = da_mod.mask_drive_account(raw_acct)
            provider = None
            try:
                provider = da_mod.build_provider_for_account(raw_acct)
                res = await browse_drive_items(
                    provider,
                    view=view,
                    folder_id=folder_id,
                    search=search,
                    file_type=file_type,
                    min_size=min_size,
                    modified_days=modified_days,
                    owner=owner,
                    starred_only=starred_only,
                    page_size=min(page_size, 100),
                    fetch_all=False,
                    account_id=masked["account_id"],
                    account_email=masked["email"],
                    account_label=masked["display_name"] or masked["email"],
                )
                return list(res.get("items") or [])
            except Exception:
                return []
            finally:
                if provider is not None:
                    try:
                        await provider.close()
                    except Exception:
                        pass

        per_account_lists = await asyncio.gather(*(_browse_one(a) for a in raw_accounts)) if raw_accounts else []
        merged: List[Dict[str, Any]] = []
        for lst in per_account_lists:
            merged.extend(lst)
        merged.sort(key=lambda it: (0 if it.get("is_folder") else 1, str(it.get("modified_time") or "")), reverse=False)
        # Keep folders first, then newest modified first across accounts
        folders_only = [it for it in merged if it.get("is_folder")]
        files_only = [it for it in merged if not it.get("is_folder")]
        folders_only.sort(key=lambda it: str(it.get("name") or "").lower())
        files_only.sort(key=lambda it: str(it.get("modified_time") or ""), reverse=True)
        combined_items = folders_only + files_only
        _inject_signed_thumbnails(combined_items, username, "primary")
        return {
            "account_id": "all",
            "view": view,
            "folder_id": folder_id,
            "search": search,
            "next_page_token": None,
            "items": combined_items,
            "total_count": len(combined_items),
        }

    try:
        acct = await da_mod.get_drive_account(repo, username, account_id)
        masked = da_mod.mask_drive_account(acct)
        provider = da_mod.build_provider_for_account(acct)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    try:
        result = await browse_drive_items(
            provider,
            view=view,
            folder_id=folder_id,
            search=search,
            file_type=file_type,
            min_size=min_size,
            modified_days=modified_days,
            owner=owner,
            starred_only=starred_only,
            page_token=page_token,
            page_size=page_size,
            fetch_all=fetch_all and not bool(page_token),
            account_id=masked["account_id"],
            account_email=masked["email"],
            account_label=masked["display_name"] or masked["email"],
        )
        _inject_signed_thumbnails(result.get("items") or [], username, account_id)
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
    _assert_drive_perm(current_user)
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
    _assert_drive_perm(current_user)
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
            source_account_id=payload.source_account_id,
            dest_account_id=payload.dest_account_id,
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


@router.post("/transfer/{transfer_id}/pause")
async def pause_drive_to_drive_transfer(
    transfer_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Pause an active Drive-to-Drive transfer job."""
    mgr = _get_drive_transfer_manager(request)
    try:
        job = mgr.pause_job(transfer_id, current_user["username"], app=request.app)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"paused": True, "transfer": job}


@router.post("/transfer/{transfer_id}/resume")
async def resume_drive_to_drive_transfer(
    transfer_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Resume a paused Drive-to-Drive transfer job."""
    mgr = _get_drive_transfer_manager(request)
    try:
        job = mgr.resume_job(transfer_id, current_user["username"], app=request.app)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"resumed": True, "transfer": job}


@router.post("/transfer/{transfer_id}/retry")
async def retry_drive_to_drive_transfer(
    transfer_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Retry a failed or cancelled Drive-to-Drive transfer job."""
    _assert_drive_perm(current_user)
    mgr = _get_drive_transfer_manager(request)
    try:
        spec = mgr.get_retry_spec(transfer_id, current_user["username"])
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    retry_payload = DriveTransferStartRequest(
        source_account_id=spec["source_account_id"],
        dest_account_id=spec["dest_account_id"],
        items=[DriveTransferItemInput(**it) for it in spec["items"]],
        dest_folder_id=spec.get("dest_folder_id") or "root",
        mode=spec.get("mode") or "copy",
    )
    return await start_drive_to_drive_transfer(retry_payload, request, current_user)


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
