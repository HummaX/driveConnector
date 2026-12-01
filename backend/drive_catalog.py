import os
import re
import json
import random
import asyncio
import httpx
from pathlib import Path
from typing import Optional, Dict, Any, List, Tuple
from google.oauth2 import service_account
from google.oauth2.credentials import Credentials
from google.auth.transport.requests import Request
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError

try:
    from backend.config import settings
    from backend.database import (
        upsert_drive_video,
        get_video_by_drive_id,
        get_drive_config_from_db,
        save_drive_config_to_db,
        get_repository
    )
    from backend.providers.rclone_gdrive import RcloneGoogleCredentials
except ImportError:
    from config import settings
    from database import (
        upsert_drive_video,
        get_video_by_drive_id,
        get_drive_config_from_db,
        save_drive_config_to_db,
        get_repository
    )
    from providers.rclone_gdrive import RcloneGoogleCredentials

SCOPES = ['https://www.googleapis.com/auth/drive']


class DriveSyncRateLimitError(RuntimeError):
    """Raised when Google Drive API rate/quota limits are exhausted after retries."""


def _extract_http_error_info(err: HttpError) -> Tuple[int, str, str]:
    status_code = int(getattr(getattr(err, "resp", None), "status", 0) or 0)
    raw_content = ""
    try:
        content = getattr(err, "content", b"")
        if isinstance(content, bytes):
            raw_content = content.decode("utf-8", errors="ignore")
        elif content:
            raw_content = str(content)
    except Exception:
        raw_content = ""

    detail_msg = ""
    if raw_content:
        try:
            parsed = json.loads(raw_content)
            detail_msg = str(parsed.get("error", {}).get("message") or "").strip()
        except Exception:
            detail_msg = raw_content.strip()
    if not detail_msg:
        detail_msg = str(err)
    return status_code, detail_msg, raw_content


def _is_retryable_drive_http_error(err: HttpError) -> bool:
    status_code, detail_msg, raw_content = _extract_http_error_info(err)
    if status_code in (429, 500, 502, 503, 504):
        return True
    if status_code == 403:
        combined = f"{detail_msg} {raw_content}".lower()
        return any(
            marker in combined
            for marker in (
                "ratelimitexceeded",
                "userratelimitexceeded",
                "quotaexceeded",
                "queries",
                "requests per minute",
                "backenderror",
                "sharingratelimitexceeded",
            )
        )
    return False


def _format_drive_http_error(err: HttpError) -> str:
    status_code, detail_msg, _ = _extract_http_error_info(err)
    if _is_retryable_drive_http_error(err):
        try:
            from backend.observability import metrics_registry
            metrics_registry.inc_drive_rate_limit()
        except Exception:
            pass
        return "Google Drive is temporarily busy (rate limit reached). Please wait a moment and try again."
    if status_code == 401:
        return "Google Drive sign-in expired. Please reconnect your Google account."
    if status_code == 404:
        return "The selected Google Drive folder could not be found."
    clean = detail_msg.strip()
    if len(clean) > 220:
        clean = clean[:217] + "..."
    return f"Google Drive error ({status_code}): {clean}" if status_code else f"Google Drive error: {clean}"


async def _execute_drive_call(call_fn, max_retries: int = 6, base_delay: float = 2.0):
    """Execute a synchronous Google Drive API call with exponential backoff on rate limits."""
    for attempt in range(max_retries + 1):
        try:
            return await asyncio.to_thread(call_fn)
        except HttpError as err:
            if not _is_retryable_drive_http_error(err) or attempt >= max_retries:
                raise
            retry_after = None
            try:
                resp_headers = getattr(err, "resp", None)
                if resp_headers is not None:
                    ra_val = resp_headers.get("retry-after") or resp_headers.get("Retry-After")
                    if ra_val is not None:
                        retry_after = float(ra_val)
            except Exception:
                retry_after = None
            delay = (
                max(0.5, min(30.0, retry_after))
                if retry_after is not None
                else min(30.0, base_delay * (2 ** attempt)) + random.uniform(0.0, 0.75)
            )
            await asyncio.sleep(delay)
        except (TimeoutError, ConnectionError, OSError):
            if attempt >= max_retries:
                raise
            delay = min(30.0, base_delay * (2 ** attempt)) + random.uniform(0.0, 0.75)
            await asyncio.sleep(delay)

# In-memory cached active configuration (global fallback + per-user isolation)
_ACTIVE_DRIVE_CONFIG: Dict[str, Any] = {
    "auth_type": "none",
    "api_key": "",
    "service_account_json": "",
    "oauth_token": "",
    "rclone_token": "",
    "folder_id": "",
    "drive_folders": [],
    "drive_account": None,
    "auto_sync_interval_minutes": 0,
    "status": "not_configured",
    "last_tested_at": None,
    "last_error": None
}
_USER_DRIVE_CONFIGS: Dict[str, Dict[str, Any]] = {}


def _blank_drive_config() -> Dict[str, Any]:
    return {
        "auth_type": "none",
        "api_key": "",
        "service_account_json": "",
        "oauth_token": "",
        "rclone_token": "",
        "folder_id": "",
        "drive_folders": [],
        "drive_account": None,
        "auto_sync_interval_minutes": 0,
        "status": "not_configured",
        "last_tested_at": None,
        "last_error": None,
    }


