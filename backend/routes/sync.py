"""Google Drive synchronization and cloud configuration routes."""

import base64
import hashlib
import html
import json
import os
from pathlib import Path
import secrets
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import HTMLResponse
from googleapiclient.errors import HttpError
import httpx
from pydantic import BaseModel

try:
    from backend.auth import get_current_user, require_admin
    from backend.config import settings
    from backend.database import get_repository
    import backend.drive_accounts as drive_accounts
    import backend.drive_catalog as drive_catalog
    from backend.drive_transfer import (
        DriveTransferManager,
        browse_drive_folder,
        create_drive_folder,
    )
    from backend.providers.rclone_gdrive import RcloneAuthManager
except ImportError:
    from auth import get_current_user, require_admin
    from config import settings
    from database import get_repository
    import drive_accounts  # type: ignore
    import drive_catalog
    from drive_transfer import (  # type: ignore
        DriveTransferManager,
        browse_drive_folder,
        create_drive_folder,
    )
    from providers.rclone_gdrive import RcloneAuthManager

router = APIRouter(
    prefix="/api/sync",
    tags=["sync"],
    dependencies=[Depends(get_current_user)],
)
oauth_callback_router = APIRouter(
    prefix="/api/sync",
    tags=["sync"],
)

_GOOGLE_OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
_GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token"
_GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive"
_OAUTH_STATE_TTL_SECONDS = 600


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


class OAuthClientConfigRequest(BaseModel):
    client_json: Optional[str] = None
    client_id: Optional[str] = None
    client_secret: Optional[str] = None
    redirect_uri: Optional[str] = None


class OAuthStartRequest(BaseModel):
    folder_id: Optional[str] = None
    target_slot: str = "primary"  # 'primary' or 'additional'


def _parse_oauth_client_payload(raw_obj: Any) -> Tuple[str, str, str]:
    """Extract (client_id, client_secret, redirect_uri) from Google OAuth JSON ('web', 'installed', or flat)."""
    data = raw_obj
    if isinstance(data, str):
        data = json.loads(data)
    if not isinstance(data, dict):
        raise ValueError("OAuth client JSON must be an object.")
    section = data.get("web") or data.get("installed") or data
    if not isinstance(section, dict):
        raise ValueError("OAuth client JSON is missing client credentials.")
    cid = str(section.get("client_id") or "").strip()
    csec = str(section.get("client_secret") or "").strip()
    uris = section.get("redirect_uris")
    redir = ""
    if isinstance(uris, list) and uris:
        redir = str(uris[0] or "").strip()
    elif isinstance(section.get("redirect_uri"), str):
        redir = section["redirect_uri"].strip()
    if not cid or not csec:
        raise ValueError("Both client_id and client_secret are required.")
    return cid, csec, redir


def _build_default_redirect_uri(request: Request, explicit_redirect: str = "") -> str:
    clean = (explicit_redirect or "").strip()
    if clean:
        return clean
    host = (
        (request.headers.get("X-Forwarded-Host") or request.headers.get("Host") or "").split(",", 1)[0].strip()
    )
    if not host:
        host = request.url.netloc or "localhost:8000"
    proto = (request.headers.get("X-Forwarded-Proto") or "").split(",", 1)[0].strip().lower()
    if not proto:
        is_local = host.startswith("localhost") or host.startswith("127.0.0.1")
        proto = "http" if is_local else "https"
    return f"{proto}://{host}/api/sync/oauth/callback"


