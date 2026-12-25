"""Shared state, permission, storage reserve, and cloud provider helpers for media routes."""

import logging
from pathlib import Path
import shutil
import sys
from typing import Any, Dict, Optional

from fastapi import HTTPException, Request, status

try:
    from backend.config import settings as global_settings
    from backend.database import get_repository
    import backend.drive_accounts as drive_accounts
    import backend.drive_catalog as drive_catalog
    from backend.permissions import user_has_permission
    from backend.providers.gdrive import GoogleDriveProvider
    from backend.providers.local import LocalFileSystemProvider
except ImportError:
    from config import settings as global_settings
    from database import get_repository
    import drive_accounts  # type: ignore
    import drive_catalog
    from permissions import user_has_permission
    from providers.gdrive import GoogleDriveProvider
    from providers.local import LocalFileSystemProvider

logger = logging.getLogger("driveconnector.media")


def _facade() -> Any:
    """Return the façade `media` module so `unittest.mock.patch('backend.routes.media.*')` works."""
    return sys.modules.get("backend.routes.media") or sys.modules.get("routes.media")


def _dep(name: str, default: Any) -> Any:
    mod = _facade()
    return getattr(mod, name, default) if mod is not None else default


def _get_settings(request: Request):
    return getattr(request.app.state, "settings", None) or global_settings


def _is_admin_user(user: Dict[str, Any], app_settings: Any) -> bool:
    return bool(
        user.get("role") == "admin"
        or user.get("username") == getattr(app_settings, "ADMIN_USERNAME", "admin")
    )


def _video_belongs_to_user(video: Dict[str, Any], user: Dict[str, Any], app_settings: Any) -> bool:
    if _is_admin_user(user, app_settings):
        return True
    owner = (video.get("owner_username") or "").strip()
    if not owner or owner != user.get("username"):
        return False
    if video.get("is_hidden") and video.get("source") != "GDRIVE":
        from backend.auth import user_has_permission

        if not user_has_permission(user, "vault"):
            return False
    return True


def _get_transfers(request: Request) -> Dict[str, Dict[str, Any]]:
    transfers = getattr(request.app.state, "transfers", None)
    if transfers is None:
        transfers = {}
        request.app.state.transfers = transfers
    return transfers


def _get_broker(request: Request) -> Any:
    """Return the transfer broker, keeping its local mirror aligned with app state."""
    broker = getattr(request.app.state, "transfer_broker", None)
    if broker is None:
        try:
            from backend.redis_queue import TransferJobBroker
        except ImportError:  # pragma: no cover
            from redis_queue import TransferJobBroker  # type: ignore
        broker = TransferJobBroker(transfers_mirror=_get_transfers(request))
        request.app.state.transfer_broker = broker
    broker.transfers_mirror = _get_transfers(request)
    return broker


def _must_run_locally(request: Request) -> bool:
    """Injected providers/clients (tests, embedded use) can't be rebuilt inside a worker."""
    injected = getattr(request.app.state, "storage_provider", None)
    if injected is not None and not isinstance(injected, LocalFileSystemProvider):
        return True
    return getattr(request.app.state, "drive_client", None) is not None


def _assert_can_write(current_user: Dict[str, Any]) -> None:
    if str(current_user.get("role") or "").lower() == "viewer" or not user_has_permission(current_user, "uploads"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account does not have upload/write access.",
        )


def _ensure_ssd_reserve_available(app_settings: Any, incoming_bytes: int = 0) -> None:
    """Reject new downloads/uploads that would breach the 10% free SSD reserve."""
    storage_path = app_settings.storage_dir
    if not storage_path.exists():
        return
    try:
        shutil_mod = _dep("shutil", shutil)
        usage = shutil_mod.disk_usage(storage_path)
    except OSError:
        return
    reserve_bytes = app_settings.effective_min_free_disk_bytes(storage_path)
    if (usage.free - max(0, int(incoming_bytes or 0))) < reserve_bytes:
        raise HTTPException(
            status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
            detail="SSD storage limit reached: preserving 10% free disk capacity for system stability.",
        )