def rclone_config_path_for_user(username: Optional[str] = None) -> Path:
    """Return an isolated rclone.conf path per user (or legacy shared path when username is None)."""
    if not username:
        return settings.storage_dir / "config" / "rclone.conf"
    safe_user = re.sub(r"[^a-zA-Z0-9_.-]", "_", str(username).strip()) or "user"
    return settings.storage_dir / "config" / f"rclone_{safe_user}.conf"

def extract_drive_id(raw: Optional[str]) -> Optional[str]:
    """
    Extracts a clean Google Drive folder or file ID from either:
    - Raw ID (e.g. '1fK29x...')
    - Standard Folder URL (e.g. 'https://drive.google.com/drive/folders/1fK29x...')
    - Shared Folder URL with user index (e.g. 'https://drive.google.com/drive/u/0/folders/1fK29x...')
    - Open/Id link (e.g. 'https://drive.google.com/open?id=1fK29x...')
    - File link (e.g. 'https://drive.google.com/file/d/1fK29x.../view')
    - Root alias (e.g. 'root' or 'https://drive.google.com/drive/my-drive')
    """
    if not raw:
        return None
    raw_str = str(raw).strip().strip('"').strip("'")
    if not raw_str:
        return None

    # Pattern: /folders/{ID}
    m = re.search(r"folders/([a-zA-Z0-9_-]+)", raw_str)
    if m:
        return m.group(1)

    # Pattern: ?id={ID} or &id={ID}
    m = re.search(r"[?&]id=([a-zA-Z0-9_-]+)", raw_str)
    if m:
        return m.group(1)

    # Pattern: /d/{ID}
    m = re.search(r"/d/([a-zA-Z0-9_-]+)", raw_str)
    if m:
        return m.group(1)

    # Handle my-drive root URL
    if "drive.google.com" in raw_str and "my-drive" in raw_str:
        return "root"

    # Reject non-matching URLs instead of mangling URL text into an ID
    if raw_str.startswith("http://") or raw_str.startswith("https://"):
        return None

    # Direct ID with potential query params
    clean = re.sub(r"[?&#].*$", "", raw_str)
    clean = re.sub(r"[^a-zA-Z0-9_-]", "", clean)
    return clean or None

def mask_api_key(key: Optional[str]) -> Optional[str]:
    """Masks API key for secure UI presentation (e.g. AIzaSy...4a2b)."""
    if not key:
        return None
    k = key.strip()
    if len(k) <= 8:
        return "****"
    return f"{k[:6]}...{k[-4:]}"

def mask_drive_config(cfg: Dict[str, Any]) -> Dict[str, Any]:
    """
    Strips raw secrets and returns public-safe metadata for the UI.
    Guarantees private keys are never exposed in API responses.
    """
    auth_type = cfg.get("auth_type", "none")
    api_key = (cfg.get("api_key") or "").strip()
    sa_json = cfg.get("service_account_json") or ""
    oauth_token = cfg.get("oauth_token") or ""
    folder_id = cfg.get("folder_id") or ""

    has_api_key = bool(api_key or (settings.GOOGLE_API_KEY and settings.GOOGLE_API_KEY.strip()))
    has_sa = False
    sa_email = None
    project_id = None

    if sa_json:
        try:
            sa_dict = json.loads(sa_json) if isinstance(sa_json, str) else sa_json
            if isinstance(sa_dict, dict) and sa_dict.get("type") == "service_account":
                has_sa = True
                sa_email = sa_dict.get("client_email")
                project_id = sa_dict.get("project_id")
        except Exception:
            has_sa = False
    elif os.path.exists(settings.GOOGLE_CREDENTIALS_FILE):
        has_sa = True

    has_oauth = bool(oauth_token or os.path.exists(settings.GOOGLE_TOKEN_FILE))
    has_rclone = bool((cfg.get("rclone_token") or "").strip())

    configured = has_api_key or has_sa or has_oauth or has_rclone
    status = cfg.get("status")
    if not status or status == "not_configured":
        status = "connected" if configured else "not_configured"

    return {
        "auth_type": auth_type if auth_type != "none" else ("rclone" if has_rclone else ("oauth" if has_oauth else ("api_key" if has_api_key else ("service_account" if has_sa else "none")))),
        "configured": configured,
        "has_api_key": has_api_key,
        "api_key_masked": mask_api_key(api_key or settings.GOOGLE_API_KEY),
        "has_service_account": has_sa,
        "service_account_email": sa_email,
        "project_id": project_id,
        "has_oauth_token": has_oauth,
        "has_rclone_token": has_rclone,
        "folder_id": folder_id or settings.GOOGLE_DRIVE_FOLDER_ID,
        "drive_folders": cfg.get("drive_folders") or [],
        "drive_account": cfg.get("drive_account"),
        "auto_sync_interval_minutes": int(cfg.get("auto_sync_interval_minutes") or 0),
        "status": status,
        "last_tested_at": cfg.get("last_tested_at"),
        "last_error": cfg.get("last_error")
    }