async def _resolve_google_oauth_client(request: Request) -> Dict[str, Any]:
    app_settings = getattr(request.app.state, "settings", settings)
    env_cid = (getattr(app_settings, "GOOGLE_OAUTH_CLIENT_ID", "") or "").strip()
    env_csec = (getattr(app_settings, "GOOGLE_OAUTH_CLIENT_SECRET", "") or "").strip()
    env_redir = (getattr(app_settings, "GOOGLE_OAUTH_REDIRECT_URI", "") or "").strip()

    if env_cid and env_csec:
        return {
            "configured": True,
            "client_id": env_cid,
            "client_secret": env_csec,
            "redirect_uri": _build_default_redirect_uri(request, env_redir),
            "source": "env",
        }

    cached = getattr(request.app.state, "google_oauth_client", None)
    if isinstance(cached, dict) and cached.get("client_id") and cached.get("client_secret"):
        return {
            "configured": True,
            "client_id": str(cached["client_id"]),
            "client_secret": str(cached["client_secret"]),
            "redirect_uri": _build_default_redirect_uri(request, str(cached.get("redirect_uri") or env_redir)),
            "source": "saved",
        }

    repo = getattr(request.app.state, "repository", None) or get_repository()
    if repo is not None:
        try:
            saved = await repo.get_setting("google_oauth_client")
            if isinstance(saved, dict) and saved.get("client_id") and saved.get("client_secret"):
                request.app.state.google_oauth_client = {
                    "client_id": str(saved["client_id"]),
                    "client_secret": str(saved["client_secret"]),
                    "redirect_uri": str(saved.get("redirect_uri") or ""),
                }
                return {
                    "configured": True,
                    "client_id": str(saved["client_id"]),
                    "client_secret": str(saved["client_secret"]),
                    "redirect_uri": _build_default_redirect_uri(
                        request, str(saved.get("redirect_uri") or env_redir)
                    ),
                    "source": "database",
                }
        except Exception:
            pass

    storage_dir = Path(getattr(app_settings, "STORAGE_DIR", "storage"))
    file_candidates = [
        (getattr(app_settings, "GOOGLE_OAUTH_CLIENT_SECRET_FILE", "") or "").strip(),
        str(storage_dir / "google_oauth_client.json"),
        (getattr(app_settings, "GOOGLE_CREDENTIALS_FILE", "") or "").strip(),
    ]
    for cand in file_candidates:
        if not cand:
            continue
        p = Path(cand)
        if not p.is_file():
            continue
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and ("web" in raw or "installed" in raw or ("client_id" in raw and "client_secret" in raw)):
                cid, csec, redir = _parse_oauth_client_payload(raw)
                return {
                    "configured": True,
                    "client_id": cid,
                    "client_secret": csec,
                    "redirect_uri": _build_default_redirect_uri(request, env_redir or redir),
                    "source": "file",
                }
        except Exception:
            continue

    return {
        "configured": False,
        "client_id": "",
        "client_secret": "",
        "redirect_uri": _build_default_redirect_uri(request, env_redir),
        "source": "none",
    }


def _mask_client_id(client_id: str) -> str:
    clean = (client_id or "").strip()
    if len(clean) <= 18:
        return clean
    return f"{clean[:12]}...{clean[-12:]}"


