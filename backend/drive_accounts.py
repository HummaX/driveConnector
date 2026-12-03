"""Per-user multi-account Google Drive credential store."""

from datetime import datetime, timezone
import logging
from typing import Any, Dict, List, Optional
import uuid

try:
    import backend.drive_catalog as drive_catalog
    from backend.providers.gdrive import GoogleDriveProvider
except ImportError:  # pragma: no cover
    import drive_catalog  # type: ignore
    from providers.gdrive import GoogleDriveProvider  # type: ignore

logger = logging.getLogger("driveconnector.drive_accounts")

_SETTINGS_PREFIX = "gdrive_accounts:"
_MEMORY_ACCOUNTS: Dict[str, List[Dict[str, Any]]] = {}


def _acct_email(acct: Dict[str, Any]) -> str:
    da = acct.get("drive_account") if isinstance(acct.get("drive_account"), dict) else {}
    return str(acct.get("email") or da.get("email") or "").strip().lower()


def mask_drive_account(acct: Dict[str, Any]) -> Dict[str, Any]:
    """Return public-safe metadata for a connected Google Drive account without secrets."""
    da = acct.get("drive_account") if isinstance(acct.get("drive_account"), dict) else {}
    email = str(acct.get("email") or da.get("email") or "").strip()
    display_name = str(acct.get("display_name") or da.get("display_name") or "").strip()
    label = str(acct.get("label") or display_name or email or acct.get("account_id") or "Google Drive").strip()
    return {
        "account_id": str(acct.get("account_id") or ""),
        "label": label,
        "email": email,
        "display_name": display_name or label,
        "photo_url": acct.get("photo_url") or da.get("photo_url"),
        "quota": acct.get("quota") or da.get("quota"),
        "auth_type": str(acct.get("auth_type") or "oauth"),
        "is_primary": bool(acct.get("is_primary", False)),
        "added_at": acct.get("added_at"),
    }


async def _load_secondary_accounts(repo: Any, username: str) -> List[Dict[str, Any]]:
    key = f"{_SETTINGS_PREFIX}{username}"
    if repo is not None:
        try:
            doc = await repo.get_setting(key)
            if isinstance(doc, dict) and isinstance(doc.get("accounts"), list):
                return [dict(a) for a in doc["accounts"] if isinstance(a, dict)]
        except Exception as exc:
            logger.debug("Could not load secondary drive accounts for %s: %s", username, exc)
    return [dict(a) for a in _MEMORY_ACCOUNTS.get(username, [])]


async def _save_secondary_accounts(repo: Any, username: str, accounts: List[Dict[str, Any]]) -> None:
    clean_list = [dict(a) for a in accounts]
    _MEMORY_ACCOUNTS[username] = clean_list
    key = f"{_SETTINGS_PREFIX}{username}"
    if repo is not None:
        try:
            await repo.save_setting(key, {"accounts": clean_list})
        except Exception as exc:
            logger.debug("Could not persist secondary drive accounts for %s: %s", username, exc)


async def list_drive_accounts(
    repo: Any,
    username: str,
    include_secrets: bool = False,
) -> List[Dict[str, Any]]:
    """Return all connected Google Drive accounts for `username` (primary Drive + secondary accounts)."""
    results: List[Dict[str, Any]] = []
    seen_emails = set()

    primary_cfg = await drive_catalog.get_drive_config(username=username)
    has_primary_creds = bool(
        (primary_cfg.get("oauth_token") or "").strip()
        or (primary_cfg.get("rclone_token") or "").strip()
        or (primary_cfg.get("service_account_json") or "").strip()
    )
    if has_primary_creds:
        p_entry: Dict[str, Any] = {
            "account_id": "primary",
            "auth_type": primary_cfg.get("auth_type") or "oauth",
            "oauth_token": primary_cfg.get("oauth_token") or "",
            "rclone_token": primary_cfg.get("rclone_token") or "",
            "service_account_json": primary_cfg.get("service_account_json") or "",
            "drive_account": primary_cfg.get("drive_account"),
            "is_primary": True,
        }
        em = _acct_email(p_entry)
        if em:
            seen_emails.add(em)
        results.append(p_entry if include_secrets else mask_drive_account(p_entry))

    secondaries = await _load_secondary_accounts(repo, username)
    for sec in secondaries:
        sec_copy = dict(sec)
        sec_copy["is_primary"] = False
        em = _acct_email(sec_copy)
        if em and em in seen_emails:
            continue
        if em:
            seen_emails.add(em)
        results.append(sec_copy if include_secrets else mask_drive_account(sec_copy))

    return results