def get_active_drive_config(username: Optional[str] = None) -> Dict[str, Any]:
    """Returns a copy of current active in-memory configuration for a user (or global)."""
    if username:
        if username in _USER_DRIVE_CONFIGS:
            return dict(_USER_DRIVE_CONFIGS[username])
        return _blank_drive_config()
    return dict(_ACTIVE_DRIVE_CONFIG)

async def load_drive_config_from_db(username: Optional[str] = None) -> Dict[str, Any]:
    """Loads configuration from repository into active memory."""
    global _ACTIVE_DRIVE_CONFIG
    db_cfg = await get_drive_config_from_db(username=username)
    if username:
        cfg = _blank_drive_config()
        if db_cfg:
            cfg.update(db_cfg)
        _USER_DRIVE_CONFIGS[username] = cfg
        return dict(cfg)

    if db_cfg:
        _ACTIVE_DRIVE_CONFIG.update(db_cfg)
    else:
        # Check environment variables fallback
        if settings.GOOGLE_API_KEY and settings.GOOGLE_API_KEY.strip():
            _ACTIVE_DRIVE_CONFIG["api_key"] = settings.GOOGLE_API_KEY.strip()
            _ACTIVE_DRIVE_CONFIG["auth_type"] = "api_key"
            _ACTIVE_DRIVE_CONFIG["status"] = "connected"
        if settings.GOOGLE_DRIVE_FOLDER_ID:
            _ACTIVE_DRIVE_CONFIG["folder_id"] = settings.GOOGLE_DRIVE_FOLDER_ID
    return dict(_ACTIVE_DRIVE_CONFIG)

async def get_drive_config(username: Optional[str] = None) -> Dict[str, Any]:
    """Retrieves active configuration, falling back to database if memory is blank."""
    if username:
        cached = _USER_DRIVE_CONFIGS.get(username)
        if not cached or (
            not cached.get("api_key")
            and not cached.get("service_account_json")
            and not cached.get("oauth_token")
            and not cached.get("rclone_token")
        ):
            await load_drive_config_from_db(username=username)
        return get_active_drive_config(username=username)

    if not _ACTIVE_DRIVE_CONFIG.get("api_key") and not _ACTIVE_DRIVE_CONFIG.get("service_account_json") and not _ACTIVE_DRIVE_CONFIG.get("oauth_token") and not _ACTIVE_DRIVE_CONFIG.get("rclone_token"):
        await load_drive_config_from_db()
    return get_active_drive_config()

async def save_drive_config(new_data: Dict[str, Any], username: Optional[str] = None) -> Dict[str, Any]:
    """
    Saves new credentials to database and active memory.
    Preserves existing credentials if omitted in partial updates.
    """
    global _ACTIVE_DRIVE_CONFIG

    current = await get_drive_config(username=username)
    updated = dict(current)

    if new_data.get("clear_credentials"):
        updated["api_key"] = ""
        updated["service_account_json"] = ""
        updated["oauth_token"] = ""
        updated["rclone_token"] = ""
        updated["folder_id"] = ""
        updated["drive_account"] = None
        updated["auth_type"] = "none"
        updated["status"] = "not_configured"
        updated["last_tested_at"] = None
        updated["last_error"] = None
        rclone_conf = rclone_config_path_for_user(username)
        if rclone_conf.is_file():
            try:
                rclone_conf.unlink()
            except OSError:
                pass
    else:
        # Auth type
        if "auth_type" in new_data and new_data["auth_type"]:
            updated["auth_type"] = new_data["auth_type"]

        # API Key
        if "api_key" in new_data and new_data["api_key"] is not None:
            clean_key = str(new_data["api_key"]).strip().strip('"').strip("'")
            if clean_key:
                updated["api_key"] = clean_key
                if not new_data.get("auth_type"):
                    updated["auth_type"] = "api_key"

        # Service Account JSON
        if "service_account_json" in new_data and new_data["service_account_json"] is not None:
            raw_sa = str(new_data["service_account_json"]).strip()
            if raw_sa:
                try:
                    sa_dict = json.loads(raw_sa) if isinstance(raw_sa, str) else raw_sa
                    if not isinstance(sa_dict, dict) or sa_dict.get("type") != "service_account":
                        raise ValueError("Provided JSON is not a valid Google Service Account key.")
                    updated["service_account_json"] = json.dumps(sa_dict)
                    if not new_data.get("auth_type"):
                        updated["auth_type"] = "service_account"
                except Exception as e:
                    raise ValueError(f"Invalid Service Account JSON format: {str(e)}")

        # OAuth Token
        if "oauth_token" in new_data and new_data["oauth_token"] is not None:
            clean_oauth = str(new_data["oauth_token"]).strip()
            if clean_oauth:
                try:
                    token_dict = json.loads(clean_oauth)
                    if not isinstance(token_dict, dict) or not (token_dict.get("refresh_token") or token_dict.get("token")):
                        raise ValueError("OAuth JSON must contain a 'refresh_token' or 'token' field.")
                    updated["oauth_token"] = json.dumps(token_dict)
                    if not new_data.get("auth_type"):
                        updated["auth_type"] = "oauth"
                except Exception as e:
                    raise ValueError(f"Invalid OAuth Token JSON format: {str(e)}")

        # rclone Token
        if "rclone_token" in new_data and new_data["rclone_token"] is not None:
            clean_rclone = str(new_data["rclone_token"]).strip()
            if clean_rclone:
                try:
                    rt_dict = json.loads(clean_rclone)
                    if not isinstance(rt_dict, dict) or not (rt_dict.get("refresh_token") or rt_dict.get("access_token")):
                        raise ValueError("rclone token JSON must contain 'refresh_token' or 'access_token'.")
                    updated["rclone_token"] = json.dumps(rt_dict)
                    if not new_data.get("auth_type"):
                        updated["auth_type"] = "rclone"
                except Exception as e:
                    raise ValueError(f"Invalid rclone Token JSON format: {str(e)}")

        # Folder ID / URL
        if "folder_id" in new_data and new_data["folder_id"] is not None:
            updated["folder_id"] = extract_drive_id(new_data["folder_id"]) or ""

        if "drive_folders" in new_data and isinstance(new_data["drive_folders"], list):
            updated["drive_folders"] = new_data["drive_folders"]

        if "auto_sync_interval_minutes" in new_data and new_data["auto_sync_interval_minutes"] is not None:
            updated["auto_sync_interval_minutes"] = max(0, int(new_data["auto_sync_interval_minutes"]))

        if "drive_account" in new_data:
            updated["drive_account"] = new_data["drive_account"]

    if username:
        _USER_DRIVE_CONFIGS[username] = updated
        await save_drive_config_to_db(_USER_DRIVE_CONFIGS[username], username=username)
        return dict(_USER_DRIVE_CONFIGS[username])

    _ACTIVE_DRIVE_CONFIG.update(updated)
    await save_drive_config_to_db(_ACTIVE_DRIVE_CONFIG)
    return dict(_ACTIVE_DRIVE_CONFIG)

