"""OAuth 2.0 Web Client resolution, HTML callback rendering, and parsing helpers."""

import html
import json
from pathlib import Path
import secrets
from typing import Any, Dict, Optional, Tuple

from fastapi import Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

try:
    from backend.config import settings
    from backend.database import get_repository
except ImportError:
    from config import settings
    from database import get_repository

_GOOGLE_OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
_GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token"
_GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive"
_OAUTH_STATE_TTL_SECONDS = 600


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
    host = (request.headers.get("X-Forwarded-Host") or request.headers.get("Host") or "").split(",", 1)[0].strip()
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
                    "redirect_uri": _build_default_redirect_uri(request, str(saved.get("redirect_uri") or env_redir)),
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
            if isinstance(raw, dict) and (
                "web" in raw or "installed" in raw or ("client_id" in raw and "client_secret" in raw)
            ):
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
    payload_json = (
        json.dumps(post_payload)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )
    script_nonce = secrets.token_urlsafe(16)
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
  <script nonce="{script_nonce}">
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
    return HTMLResponse(
        content=content,
        status_code=status_code,
        headers={
            "Content-Security-Policy": f"default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-{script_nonce}'; base-uri 'none'",
        },
    )