async def upsert_drive_account(
    repo: Any,
    username: str,
    account_data: Dict[str, Any],
) -> Dict[str, Any]:
    """Add or update a secondary Google Drive account for `username`."""
    secondaries = await _load_secondary_accounts(repo, username)
    da = account_data.get("drive_account") if isinstance(account_data.get("drive_account"), dict) else {}
    email = str(account_data.get("email") or da.get("email") or "").strip().lower()
    now_iso = datetime.now(timezone.utc).isoformat()

    updated_entry: Optional[Dict[str, Any]] = None
    if email:
        for existing in secondaries:
            if _acct_email(existing) == email:
                existing.update(
                    {
                        "auth_type": account_data.get("auth_type") or existing.get("auth_type") or "oauth",
                        "oauth_token": account_data.get("oauth_token") or existing.get("oauth_token") or "",
                        "rclone_token": account_data.get("rclone_token") or existing.get("rclone_token") or "",
                        "drive_account": da or existing.get("drive_account"),
                        "email": email,
                        "display_name": da.get("display_name") or account_data.get("display_name") or existing.get("display_name"),
                        "photo_url": da.get("photo_url") or account_data.get("photo_url") or existing.get("photo_url"),
                        "quota": da.get("quota") or account_data.get("quota") or existing.get("quota"),
                        "is_primary": False,
                        "updated_at": now_iso,
                    }
                )
                updated_entry = existing
                break

    if updated_entry is None:
        account_id = f"acct_{uuid.uuid4().hex[:8]}"
        updated_entry = {
            "account_id": account_id,
            "auth_type": account_data.get("auth_type") or "oauth",
            "oauth_token": account_data.get("oauth_token") or "",
            "rclone_token": account_data.get("rclone_token") or "",
            "drive_account": da or None,
            "email": email,
            "display_name": da.get("display_name") or account_data.get("display_name") or email or "Google Drive",
            "photo_url": da.get("photo_url") or account_data.get("photo_url"),
            "quota": da.get("quota") or account_data.get("quota"),
            "is_primary": False,
            "added_at": now_iso,
            "updated_at": now_iso,
        }
        secondaries.append(updated_entry)

    await _save_secondary_accounts(repo, username, secondaries)
    return mask_drive_account(updated_entry)


async def get_drive_account(repo: Any, username: str, account_id: str) -> Dict[str, Any]:
    """Retrieve full Drive credentials & profile for `account_id`, or raise KeyError."""
    clean_id = (account_id or "").strip()
    accounts = await list_drive_accounts(repo, username, include_secrets=True)
    for acct in accounts:
        if acct.get("account_id") == clean_id:
            return acct
    raise KeyError(f"Connected Google Drive account '{clean_id}' was not found.")


async def remove_drive_account(repo: Any, username: str, account_id: str) -> bool:
    """Remove a secondary Google Drive account for `username`."""
    clean_id = (account_id or "").strip()
    if clean_id == "primary":
        raise ValueError("Disconnect your primary Drive in the Drive Sync tab instead.")
    secondaries = await _load_secondary_accounts(repo, username)
    remaining = [a for a in secondaries if str(a.get("account_id") or "") != clean_id]
    if len(remaining) == len(secondaries):
        raise KeyError(f"Connected Google Drive account '{clean_id}' was not found.")
    await _save_secondary_accounts(repo, username, remaining)
    return True


def build_provider_for_account(account: Dict[str, Any]) -> GoogleDriveProvider:
    """Construct a GoogleDriveProvider scoped to a specific connected Drive account."""
    oauth_tok = (account.get("oauth_token") or "").strip() or None
    rclone_tok = (account.get("rclone_token") or "").strip() or None
    sa_json = (account.get("service_account_json") or "").strip() or None
    if not (oauth_tok or rclone_tok or sa_json):
        raise PermissionError("Selected Google Drive account has no valid OAuth credentials.")
    return GoogleDriveProvider(
        credentials_json=sa_json,
        oauth_token=oauth_tok or rclone_tok,
    )