def _oauth_html_page(title: str, body: str, success: bool, post_payload: Dict[str, Any]) -> HTMLResponse:
    safe_title = html.escape(title)
    safe_body = html.escape(body)
    payload_json = json.dumps(post_payload)
    accent = "#34d399" if success else "#f87171"
    status_code = 200 if success else 400
    content = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>{safe_title}</title>
  <style>
    body {{ margin:0; font-family:system-ui,-apple-system,sans-serif; background:#09090b; color:#fafafa; display:flex; align-items:center; justify-content:center; min-height:100vh; }}
    .card {{ max-width:420px; width:90%; background:#141419; border:1px solid rgba(255,255,255,.12); border-radius:20px; padding:28px; text-align:center; box-shadow:0 20px 60px rgba(0,0,0,.6); }}
    h1 {{ font-size:18px; margin:0 0 10px; color:{accent}; }}
    p {{ font-size:13px; color:#d4d4d8; line-height:1.5; margin:0 0 18px; }}
    a {{ display:inline-block; padding:9px 18px; border-radius:999px; background:#fff; color:#09090b; font-weight:700; font-size:12px; text-decoration:none; }}
  </style>
</head>
<body>
  <div class="card">
    <h1>{safe_title}</h1>
    <p>{safe_body}</p>
    <a href="/?drive_connected={'1' if success else '0'}">Return to Cloud Cinema</a>
  </div>
  <script>
    (function() {{
      var msg = {payload_json};
      try {{
        if (window.opener && !window.opener.closed) {{
          window.opener.postMessage(msg, window.location.origin);
          setTimeout(function() {{ window.close(); }}, 350);
          return;
        }}
      }} catch (e) {{}}
      if (msg && msg.type === 'GDRIVE_OAUTH_SUCCESS') {{
        setTimeout(function() {{ window.location.replace('/?drive_connected=1'); }}, 900);
      }}
    }})();
  </script>
</body>
</html>"""
    return HTMLResponse(content=content, status_code=status_code)


@router.get("/oauth/status")
async def get_google_oauth_status(request: Request) -> Dict[str, Any]:
    """Return whether server-side Google OAuth 2.0 Web Client credentials are configured."""
    resolved = await _resolve_google_oauth_client(request)
    return {
        "configured": bool(resolved["configured"]),
        "client_id_hint": _mask_client_id(resolved.get("client_id", "")),
        "redirect_uri": resolved.get("redirect_uri", ""),
        "source": resolved.get("source", "none"),
    }


@router.post("/oauth/client")
async def save_google_oauth_client(
    payload: OAuthClientConfigRequest,
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Save Google Cloud OAuth 2.0 Web Client credentials securely on the server."""
    try:
        if payload.client_json and payload.client_json.strip():
            cid, csec, parsed_redir = _parse_oauth_client_payload(payload.client_json)
        else:
            cid = str(payload.client_id or "").strip()
            csec = str(payload.client_secret or "").strip()
            parsed_redir = ""
            if not cid or not csec:
                raise ValueError("Provide either OAuth client JSON or both client_id and client_secret.")
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid OAuth client JSON: {exc}") from exc

    custom_redir = (payload.redirect_uri or "").strip() or parsed_redir
    record = {
        "client_id": cid,
        "client_secret": csec,
        "redirect_uri": custom_redir,
    }
    request.app.state.google_oauth_client = record

    repo = getattr(request.app.state, "repository", None) or get_repository()
    if repo is not None:
        try:
            await repo.save_setting("google_oauth_client", record)
        except Exception:
            pass

    app_settings = getattr(request.app.state, "settings", settings)
    try:
        out_path = Path(getattr(app_settings, "STORAGE_DIR", "storage")) / "google_oauth_client.json"
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps({"web": record}, indent=2), encoding="utf-8")
        try:
            os.chmod(out_path, 0o600)
        except Exception:
            pass
    except Exception:
        pass

    return {
        "configured": True,
        "client_id_hint": _mask_client_id(cid),
        "redirect_uri": _build_default_redirect_uri(request, custom_redir),
        "source": "saved",
    }


@router.post("/oauth/start")
async def start_google_oauth(
    request: Request,
    payload: Optional[OAuthStartRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Generate a Google OAuth 2.0 Authorization Code + PKCE sign-in URL."""
    resolved = await _resolve_google_oauth_client(request)
    if not resolved.get("configured"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Google OAuth Client ID & Secret are not configured on this server.",
        )

    state = secrets.token_urlsafe(32)
    code_verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    code_challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    redirect_uri = str(resolved["redirect_uri"])

    states_map = getattr(request.app.state, "google_oauth_states", None)
    if not isinstance(states_map, dict):
        states_map = {}
        request.app.state.google_oauth_states = states_map

    now = time.monotonic()
    for stale_key in [k for k, v in states_map.items() if now - float(v.get("created_at", 0)) > _OAUTH_STATE_TTL_SECONDS]:
        states_map.pop(stale_key, None)
    if len(states_map) >= 200:
        states_map.clear()

    target_slot = "additional" if payload and str(payload.target_slot).lower() == "additional" else "primary"
    states_map[state] = {
        "username": current_user["username"],
        "code_verifier": code_verifier,
        "redirect_uri": redirect_uri,
        "folder_id": (payload.folder_id or "").strip() if payload and payload.folder_id else "",
        "target_slot": target_slot,
        "created_at": now,
    }

    prompt_val = "select_account consent" if target_slot == "additional" else "consent"
    query = urlencode(
        {
            "client_id": resolved["client_id"],
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": _GOOGLE_DRIVE_SCOPE,
            "access_type": "offline",
            "prompt": prompt_val,
            "include_granted_scopes": "true",
            "state": state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
    )
    return {
        "auth_url": f"{_GOOGLE_OAUTH_AUTH_URL}?{query}",
        "state": state,
        "redirect_uri": redirect_uri,
    }


@oauth_callback_router.get("/oauth/callback", response_class=HTMLResponse, include_in_schema=False)
async def finish_google_oauth_callback(
    request: Request,
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
) -> HTMLResponse:
    """Handle Google's OAuth 2.0 callback, exchange code for tokens, and save per-user credentials."""
    if error:
        return _oauth_html_page(
            "Google Sign-In Cancelled",
            f"Google returned an error: {error}",
            success=False,
            post_payload={"type": "GDRIVE_OAUTH_ERROR", "error": error},
        )

    if not code or not state:
        return _oauth_html_page(
            "Invalid OAuth Callback",
            "Missing authorization code or state parameter.",
            success=False,
            post_payload={"type": "GDRIVE_OAUTH_ERROR", "error": "Missing authorization code or state."},
        )

    states_map = getattr(request.app.state, "google_oauth_states", None)
    pending = states_map.pop(state, None) if isinstance(states_map, dict) else None
    if not pending or (time.monotonic() - float(pending.get("created_at", 0))) > _OAUTH_STATE_TTL_SECONDS:
        return _oauth_html_page(
            "Session Expired",
            "This Google Sign-In request has expired or was already used. Please try again.",
            success=False,
            post_payload={"type": "GDRIVE_OAUTH_ERROR", "error": "OAuth session expired or already used."},
        )

    resolved = await _resolve_google_oauth_client(request)
    if not resolved.get("configured"):
        return _oauth_html_page(
            "OAuth Not Configured",
            "Google OAuth client credentials are missing on the server.",
            success=False,
            post_payload={"type": "GDRIVE_OAUTH_ERROR", "error": "OAuth client not configured."},
        )

    token_form = {
        "code": code,
        "client_id": resolved["client_id"],
        "client_secret": resolved["client_secret"],
        "redirect_uri": pending.get("redirect_uri") or resolved["redirect_uri"],
        "grant_type": "authorization_code",
        "code_verifier": pending["code_verifier"],
    }
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            token_resp = await client.post(_GOOGLE_OAUTH_TOKEN_URL, data=token_form)
            token_data = token_resp.json()
    except Exception as exc:
        return _oauth_html_page(
            "Connection Failed",
            f"Could not contact Google token endpoint: {exc}",
            success=False,
            post_payload={"type": "GDRIVE_OAUTH_ERROR", "error": str(exc)},
        )

    if token_resp.status_code != 200 or not token_data.get("access_token"):
        err_msg = str(token_data.get("error_description") or token_data.get("error") or f"HTTP {token_resp.status_code}")
        return _oauth_html_page(
            "Google Sign-In Failed",
            err_msg,
            success=False,
            post_payload={"type": "GDRIVE_OAUTH_ERROR", "error": err_msg},
        )

    username = str(pending["username"])
    target_slot = str(pending.get("target_slot") or "primary")
    existing_cfg = await drive_catalog.get_drive_config(username=username)
    refresh_token = str(token_data.get("refresh_token") or "").strip()
    if not refresh_token and target_slot != "additional" and existing_cfg.get("oauth_token"):
        try:
            prev_tok = json.loads(existing_cfg["oauth_token"])
            refresh_token = str(prev_tok.get("refresh_token") or "").strip()
        except Exception:
            pass

    authorized_user_info = {
        "token": token_data["access_token"],
        "refresh_token": refresh_token,
        "token_uri": _GOOGLE_OAUTH_TOKEN_URL,
        "client_id": resolved["client_id"],
        "client_secret": resolved["client_secret"],
        "scopes": [_GOOGLE_DRIVE_SCOPE],
    }

    drive_client = getattr(request.app.state, "drive_client", None)
    if target_slot == "additional":
        temp_cfg = {"auth_type": "oauth", "oauth_token": json.dumps(authorized_user_info)}
        acct = await drive_catalog.fetch_drive_account_details(
            temp_cfg, username=username, drive_service=drive_client
        )
        repo = getattr(request.app.state, "repository", None) or get_repository()
        await drive_accounts.upsert_drive_account(
            repo,
            username,
            {
                "auth_type": "oauth",
                "oauth_token": json.dumps(authorized_user_info),
                "drive_account": acct,
            },
        )
        return _oauth_html_page(
            "Google Drive Account Added",
            "Your additional Google Drive account is ready for Drive-to-Drive transfers.",
            success=True,
            post_payload={"type": "GDRIVE_OAUTH_SUCCESS", "target_slot": "additional"},
        )

    save_payload: Dict[str, Any] = {
        "auth_type": "oauth",
        "oauth_token": json.dumps(authorized_user_info),
    }
    if pending.get("folder_id"):
        save_payload["folder_id"] = pending["folder_id"]

    updated = await drive_catalog.save_drive_config(save_payload, username=username)
    await _reset_user_cloud_provider(request, username)

    acct = await drive_catalog.fetch_drive_account_details(
        updated, username=username, drive_service=drive_client
    )
    if acct:
        await drive_catalog.save_drive_config({"drive_account": acct}, username=username)

    return _oauth_html_page(
        "Google Drive Connected",
        "Your Google Drive is now linked to Cloud Cinema. This window will close automatically.",
        success=True,
        post_payload={"type": "GDRIVE_OAUTH_SUCCESS", "target_slot": "primary"},
    )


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


@router.get("/accounts")
async def list_connected_drive_accounts(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """List all Google Drive accounts linked by the current user for Drive-to-Drive transfers."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    accounts = await drive_accounts.list_drive_accounts(repo, current_user["username"], include_secrets=False)
    return {"accounts": accounts}


@router.delete("/accounts/{account_id}")
async def delete_connected_drive_account(
    account_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove a secondary Google Drive account for the current user."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        await drive_accounts.remove_drive_account(repo, current_user["username"], account_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"deleted": True, "account_id": account_id}


@router.get("/accounts/{account_id}/browse")
async def browse_connected_drive_account(
    account_id: str,
    request: Request,
    folder_id: str = Query("root"),
    search: str = Query(""),
    page_token: str = Query(""),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Browse folders and files on any connected Google Drive account."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        acct = await drive_accounts.get_drive_account(repo, current_user["username"], account_id)
        provider = drive_accounts.build_provider_for_account(acct)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    try:
        return await browse_drive_folder(
            provider,
            folder_id=folder_id,
            search=search,
            page_token=page_token,
        )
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
    try:
        acct = await drive_accounts.get_drive_account(repo, current_user["username"], account_id)
        provider = drive_accounts.build_provider_for_account(acct)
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
    try:
        src_acct = await drive_accounts.get_drive_account(repo, username, payload.source_account_id)
        dst_acct = await drive_accounts.get_drive_account(repo, username, payload.dest_account_id)
        src_provider = drive_accounts.build_provider_for_account(src_acct)
        dst_provider = drive_accounts.build_provider_for_account(dst_acct)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    src_mask = drive_accounts.mask_drive_account(src_acct)
    dst_mask = drive_accounts.mask_drive_account(dst_acct)
    mgr = _get_drive_transfer_manager(request)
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
