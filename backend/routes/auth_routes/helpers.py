"""Auth schemas, cookie/session issuance, role normalization, and policy helpers."""

import re
from typing import Any, Dict, Optional
import uuid

from fastapi import HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

try:
    from backend.auth import (
        create_access_token,
        create_refresh_token,
        decode_access_token,
        detect_device_info,
        device_session_store,
        extract_client_ip,
        extract_device_id,
        generate_csrf_token,
        refresh_token_store,
    )
    from backend.config import settings
    from backend.database import get_repository
    from backend.permissions import resolve_user_permissions, sanitize_permissions
except ImportError:
    from auth import (
        create_access_token,
        create_refresh_token,
        decode_access_token,
        detect_device_info,
        device_session_store,
        extract_client_ip,
        extract_device_id,
        generate_csrf_token,
        refresh_token_store,
    )
    from config import settings
    from database import get_repository
    from permissions import resolve_user_permissions, sanitize_permissions

_USERNAME_RE = re.compile(r"^[a-z0-9_.-]{3,32}$")
VALID_ROLES = {"admin", "member", "user", "viewer"}
_bearer_optional = HTTPBearer(auto_error=False)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class UserRegister(BaseModel):
    username: str
    password: str
    display_name: Optional[str] = None


class WebCodeVerifyRequest(BaseModel):
    code: str


class AdminCreateUserRequest(BaseModel):
    username: str
    password: str
    display_name: Optional[str] = None
    role: str = "member"
    permissions: Optional[Dict[str, bool]] = None


class AdminUpdateUserRequest(BaseModel):
    role: Optional[str] = None
    display_name: Optional[str] = None
    password: Optional[str] = None
    disabled: Optional[bool] = None
    permissions: Optional[Dict[str, bool]] = None


class AdminAuthPolicyRequest(BaseModel):
    web_code_required: bool


def _normalize_role(raw_role: Optional[str]) -> str:
    role = (raw_role or "member").strip().lower()
    if role not in VALID_ROLES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Role must be one of: admin, member, user, viewer.",
        )
    return role


def _serialize_user_summary(user: Dict[str, Any], video_count: int = 0) -> Dict[str, Any]:
    created_at = user.get("created_at")
    if hasattr(created_at, "isoformat"):
        created_at = created_at.isoformat()
    return {
        "username": user.get("username", ""),
        "display_name": user.get("display_name") or user.get("username", ""),
        "role": user.get("role") or "user",
        "permissions": resolve_user_permissions(user),
        "disabled": bool(user.get("disabled", False)),
        "created_at": created_at,
        "video_count": video_count,
    }


async def _get_auth_policy(request: Request, repo: Any = None) -> Dict[str, Any]:
    app_state = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_state, "settings", settings) if app_state else settings
    default_code_req = bool(getattr(current_settings, "REQUIRE_WEB_CODE", False))
    r = repo or (getattr(app_state, "repository", None) if app_state else None) or get_repository()
    try:
        stored = await r.get_setting("auth_policy")
    except Exception:
        stored = None
    if isinstance(stored, dict) and "web_code_required" in stored:
        return {"web_code_required": bool(stored["web_code_required"])}
    return {"web_code_required": default_code_req}


def _is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme or "http"
    return proto.split(",")[0].strip().lower() == "https"


def _extract_caller_sid(request: Request, credentials: Optional[HTTPAuthorizationCredentials]) -> str:
    raw = credentials.credentials if credentials else request.cookies.get("access_token")
    if not raw:
        return ""
    try:
        return str(decode_access_token(raw).get("sid") or "")
    except Exception:
        return ""


async def _issue_session_cookies(
    request: Request,
    response: Response,
    username: str,
    role: str,
    display_name: str,
    existing_session_id: Optional[str] = None,
    is_refresh: bool = False,
    permissions: Optional[Dict[str, bool]] = None,
) -> Dict[str, Any]:
    app_state = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_state, "settings", settings) if app_state else settings
    is_secure = _is_https_request(request)

    is_admin_role = str(role or "").strip().lower() == "admin"
    raw_device_id = extract_device_id(request)
    device_id = raw_device_id or uuid.uuid4().hex[:24]

    session_id = existing_session_id or ""
    if not session_id:
        if not is_admin_role:
            device_label, platform = detect_device_info(request)
            matched = await device_session_store.find_matching_session(
                username,
                device_id=raw_device_id,
                platform=platform,
                device_label=device_label,
            )
            if matched:
                session_id = str(matched["session_id"])
                if not raw_device_id and matched.get("device_id"):
                    device_id = str(matched["device_id"])
            else:
                session_id = uuid.uuid4().hex[:24]
        else:
            session_id = uuid.uuid4().hex[:24]

    expires_in = current_settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    access_token = create_access_token(data={"sub": username, "role": role, "sid": session_id})
    refresh_token, jti, refresh_ttl = create_refresh_token(username, role, session_id=session_id)
    await refresh_token_store.issue(jti, username, refresh_ttl)
    if not is_admin_role:
        device_label, platform = detect_device_info(request)
        client_ip = extract_client_ip(request)
    else:
        # Track admin session ID for instant revocation without logging IP or device identifiers
        device_label, platform, client_ip = "Admin Session", "admin", ""
    await device_session_store.register(
        session_id=session_id,
        username=username,
        role=role,
        device_label=device_label,
        platform=platform,
        ip=client_ip,
        refresh_jti=jti,
        ttl_seconds=refresh_ttl,
        device_id=device_id,
        increment_login=not is_refresh,
    )

    csrf_token = generate_csrf_token()
    response.set_cookie(
        key="dc_device_id",
        value=device_id,
        max_age=365 * 86400,
        httponly=True,
        secure=is_secure,
        samesite="lax",
    )
    response.set_cookie(
        key="access_token",
        value=access_token,
        max_age=expires_in,
        httponly=True,
        secure=is_secure,
        samesite="lax",
    )
    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        max_age=refresh_ttl,
        httponly=True,
        secure=is_secure,
        samesite="lax",
        path="/api/auth",
    )
    response.set_cookie(
        key="csrf_token",
        value=csrf_token,
        max_age=refresh_ttl,
        httponly=False,
        secure=is_secure,
        samesite="lax",
    )
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "username": username,
        "role": role,
        "display_name": display_name,
        "permissions": sanitize_permissions(permissions, role=role),
        "session_id": session_id,
    }
