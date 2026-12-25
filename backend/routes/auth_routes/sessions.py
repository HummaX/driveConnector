"""Device login session endpoints and 6-digit web-code pairing routes."""

from datetime import datetime, timedelta
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials

try:
    from backend.auth import (
        _lookup_user_for_request,
        device_session_store,
        extract_client_ip,
        get_current_user,
        get_current_user_strict,
        rate_limiter,
        require_admin,
        web_code_store,
    )
except ImportError:
    from auth import (
        _lookup_user_for_request,
        device_session_store,
        extract_client_ip,
        get_current_user,
        get_current_user_strict,
        rate_limiter,
        require_admin,
        web_code_store,
    )

from .helpers import WebCodeVerifyRequest, _bearer_optional, _extract_caller_sid, _issue_session_cookies

router = APIRouter()


@router.get("/sessions")
async def list_my_device_sessions(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_optional),
) -> Dict[str, Any]:
    """List signed-in devices for the current user."""
    if str(current_user.get("role") or "").lower() == "admin":
        return {"sessions": []}
    caller_sid = _extract_caller_sid(request, credentials)
    items = await device_session_store.list_for_user(str(current_user["username"]))
    return {
        "sessions": [
            {**it, "is_current": bool(caller_sid and it["session_id"] == caller_sid)}
            for it in items
        ]
    }


@router.post("/sessions/revoke-others")
async def revoke_other_device_sessions(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_optional),
) -> Dict[str, Any]:
    """Sign out all other device sessions for the current user except this active device."""
    caller_sid = _extract_caller_sid(request, credentials)
    revoked_count = await device_session_store.revoke_others(str(current_user["username"]), caller_sid)
    return {"revoked_count": revoked_count}


@router.delete("/sessions/{session_id}")
async def revoke_device_session(
    session_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remotely sign out a single device session (owner or admin)."""
    doc = await device_session_store.get(session_id)
    if doc is not None:
        is_owner = str(doc.get("username") or "").lower() == str(current_user.get("username") or "").lower()
        if not is_owner and current_user.get("role") != "admin":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to sign out this device.")
    elif current_user.get("role") != "admin":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Device session not found.")
    revoked = await device_session_store.revoke(session_id)
    return {"revoked": revoked, "session_id": session_id}


@router.get("/admin/sessions")
async def admin_list_device_sessions(
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_optional),
) -> Dict[str, Any]:
    """List all active authenticated device sessions across all users."""
    caller_sid = _extract_caller_sid(request, credentials)
    items = [
        it for it in await device_session_store.list_all()
        if str(it.get("role") or "").lower() != "admin"
    ]
    return {
        "sessions": [
            {**it, "is_current": bool(caller_sid and it["session_id"] == caller_sid)}
            for it in items
        ]
    }


@router.post("/admin/sessions/cleanup")
async def admin_cleanup_device_sessions(
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Merge duplicate device login sessions per user+device into accumulated device rows."""
    removed = await device_session_store.consolidate_duplicates()
    remaining = await device_session_store.list_all()
    return {"removed_duplicates": removed, "remaining": len(remaining)}


@router.post("/web-code/generate")
async def generate_web_login_code(
    current_user: Dict[str, Any] = Depends(get_current_user_strict),
) -> Dict[str, Any]:
    """Generate a single-use 6-digit code in the mobile app to unlock a browser session."""
    username = str(current_user["username"])
    role = str(current_user.get("role") or "user")
    display_name = str(current_user.get("display_name") or username)
    ttl_seconds = 180
    code, ttl = await web_code_store.generate(
        {"username": username, "role": role, "display_name": display_name},
        ttl_seconds=ttl_seconds,
    )
    expires_at = (datetime.utcnow() + timedelta(seconds=ttl)).isoformat()
    return {
        "code": code,
        "expires_in": ttl,
        "expires_at": expires_at,
        "username": username,
        "role": role,
        "display_name": display_name,
    }


@router.post("/web-code/verify")
async def verify_web_login_code(
    payload: WebCodeVerifyRequest,
    request: Request,
    response: Response,
) -> Dict[str, Any]:
    """Exchange a valid 6-digit code from the mobile app for a web browser session."""
    client_ip = extract_client_ip(request)
    if not await rate_limiter.is_allowed_async(client_ip, bucket="webcode") or not await rate_limiter.is_allowed_async(
        "global", bucket="webcode_global"
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many code attempts. Please wait a few minutes.",
        )

    clean_code = "".join(ch for ch in str(payload.code or "") if ch.isdigit())
    if len(clean_code) != 6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please enter a 6-digit code from the Lumio app.",
        )

    entry = await web_code_store.consume(clean_code)
    if not entry or not entry.get("username"):
        await rate_limiter.record_attempt_async(client_ip, bucket="webcode")
        await rate_limiter.record_attempt_async("global", bucket="webcode_global")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired login code. Generate a fresh code in the app.",
        )

    username = str(entry["username"])
    user = await _lookup_user_for_request(request, username)
    if not user:
        await rate_limiter.record_attempt_async(client_ip, bucket="webcode")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account no longer exists.")
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been disabled by an administrator.",
        )

    await rate_limiter.reset_async(client_ip, bucket="webcode")
    role = str(user.get("role") or entry.get("role") or "user")
    display_name = str(user.get("display_name") or username)
    from backend.auth import resolve_user_permissions

    return await _issue_session_cookies(
        request,
        response,
        username,
        role,
        display_name,
        permissions=resolve_user_permissions(user),
    )