def get_drive_service(custom_config: Optional[Dict[str, Any]] = None, username: Optional[str] = None):
    """
    Initializes and returns an authenticated Google Drive API v3 service.
    Supports:
    1. rclone Google Sign-In
    2. OAuth 2.0 User Token
    3. Google Service Account JSON
    4. Google Drive API Key
    5. Local credential files fallback (when username is None)
    """
    cfg = custom_config or (get_active_drive_config(username=username) if username else _ACTIVE_DRIVE_CONFIG)
    auth_type = cfg.get("auth_type")
    api_key = (cfg.get("api_key") or "").strip()
    sa_json = cfg.get("service_account_json") or ""
    oauth_token = cfg.get("oauth_token") or ""
    rclone_token = cfg.get("rclone_token") or ""

    def _build_rclone_service(raw_tok: Any):
        def _on_refreshed(new_tok_json: str) -> None:
            if username and username in _USER_DRIVE_CONFIGS:
                _USER_DRIVE_CONFIGS[username]["rclone_token"] = new_tok_json
            elif not username:
                _ACTIVE_DRIVE_CONFIG["rclone_token"] = new_tok_json

        creds = RcloneGoogleCredentials(
            raw_tok,
            config_path=rclone_config_path_for_user(username),
            on_token_refreshed=_on_refreshed,
        )
        if not creds.token or creds.expired:
            creds.refresh(Request())
        return build('drive', 'v3', credentials=creds, cache_discovery=False)

    def _build_oauth_service(raw_tok: Any):
        token_dict = json.loads(raw_tok) if isinstance(raw_tok, str) else raw_tok
        tok_scopes = token_dict.get("scopes") if isinstance(token_dict, dict) and token_dict.get("scopes") else SCOPES
        creds = Credentials.from_authorized_user_info(token_dict, tok_scopes)
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        return build('drive', 'v3', credentials=creds, cache_discovery=False)

    # Check explicit rclone first
    if auth_type == "rclone" and rclone_token:
        try:
            return _build_rclone_service(rclone_token)
        except Exception as e:
            raise RuntimeError(f"Failed to initialize rclone Google Sign-In: {str(e)}")

    # Check explicit OAuth first
    if auth_type == "oauth" and oauth_token:
        try:
            return _build_oauth_service(oauth_token)
        except Exception as e:
            raise RuntimeError(f"Failed to initialize Gmail OAuth: {str(e)}")

    # Check explicit Service Account
    if auth_type == "service_account" and sa_json:
        try:
            sa_dict = json.loads(sa_json) if isinstance(sa_json, str) else sa_json
            creds = service_account.Credentials.from_service_account_info(
                sa_dict, scopes=SCOPES
            )
            return build('drive', 'v3', credentials=creds, cache_discovery=False)
        except Exception as e:
            raise RuntimeError(f"Failed to initialize Service Account: {str(e)}")

    # Check API Key
    if auth_type == "api_key" or (api_key and not sa_json and not oauth_token and not rclone_token):
        if api_key:
            return build('drive', 'v3', developerKey=api_key, cache_discovery=False)
        if settings.GOOGLE_API_KEY and settings.GOOGLE_API_KEY.strip():
            return build('drive', 'v3', developerKey=settings.GOOGLE_API_KEY.strip(), cache_discovery=False)

    # Non-explicit fallbacks
    if rclone_token:
        try:
            return _build_rclone_service(rclone_token)
        except Exception:
            pass

    if oauth_token:
        try:
            return _build_oauth_service(oauth_token)
        except Exception:
            pass

    if sa_json:
        try:
            sa_dict = json.loads(sa_json) if isinstance(sa_json, str) else sa_json
            creds = service_account.Credentials.from_service_account_info(
                sa_dict, scopes=SCOPES
            )
            return build('drive', 'v3', credentials=creds, cache_discovery=False)
        except Exception as e:
            raise RuntimeError(f"Failed to initialize Service Account: {str(e)}")

    # Check Environment API Key
    if settings.GOOGLE_API_KEY and settings.GOOGLE_API_KEY.strip():
        return build('drive', 'v3', developerKey=settings.GOOGLE_API_KEY.strip(), cache_discovery=False)

    # Fallback to local files
    cred_file = settings.GOOGLE_CREDENTIALS_FILE
    token_file = settings.GOOGLE_TOKEN_FILE
    creds = None

    if os.path.exists(cred_file):
        try:
            creds = service_account.Credentials.from_service_account_file(
                cred_file, scopes=SCOPES
            )
            return build('drive', 'v3', credentials=creds, cache_discovery=False)
        except Exception:
            pass

    if os.path.exists(token_file):
        try:
            creds = Credentials.from_authorized_user_file(token_file, SCOPES)
        except Exception:
            pass

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())

    if creds:
        return build('drive', 'v3', credentials=creds, cache_discovery=False)

    raise RuntimeError(
        "Google Drive credentials not configured. Please enter your Google API Key or "
        "Service Account JSON in the Drive Sync modal."
    )