async def _get_cloud_provider(
    request: Request,
    username: Optional[str] = None,
    account_id: Optional[str] = None,
    account_email: Optional[str] = None,
):
    """Resolve active cloud StorageProvider for a user (preserving test mocks when injected)."""
    injected = getattr(request.app.state, "storage_provider", None)
    if injected is not None and not isinstance(injected, LocalFileSystemProvider):
        return injected

    da_mod = _dep("drive_accounts", drive_accounts)
    dc_mod = _dep("drive_catalog", drive_catalog)
    clean_acct_id = (account_id or "").strip()
    clean_acct_email = (account_email or "").strip().lower()
    if username and ((clean_acct_id and clean_acct_id != "primary") or clean_acct_email):
        by_user = getattr(request.app.state, "cloud_providers_by_user", None)
        if not isinstance(by_user, dict):
            by_user = {}
            request.app.state.cloud_providers_by_user = by_user
        if clean_acct_id:
            fast_key = f"{username}:{clean_acct_id}"
            if fast_key in by_user and by_user[fast_key] is not None:
                return by_user[fast_key]
        repo = getattr(request.app.state, "repository", None) or get_repository()
        try:
            accts = await da_mod.list_drive_accounts(repo, username, include_secrets=True)
            matched_sec = None
            for acct in accts:
                if acct.get("is_primary"):
                    continue
                a_id = str(acct.get("account_id") or "").strip()
                a_em = str(acct.get("email") or "").strip().lower()
                if (clean_acct_id and a_id == clean_acct_id) or (clean_acct_email and a_em == clean_acct_email):
                    matched_sec = acct
                    break
            if matched_sec is not None:
                cache_key = f"{username}:{matched_sec['account_id']}"
                if cache_key in by_user and by_user[cache_key] is not None:
                    return by_user[cache_key]
                sec_provider = da_mod.build_provider_for_account(matched_sec)
                by_user[cache_key] = sec_provider
                return sec_provider
        except Exception as exc:
            logger.debug("Secondary Drive provider lookup skipped: %s", exc)

    if username:
        by_user = getattr(request.app.state, "cloud_providers_by_user", None)
        if not isinstance(by_user, dict):
            by_user = {}
            request.app.state.cloud_providers_by_user = by_user
        if username in by_user and by_user[username] is not None:
            return by_user[username]
    else:
        cached = getattr(request.app.state, "cloud_provider", None)
        if cached is not None:
            return cached

    drive_client = getattr(request.app.state, "drive_client", None)
    cfg = await dc_mod.get_drive_config(username=username)
    app_settings = _get_settings(request)

    auth_type = str(cfg.get("auth_type") or "").strip().lower()
    api_key = (cfg.get("api_key") or ("" if username else app_settings.GOOGLE_API_KEY) or "").strip() or None
    sa_json = cfg.get("service_account_json") or None
    oauth_token = cfg.get("oauth_token") or None

    cred_path = Path(app_settings.GOOGLE_CREDENTIALS_FILE)
    credentials_file = cred_path if (not username and cred_path.is_file()) else None
    token_path = Path(app_settings.GOOGLE_TOKEN_FILE)
    if not username and not oauth_token and token_path.is_file():
        try:
            oauth_token = token_path.read_text(encoding="utf-8")
        except Exception:
            pass

    if drive_client is None and not (api_key or sa_json or oauth_token or credentials_file):
        return None

    if auth_type == "oauth" and oauth_token:
        provider = GoogleDriveProvider(oauth_token=oauth_token, drive_service=drive_client)
    elif auth_type == "service_account" and (sa_json or credentials_file):
        provider = GoogleDriveProvider(
            credentials_json=sa_json, credentials_file=credentials_file, drive_service=drive_client
        )
    elif auth_type == "api_key" and api_key:
        provider = GoogleDriveProvider(api_key=api_key, drive_service=drive_client)
    else:
        provider = GoogleDriveProvider(
            api_key=api_key,
            credentials_json=sa_json,
            credentials_file=credentials_file,
            oauth_token=oauth_token,
            drive_service=drive_client,
        )
    if username:
        request.app.state.cloud_providers_by_user[username] = provider
    else:
        request.app.state.cloud_provider = provider
    return provider
