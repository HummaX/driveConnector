"""Google OAuth 2.0 Web Client credential status & admin storage routes."""

import json
import os
from pathlib import Path
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException, Request, status

try:
    from backend.auth import require_admin
    from backend.config import settings
    from backend.database import get_repository
except ImportError:
    from auth import require_admin
    from config import settings
    from database import get_repository

from .oauth_helpers import (
    OAuthClientConfigRequest,
    _build_default_redirect_uri,
    _mask_client_id,
    _parse_oauth_client_payload,
    _resolve_google_oauth_client,
)

router = APIRouter()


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
    record = {"client_id": cid, "client_secret": csec, "redirect_uri": custom_redir}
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
