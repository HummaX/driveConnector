"""Google OAuth 2.0 PKCE sign-in launch and token callback endpoints."""

import base64
import hashlib
import json
import secrets
import time
from typing import Any, Dict, Optional
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import HTMLResponse
import httpx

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

from .helpers import _dep, _reset_user_cloud_provider
from .oauth_helpers import (
    _GOOGLE_DRIVE_SCOPE,
    _GOOGLE_OAUTH_AUTH_URL,
    _GOOGLE_OAUTH_TOKEN_URL,
    _OAUTH_STATE_TTL_SECONDS,
    OAuthStartRequest,
    _oauth_html_page,
    _resolve_google_oauth_client,
)

router = APIRouter()
oauth_callback_router = APIRouter(prefix="/api/sync", tags=["sync"])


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
        oldest = sorted(states_map.items(), key=lambda kv: float(kv[1].get("created_at", 0)))
        for old_k, _ in oldest[: max(1, len(states_map) - 150)]:
            states_map.pop(old_k, None)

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
    query = urlencode({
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
    })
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
    httpx_mod = _dep("httpx", httpx)
    try:
        async with httpx_mod.AsyncClient(timeout=15.0, follow_redirects=True) as client:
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
    dc_mod = _dep("drive_catalog", drive_catalog)
    da_mod = _dep("drive_accounts", drive_accounts)

    existing_cfg = await dc_mod.get_drive_config(username=username)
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
        acct = await dc_mod.fetch_drive_account_details(temp_cfg, username=username, drive_service=drive_client)
        repo = getattr(request.app.state, "repository", None) or get_repository()
        await da_mod.upsert_drive_account(
            repo,
            username,
            {
                "auth_type": "oauth",
                "oauth_token": json.dumps(authorized_user_info),
                "drive_account": acct,
            },
        )
        await _reset_user_cloud_provider(request, username)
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

    updated = await dc_mod.save_drive_config(save_payload, username=username)
    await _reset_user_cloud_provider(request, username)

    acct = await dc_mod.fetch_drive_account_details(updated, username=username, drive_service=drive_client)
    if acct:
        await dc_mod.save_drive_config({"drive_account": acct}, username=username)

    return _oauth_html_page(
        "Google Drive Connected",
        "Your Google Drive is now linked to Lumio. This window will close automatically.",
        success=True,
        post_payload={"type": "GDRIVE_OAUTH_SUCCESS", "target_slot": "primary"},
    )
