"""Shared state, permission, Drive state inspection, and stale-catalog purge helpers."""

import logging
import os
import sys
from typing import Any, Dict, Optional, Set, Tuple

from fastapi import Request
from pydantic import BaseModel

try:
    from backend.config import settings
    import backend.drive_accounts as drive_accounts
    import backend.drive_catalog as drive_catalog
except ImportError:
    from config import settings
    import drive_accounts  # type: ignore
    import drive_catalog

logger = logging.getLogger("driveconnector.sync")


class SyncConfigRequest(BaseModel):
    auth_type: Optional[str] = None
    api_key: Optional[str] = None
    service_account_json: Optional[str] = None
    oauth_token: Optional[str] = None
    folder_id: Optional[str] = None
    clear_credentials: Optional[bool] = False


class SyncTriggerRequest(BaseModel):
    folder_id: Optional[str] = None
    root_label: Optional[str] = None
    account_id: Optional[str] = None


class AddFolderRequest(BaseModel):
    name: str
    folder_id: str


class SyncScheduleRequest(BaseModel):
    interval_minutes: int


def _facade() -> Any:
    """Return the façade `sync` module so `unittest.mock.patch('backend.routes.sync.*')` works."""
    return sys.modules.get("backend.routes.sync") or sys.modules.get("routes.sync")


def _dep(name: str, default: Any) -> Any:
    mod = _facade()
    return getattr(mod, name, default) if mod is not None else default


async def _reset_user_cloud_provider(request: Request, username: str) -> None:
    for attr in ("cloud_providers_by_user", "drive_file_providers"):
        cache = getattr(request.app.state, attr, None)
        if isinstance(cache, dict):
            stale_keys = [k for k in list(cache.keys()) if k == username or k.startswith(f"{username}:")]
            for k in stale_keys:
                old_user_prov = cache.pop(k, None)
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


def _get_settings(request: Request):
    return getattr(request.app.state, "settings", None) or settings


def _is_admin_user(current_user: Dict[str, Any], app_settings: Any = None) -> bool:
    cfg = app_settings or settings
    return bool(
        current_user.get("role") == "admin"
        or current_user.get("username") == getattr(cfg, "ADMIN_USERNAME", "admin")
    )


def _has_existing_local_file(item: Dict[str, Any]) -> bool:
    local_path = item.get("local_path")
    return bool(isinstance(local_path, str) and local_path.strip() and os.path.isfile(local_path))


async def _get_connected_drive_state(repo: Any, owner: str) -> Tuple[Set[str], Set[str]]:
    """Return currently connected (account_ids, emails) for an owner."""
    effective_owner = (owner or "").strip() or settings.ADMIN_USERNAME
    connected_ids: Set[str] = set()
    connected_emails: Set[str] = set()

    dc_mod = _dep("drive_catalog", drive_catalog)
    da_mod = _dep("drive_accounts", drive_accounts)

    primary_cfg = await dc_mod.get_drive_config(username=effective_owner)
    has_primary = bool(
        (primary_cfg.get("oauth_token") or "").strip()
        or (primary_cfg.get("service_account_json") or "").strip()
        or (primary_cfg.get("api_key") or "").strip()
    )
    if has_primary:
        connected_ids.add("primary")
        primary_da = primary_cfg.get("drive_account")
        if isinstance(primary_da, dict):
            primary_email = str(primary_da.get("email") or "").strip().lower()
            if primary_email:
                connected_emails.add(primary_email)

    accounts = await da_mod.list_drive_accounts(repo, effective_owner, include_secrets=False)
    for acct in accounts:
        aid = str(acct.get("account_id") or "").strip()
        if aid:
            connected_ids.add(aid)
        email = str(acct.get("email") or "").strip().lower()
        if email:
            connected_emails.add(email)

    return connected_ids, connected_emails


async def _purge_disconnected_drive_videos(
    repo: Any,
    username: str,
    is_admin: bool = False,
    include_all_cloud: bool = False,
    target_account_id: Optional[str] = None,
    target_email: Optional[str] = None,
) -> Tuple[int, int]:
    """Remove stale disconnected Drive catalog records while preserving local files."""
    try:
        items, _ = await repo.list_videos(
            skip=0,
            limit=50000,
            status=None,
            owner_username=None if is_admin else username,
            include_unowned=is_admin,
            include_hidden=True,
        )
    except TypeError:
        items, _ = await repo.list_videos(
            skip=0,
            limit=50000,
            status=None,
            owner_username=None if is_admin else username,
            include_unowned=is_admin,
        )

    owner_states: Dict[str, Tuple[Set[str], Set[str]]] = {}
    clean_target_aid = (target_account_id or "").strip()
    clean_target_email = (target_email or "").strip().lower()
    removed_count = 0
    remaining_cloud_count = 0
    removed_ids: Set[str] = set()

    for item in items:
        is_drive_item = bool(item.get("drive_file_id")) or str(item.get("source") or "").upper() == "GDRIVE"
        if not is_drive_item:
            continue
        if _has_existing_local_file(item):
            continue

        raw_owner = (item.get("owner_username") or "").strip()
        effective_owner = raw_owner or settings.ADMIN_USERNAME

        if include_all_cloud and is_admin:
            should_delete = True
        else:
            matches_target_owner = (
                raw_owner == username
                or (not raw_owner and username == settings.ADMIN_USERNAME)
            )
            item_aid = (item.get("drive_account_id") or "primary").strip() or "primary"
            item_email = (item.get("drive_account_email") or "").strip().lower()

            matches_explicit_target = False
            if matches_target_owner and (clean_target_aid or clean_target_email):
                if clean_target_email and item_email:
                    matches_explicit_target = item_email == clean_target_email
                elif clean_target_aid:
                    matches_explicit_target = item_aid == clean_target_aid

            if matches_explicit_target:
                should_delete = True
            else:
                if effective_owner not in owner_states:
                    owner_states[effective_owner] = await _get_connected_drive_state(repo, effective_owner)
                connected_ids, connected_emails = owner_states[effective_owner]
                is_still_connected = bool(connected_ids) and (
                    (
                        item_aid in connected_ids
                        and (not item_email or not connected_emails or item_email in connected_emails)
                    )
                    or (bool(item_email) and item_email in connected_emails)
                )
                should_delete = not is_still_connected

        if should_delete:
            vid = item.get("video_id")
            if vid and await repo.delete_video(vid):
                removed_count += 1
                removed_ids.add(str(vid))
        else:
            remaining_cloud_count += 1

    if removed_ids:
        try:
            try:
                from backend.routes.client_sessions import remove_videos_from_all_continue_watching
            except ImportError:
                from routes.client_sessions import remove_videos_from_all_continue_watching  # type: ignore
            await remove_videos_from_all_continue_watching(repo, removed_ids)
        except Exception as exc:
            logger.debug("Continue Watching cleanup after Drive purge skipped: %s", exc)
        try:
            try:
                from backend.routes.health import invalidate_storage_cache
            except ImportError:
                from routes.health import invalidate_storage_cache  # type: ignore
            invalidate_storage_cache()
        except Exception:
            pass

    return removed_count, remaining_cloud_count