def get_auth_headers(service=None) -> Dict[str, str]:
    """
    Safely retrieves Bearer Authorization header for authenticated HTTP asset requests.
    Handles Service Account, OAuth User Credentials, and returns empty dict for API Key.
    """
    if service is None:
        return {}

    creds = getattr(service._http, "credentials", None)
    if not creds:
        return {}

    # Refresh credentials if invalid or expired (works for Service Account & OAuth)
    if hasattr(creds, "refresh") and not getattr(creds, "valid", False):
        try:
            creds.refresh(Request())
        except Exception as e:
            print(f"[DriveCatalog] Warning: Failed to refresh credentials: {e}")

    token = getattr(creds, "token", None)
    if token:
        return {"Authorization": f"Bearer {token}"}
    return {}

def get_drive_download_params(drive_file_id: str) -> Tuple[str, Dict[str, str]]:
    """
    Returns (url, auth_headers) appropriate for the active authentication method.
    Includes supportsAllDrives=true and appends '&key={api_key}' if downloading via API Key.
    """
    auth_headers = {}
    try:
        service = get_drive_service()
        auth_headers = get_auth_headers(service)
    except Exception:
        pass

    config = get_active_drive_config()
    api_key = (config.get("api_key") or settings.GOOGLE_API_KEY or "").strip()

    url = f"https://www.googleapis.com/drive/v3/files/{drive_file_id}?alt=media&supportsAllDrives=true"
    if not auth_headers and api_key:
        url = f"{url}&key={api_key}"

    return url, auth_headers

async def fetch_drive_account_details(
    cfg: Optional[Dict[str, Any]] = None,
    username: Optional[str] = None,
    drive_service: Optional[Any] = None,
) -> Optional[Dict[str, Any]]:
    """Fetch attached Google Drive user profile, storage quota, and target folder name."""
    active_cfg = cfg or await get_drive_config(username=username)
    try:
        service = drive_service or get_drive_service(custom_config=active_cfg, username=username)
    except Exception:
        return None

    try:
        about_data = await _execute_drive_call(
            lambda: service.about().get(
                fields="user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)"
            ).execute()
        )
    except Exception:
        return None

    user_info = about_data.get("user") or {}
    quota_info = about_data.get("storageQuota") or {}
    limit_b = int(quota_info["limit"]) if quota_info.get("limit") is not None else None
    used_b = int(quota_info.get("usage") or 0)
    drive_b = int(quota_info.get("usageInDrive") or 0)
    trash_b = int(quota_info.get("usageInDriveTrash") or 0)
    free_b = max(0, limit_b - used_b) if limit_b is not None else None

    folder_name = "My Drive"
    raw_folder = active_cfg.get("folder_id")
    target_folder = extract_drive_id(raw_folder)
    if target_folder and target_folder.lower() != "root":
        try:
            fmeta = await _execute_drive_call(
                lambda: service.files().get(
                    fileId=target_folder,
                    fields="id,name",
                    supportsAllDrives=True,
                ).execute()
            )
            if fmeta and fmeta.get("name"):
                folder_name = str(fmeta["name"])
        except Exception:
            folder_name = target_folder

    return {
        "display_name": user_info.get("displayName") or "",
        "email": user_info.get("emailAddress") or "",
        "photo_url": user_info.get("photoLink") or "",
        "storage_limit_bytes": limit_b,
        "storage_used_bytes": used_b,
        "storage_drive_bytes": drive_b,
        "storage_trash_bytes": trash_b,
        "storage_free_bytes": free_b,
        "folder_name": folder_name,
    }


async def test_drive_connection(
    test_params: Optional[Dict[str, Any]] = None,
    username: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Tests connectivity to Google Drive API v3.
    Accepts provisional credentials to test before saving, or tests active credentials.
    """
    global _ACTIVE_DRIVE_CONFIG

    # Merge provisional test params over active config
    cfg_to_test = dict(await get_drive_config(username=username) if username else _ACTIVE_DRIVE_CONFIG)
    if test_params:
        for k, v in test_params.items():
            if v is not None:
                cfg_to_test[k] = v

    # Extract target folder if provided
    raw_folder = cfg_to_test.get("folder_id")
    target_folder = extract_drive_id(raw_folder)
    auth_method = cfg_to_test.get("auth_type", "api_key")

    try:
        service = get_drive_service(custom_config=cfg_to_test, username=username)
        folder_info = None
        folder_msg = ""

        if auth_method == "api_key":
            # API Key connection test:
            # Google Drive API v3 does not permit unscoped listing across user storage with an API key.
            if target_folder and target_folder.lower() != "root":
                try:
                    folder_meta = await _execute_drive_call(
                        lambda: service.files().get(
                            fileId=target_folder,
                            fields="id, name, mimeType",
                            supportsAllDrives=True
                        ).execute()
                    )
                    folder_info = folder_meta.get("name")
                    folder_msg = f" Verified access to public folder '{folder_info}'."
                except HttpError as folder_err:
                    if folder_err.resp.status in (403, 404):
                        raise
                    raise
            else:
                # Validate API key validity against Drive API by querying a probe file ID
                try:
                    await asyncio.to_thread(
                        lambda: service.files().get(fileId="test_api_key_validity_probe").execute()
                    )
                except HttpError as probe_err:
                    if probe_err.resp.status == 404:
                        # 404 Not Found proves the API key itself is active and recognized by Google Drive API!
                        pass
                    elif probe_err.resp.status == 400 and "API key not valid" in probe_err.content.decode('utf-8', errors='ignore'):
                        raise
                    else:
                        raise
                folder_msg = " API Key is valid and active. Note: Enter a shared Folder Link or ID to catalog videos."
        else:
            # Service Account or OAuth credentials test
            if target_folder and target_folder.lower() != "root":
                try:
                    folder_meta = await _execute_drive_call(
                        lambda: service.files().get(
                            fileId=target_folder,
                            fields="id, name, mimeType",
                            supportsAllDrives=True
                        ).execute()
                    )
                    folder_info = folder_meta.get("name")
                    folder_msg = f" Verified access to folder '{folder_info}'."
                except Exception:
                    folder_items = await _execute_drive_call(
                        lambda: service.files().list(
                            q=f"'{target_folder}' in parents and trashed = false",
                            pageSize=1,
                            fields="files(id, name)",
                            supportsAllDrives=True,
                            includeItemsFromAllDrives=True
                        ).execute()
                    )
                    folder_msg = f" Target folder ID '{target_folder}' is accessible."
            else:
                # Test general list access
                results = await _execute_drive_call(
                    lambda: service.files().list(
                        pageSize=1,
                        fields="files(id, name)",
                        supportsAllDrives=True,
                        includeItemsFromAllDrives=True
                    ).execute()
                )

        success_msg = f"Successfully connected to Google Drive API v3 via {auth_method.replace('_', ' ').title()}!{folder_msg}"

        # Update cached test status
        _ACTIVE_DRIVE_CONFIG["status"] = "connected"
        from datetime import datetime
        _ACTIVE_DRIVE_CONFIG["last_tested_at"] = datetime.utcnow().isoformat()
        _ACTIVE_DRIVE_CONFIG["last_error"] = None

        return {
            "success": True,
            "message": success_msg,
            "auth_type": auth_method,
            "folder_id": target_folder,
            "folder_name": folder_info
        }

    except HttpError as http_err:
        status_code = http_err.resp.status
        try:
            err_details = json.loads(http_err.content.decode('utf-8'))
            detail_msg = err_details.get("error", {}).get("message", str(http_err))
        except Exception:
            detail_msg = str(http_err)

        if "API key not valid" in detail_msg:
            friendly_err = "The Google Drive API key entered is invalid or inactive. Please verify it in Google Cloud Console."
        elif "Google Drive API has not been used" in detail_msg or "it is disabled" in detail_msg:
            friendly_err = "Google Drive API is not enabled in your Google Cloud Project. Please enable it in the APIs & Services Library."
        elif status_code in (403, 404) and auth_method == "api_key":
            if target_folder:
                friendly_err = f"Google Drive folder '{target_folder}' could not be accessed ({status_code}). Ensure the folder's General access is set to 'Anyone with the link' (Viewer)."
            else:
                friendly_err = f"Google Drive API returned {status_code}: {detail_msg}. For API Key, provide a folder shared as 'Anyone with the link can view'."
        elif status_code in (403, 404) and auth_method == "service_account":
            if target_folder:
                friendly_err = f"Google Drive folder '{target_folder}' not found or access denied. Ensure the folder is shared with your Service Account email."
            else:
                friendly_err = f"Service Account returned {status_code}: {detail_msg}"
        elif status_code == 403:
            friendly_err = f"Google Drive API returned 403 Forbidden: {detail_msg}. Ensure proper permissions are granted."
        elif status_code == 404:
            friendly_err = f"Google Drive folder '{target_folder}' was not found. Please verify the link or ID."
        else:
            friendly_err = f"Google Drive API error ({status_code}): {detail_msg}"

        _ACTIVE_DRIVE_CONFIG["status"] = "error"
        _ACTIVE_DRIVE_CONFIG["last_error"] = friendly_err
        return {
            "success": False,
            "message": friendly_err,
            "status_code": status_code
        }

    except Exception as e:
        err_str = str(e)
        _ACTIVE_DRIVE_CONFIG["status"] = "error"
        _ACTIVE_DRIVE_CONFIG["last_error"] = err_str
        return {
            "success": False,
            "message": f"Connection failed: {err_str}"
        }

async def download_drive_thumbnail(
    thumbnail_link: str,
    target_path: Path,
    auth_headers: Dict[str, str]
) -> bool:
    """
    Downloads Google Drive video thumbnail and saves locally.
    Upgrades thumbnail resolution from default 220px to 1280px high-definition poster.
    Falls back to base thumbnail link if HD version is not generated.
    """
    if not thumbnail_link:
        return False

    high_res_link = re.sub(r'=s\d+$', '=s1280', thumbnail_link)
    if '=s' not in high_res_link:
        high_res_link += '=s1280'

    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            resp = await client.get(high_res_link, headers=auth_headers)
            if resp.status_code != 200:
                # Fallback to standard thumbnail
                resp = await client.get(thumbnail_link, headers=auth_headers)
            if resp.status_code != 200 and auth_headers:
                # Fallback to unauthenticated request (Google CDN often blocks Bearer auth on thumbnails)
                resp = await client.get(thumbnail_link)

            if resp.status_code == 200 and len(resp.content) > 500:
                target_path.parent.mkdir(parents=True, exist_ok=True)
                with open(target_path, "wb") as f:
                    f.write(resp.content)
                return True
    except Exception as e:
        print(f"[DriveCatalog] Warning: Failed to download thumbnail: {e}")

    return False

class DriveCatalogService:
    """Service governing Google Drive catalog synchronization with concurrency control."""

    def __init__(self, drive_service: Optional[Any] = None, repository: Optional[Any] = None):
        self.drive_service = drive_service
        self.repository = repository
        self._lock = asyncio.Lock()
        self._is_syncing: bool = False
        self._last_result: Optional[Dict[str, Any]] = None

    @property
    def is_syncing(self) -> bool:
        return self._is_syncing

    @property
    def last_result(self) -> Optional[Dict[str, Any]]:
        return self._last_result

    async def trigger_sync(
        self, folder_id: Optional[str] = None, username: Optional[str] = None
    ) -> Dict[str, Any]:
        if self._is_syncing:
            return {
                "status": "in_progress",
                "message": "Catalog sync is already in progress. Please wait for completion.",
                "total_cataloged": 0,
            }
        async with self._lock:
            self._is_syncing = True
            try:
                res = await sync_drive_catalog(
                    folder_id=folder_id,
                    service_override=self.drive_service,
                    repo_override=self.repository,
                    username=username,
                )
                self._last_result = res
                return res
            finally:
                self._is_syncing = False


async def sync_drive_catalog(
    folder_id: Optional[str] = None,
    service_override: Optional[Any] = None,
    repo_override: Optional[Any] = None,
    root_label: str = "",
    username: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Lightweight Google Drive Catalog Sync:
    Scans Google Drive for all video files, downloads thumbnails, and inserts REMOTE_ONLY records.
    Supports subfolder traversal with folder_path preservation.
    """
    config = await get_drive_config(username=username) if username else get_active_drive_config()
    if service_override is not None:
        service = service_override
        auth_headers = {}
    else:
        service = get_drive_service(custom_config=config, username=username)
        auth_headers = get_auth_headers(service)

    raw_folder = folder_id or config.get("folder_id") or ("" if username else settings.GOOGLE_DRIVE_FOLDER_ID)
    target_folder = extract_drive_id(raw_folder)
    auth_type = config.get("auth_type", "api_key")

    if service_override is None and auth_type == "api_key" and (not target_folder or target_folder.lower() == "root"):
        raise ValueError(
            "Google Drive API Key requires a target folder. "
            "Please provide a Google Drive Folder Link or ID shared as 'Anyone with the link can view'."
        )

    clean_root_label = root_label.strip().strip("/")
    folders_to_scan = (
        [(target_folder, clean_root_label)]
        if (target_folder and target_folder.lower() != "root")
        else [(None, clean_root_label)]
    )
    visited_folders = {folders_to_scan[0][0]}
    total_found = 0
    synced_items = []

    get_existing_fn = repo_override.get_by_drive_id if repo_override else get_video_by_drive_id
    upsert_fn = repo_override.upsert_drive_video if repo_override else upsert_drive_video

    try:
        while folders_to_scan:
            current_folder, current_path = folders_to_scan.pop(0)

            # 1. Query videos inside current folder
            query_parts = ["mimeType contains 'video/'", "trashed = false"]
            if current_folder:
                sanitized = re.sub(r"[^a-zA-Z0-9_-]", "", current_folder.strip())
                if sanitized:
                    query_parts.append(f"'{sanitized}' in parents")

            q_videos = " and ".join(query_parts)
            page_token = None

            while True:
                results = await _execute_drive_call(
                    lambda pt=page_token, qv=q_videos: service.files().list(
                        q=qv,
                        pageSize=100,
                        fields="nextPageToken, files(id, name, size, mimeType, thumbnailLink, hasThumbnail)",
                        pageToken=pt,
                        supportsAllDrives=True,
                        includeItemsFromAllDrives=True
                    ).execute()
                )

                files = results.get('files', [])
                for file in files:
                    file_id = file.get('id')
                    title = file.get('name', 'Untitled Video')
                    file_size = int(file.get('size', 0))
                    thumb_link = file.get('thumbnailLink')

                    total_found += 1

                    # Consistent UUID preservation
                    if repo_override:
                        existing_doc = await repo_override.get_by_drive_id(file_id, owner_username=username)
                    else:
                        existing_doc = await get_video_by_drive_id(file_id, owner_username=username)
                    if existing_doc:
                        video_id = existing_doc["video_id"]
                    else:
                        import uuid
                        video_id = str(uuid.uuid4())

                    meta_dir = settings.get_video_metadata_dir(video_id)
                    poster_path = meta_dir / "poster.jpg"
                    poster_url = None

                    if not poster_path.exists() and thumb_link:
                        success = await download_drive_thumbnail(thumb_link, poster_path, auth_headers)
                        if success:
                            poster_url = f"/metadata/{video_id}/poster.jpg"
                    elif poster_path.exists():
                        poster_url = f"/metadata/{video_id}/poster.jpg"

                    # Atomic upsert
                    if repo_override:
                        doc = await repo_override.upsert_drive_video(
                            drive_file_id=file_id,
                            title=title,
                            file_size_bytes=file_size,
                            poster_url=poster_url,
                            assigned_video_id=video_id,
                            folder_path=current_path,
                            owner_username=username,
                        )
                    else:
                        doc = await upsert_drive_video(
                            drive_file_id=file_id,
                            title=title,
                            file_size_bytes=file_size,
                            poster_url=poster_url,
                            assigned_video_id=video_id,
                            folder_path=current_path,
                            owner_username=username,
                        )
                    try:
                        try:
                            from backend.media_enrichment import parse_media_filename
                        except ImportError:
                            from media_enrichment import parse_media_filename  # type: ignore
                        parsed = parse_media_filename(title)
                        parsed_updates = {
                            "media_type": parsed.get("media_type"),
                            "series_name": parsed.get("series_name"),
                            "season_number": parsed.get("season_number"),
                            "episode_number": parsed.get("episode_number"),
                            "release_year": doc.get("release_year") or parsed.get("release_year"),
                        }
                        if repo_override:
                            doc = (await repo_override.update_video(doc["video_id"], parsed_updates)) or {**doc, **parsed_updates}
                        else:
                            from backend.database import update_video as _upd_video
                            doc = (await _upd_video(doc["video_id"], parsed_updates)) or {**doc, **parsed_updates}
                    except Exception:
                        pass
                    synced_items.append(doc)

                page_token = results.get('nextPageToken')
                if not page_token:
                    break

            # 2. Check for child subfolders if scanning a target folder
            if current_folder and len(visited_folders) < 100:
                sanitized_parent = re.sub(r"[^a-zA-Z0-9_-]", "", current_folder.strip())
                if sanitized_parent:
                    q_subfolders = f"mimeType = 'application/vnd.google-apps.folder' and '{sanitized_parent}' in parents and trashed = false"
                    sf_page_token = None
                    while True:
                        sf_results = await _execute_drive_call(
                            lambda pt=sf_page_token, qs=q_subfolders: service.files().list(
                                q=qs,
                                pageSize=50,
                                fields="nextPageToken, files(id, name)",
                                pageToken=pt,
                                supportsAllDrives=True,
                                includeItemsFromAllDrives=True
                            ).execute()
                        )

                        for sf in sf_results.get('files', []):
                            sf_id = sf.get('id')
                            sf_name = (sf.get('name') or 'Folder').strip().strip('/')
                            if sf_id and sf_id not in visited_folders and len(visited_folders) < 100:
                                visited_folders.add(sf_id)
                                sub_path = f"{current_path}/{sf_name}" if current_path else sf_name
                                folders_to_scan.append((sf_id, sub_path))

                        sf_page_token = sf_results.get('nextPageToken')
                        if not sf_page_token or len(visited_folders) >= 100:
                            break
    except HttpError as http_err:
        friendly = _format_drive_http_error(http_err)
        if _is_retryable_drive_http_error(http_err):
            raise DriveSyncRateLimitError(friendly) from http_err
        raise RuntimeError(friendly) from http_err

    return {
        "status": "success",
        "total_cataloged": total_found,
        "items": synced_items
    }
