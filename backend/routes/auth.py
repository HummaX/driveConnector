"""Authentication, session management, rotating refresh tokens, and Argon2id upgrade routes."""

import asyncio
from datetime import datetime, timedelta
import re
from typing import Any, Dict, List, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

try:
    from backend.auth import (
        _lookup_user_for_request,
        create_access_token,
        create_refresh_token,
        decode_access_token,
        decode_refresh_token,
        detect_device_info,
        device_session_store,
        extract_client_ip,
        extract_device_id,
        generate_csrf_token,
        get_current_user,
        get_current_user_strict,
        hash_password,
        password_needs_rehash,
        rate_limiter,
        refresh_token_store,
        require_admin,
        verify_password,
        web_code_store,
    )
    from backend.config import settings
    from backend.database import get_repository
except ImportError:
    from auth import (
        _lookup_user_for_request,
        create_access_token,
        create_refresh_token,
        decode_access_token,
        decode_refresh_token,
        detect_device_info,
        device_session_store,
        extract_client_ip,
        extract_device_id,
        generate_csrf_token,
        get_current_user,
        get_current_user_strict,
        hash_password,
        password_needs_rehash,
        rate_limiter,
        refresh_token_store,
        require_admin,
        verify_password,
        web_code_store,
    )
    from config import settings
    from database import get_repository

router = APIRouter(prefix="/api/auth", tags=["auth"])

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


class AdminUpdateUserRequest(BaseModel):
    role: Optional[str] = None
    display_name: Optional[str] = None
    password: Optional[str] = None
    disabled: Optional[bool] = None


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


async def _issue_session_cookies(
    request: Request,
    response: Response,
    username: str,
    role: str,
    display_name: str,
    existing_session_id: Optional[str] = None,
    is_refresh: bool = False,
) -> Dict[str, Any]:
    app_state = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_state, "settings", settings) if app_state else settings
    is_secure = _is_https_request(request)

    device_label, platform = detect_device_info(request)
    client_ip = extract_client_ip(request)
    raw_device_id = extract_device_id(request)
    device_id = raw_device_id or uuid.uuid4().hex[:24]

    session_id = existing_session_id or ""
    if not session_id:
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

    expires_in = current_settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    access_token = create_access_token(data={"sub": username, "role": role, "sid": session_id})
    refresh_token, jti, refresh_ttl = create_refresh_token(username, role, session_id=session_id)
    await refresh_token_store.issue(jti, username, refresh_ttl)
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
        "session_id": session_id,
    }


@router.get("/status")
async def get_auth_status(request: Request) -> Dict[str, Any]:
    """Return whether user login and/or 6-digit mobile app code gate are required."""
    app_state = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_state, "settings", settings) if app_state else settings
    policy = await _get_auth_policy(request)
    payload: Dict[str, Any] = {
        "auth_required": not bool(getattr(current_settings, "DISABLE_AUTH", False)),
    }
    if policy.get("web_code_required"):
        payload["web_code_required"] = True
    return payload


@router.post("/register")
async def register_user(
    payload: UserRegister,
    request: Request,
    response: Response,
) -> Dict[str, Any]:
    """Create a new personal user account and issue a rotating session."""
    client_ip = extract_client_ip(request)
    if not await rate_limiter.is_allowed_async(client_ip):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many attempts. Please try again later.",
        )

    username = (payload.username or "").strip().lower()
    if not _USERNAME_RE.match(username):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username must be 3-32 characters (letters, numbers, ., _, -).",
        )
    password = payload.password or ""
    if len(password) < 6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password must be at least 6 characters long.",
        )

    display_name = (payload.display_name or "").strip()[:64] or username
    repo = getattr(request.app.state, "repository", None) or get_repository()
    existing = await repo.get_user_by_username(username)
    if existing:
        await rate_limiter.record_attempt_async(client_ip)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with that username already exists.",
        )

    user_doc = {
        "username": username,
        "display_name": display_name,
        "password_hash": await asyncio.to_thread(hash_password, password),
        "role": "user",
        "created_at": datetime.utcnow().isoformat(),
    }
    await repo.save_user(user_doc)
    await rate_limiter.reset_async(client_ip)
    return await _issue_session_cookies(request, response, username, "user", display_name)


@router.post("/token")
async def login_for_access_token(
    request: Request,
    response: Response,
) -> Dict[str, Any]:
    """Authenticate credentials and issue JWT access + rotating refresh token cookies."""
    client_ip = extract_client_ip(request)

    if not await rate_limiter.is_allowed_async(client_ip):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please try again later.",
        )

    username = None
    password = None

    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        try:
            body = await request.json()
            username = body.get("username")
            password = body.get("password")
        except Exception:
            pass
    else:
        try:
            form = await request.form()
            username = form.get("username")
            password = form.get("password")
        except Exception:
            try:
                body = await request.json()
                username = body.get("username")
                password = body.get("password")
            except Exception:
                pass

    if not username or not password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username and password are required.",
        )

    repo = getattr(request.app.state, "repository", None) or get_repository()
    clean_username = str(username).strip()
    user = await repo.get_user_by_username(clean_username)
    if not user and clean_username.lower() != clean_username:
        user = await repo.get_user_by_username(clean_username.lower())

    stored_hash = user.get("password_hash", "") if user else ""
    password_ok = bool(user) and await asyncio.to_thread(verify_password, password, stored_hash)
    if not user or not password_ok:
        await rate_limiter.record_attempt_async(client_ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been disabled by an administrator.",
        )

    await rate_limiter.reset_async(client_ip)

    # Transparently upgrade legacy bcrypt hashes to Argon2id on login
    if password_needs_rehash(stored_hash):
        try:
            upgraded = dict(user)
            upgraded["password_hash"] = await asyncio.to_thread(hash_password, password)
            await repo.save_user(upgraded)
        except Exception:
            pass

    actual_username = user.get("username") or clean_username
    user_role = user.get("role", "user")
    display_name = user.get("display_name") or actual_username

    return await _issue_session_cookies(request, response, actual_username, user_role, display_name)


@router.post("/refresh")
async def refresh_session(request: Request, response: Response) -> Dict[str, Any]:
    """Rotate HttpOnly refresh token cookie and issue a fresh short-lived access token."""
    raw_refresh = request.cookies.get("refresh_token")
    if not raw_refresh:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token missing",
        )
    payload = decode_refresh_token(raw_refresh)
    jti = str(payload.get("jti") or "")
    username = str(payload.get("sub") or "")
    sid = str(payload.get("sid") or "") or None
    if sid and await device_session_store.is_revoked(sid):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This device session has been signed out",
        )
    if not await refresh_token_store.consume(jti):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token was already used or revoked",
        )

    repo = getattr(request.app.state, "repository", None) or get_repository()
    user = await repo.get_user_by_username(username)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been disabled by an administrator.",
        )

    role = user.get("role", "user")
    display_name = user.get("display_name") or username
    return await _issue_session_cookies(
        request, response, username, role, display_name, existing_session_id=sid, is_refresh=True
    )


@router.post("/logout")
async def logout_user(request: Request, response: Response) -> Dict[str, Any]:
    """Revoke refresh token, remove current device session, clear session cookies, and sign out."""
    raw_refresh = request.cookies.get("refresh_token")
    if raw_refresh:
        try:
            payload = decode_refresh_token(raw_refresh)
            await refresh_token_store.revoke(str(payload.get("jti") or ""))
            if payload.get("sid"):
                await device_session_store.revoke(str(payload["sid"]))
        except Exception:
            pass
    auth_hdr = request.headers.get("authorization") or ""
    raw_access = auth_hdr.split(" ", 1)[1].strip() if auth_hdr.lower().startswith("bearer ") else request.cookies.get("access_token")
    if raw_access:
        try:
            acc_payload = decode_access_token(raw_access)
            if acc_payload.get("sid"):
                await device_session_store.revoke(str(acc_payload["sid"]))
        except Exception:
            pass
    response.delete_cookie("access_token")
    response.delete_cookie("refresh_token", path="/api/auth")
    response.delete_cookie("csrf_token")
    return {"logged_out": True}


def _extract_caller_sid(request: Request, credentials: Optional[HTTPAuthorizationCredentials]) -> str:
    raw = credentials.credentials if credentials else request.cookies.get("access_token")
    if not raw:
        return ""
    try:
        return str(decode_access_token(raw).get("sid") or "")
    except Exception:
        return ""


@router.get("/sessions")
async def list_my_device_sessions(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_optional),
) -> Dict[str, Any]:
    """List signed-in devices for the current user."""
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
    items = await device_session_store.list_all()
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


@router.get("/me")
async def read_users_me(
    request: Request,
    strict: bool = False,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_optional),
) -> Dict[str, Any]:
    """Retrieve profile and role information for currently authenticated user."""
    if strict:
        current_user = await get_current_user_strict(request, credentials)
    else:
        current_user = await get_current_user(request, credentials)
    return {
        "username": current_user["username"],
        "role": current_user.get("role", "user"),
        "display_name": current_user.get("display_name") or current_user["username"],
        "created_at": current_user.get("created_at"),
    }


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
    if not await rate_limiter.is_allowed_async(client_ip, bucket="webcode"):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many code attempts. Please wait a few minutes.",
        )

    clean_code = "".join(ch for ch in str(payload.code or "") if ch.isdigit())
    if len(clean_code) != 6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please enter a 6-digit code from the Cloud Cinema app.",
        )

    entry = await web_code_store.consume(clean_code)
    if not entry or not entry.get("username"):
        await rate_limiter.record_attempt_async(client_ip, bucket="webcode")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired login code. Generate a fresh code in the app.",
        )

    username = str(entry["username"])
    user = await _lookup_user_for_request(request, username)
    if not user:
        await rate_limiter.record_attempt_async(client_ip, bucket="webcode")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account no longer exists.",
        )
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been disabled by an administrator.",
        )

    await rate_limiter.reset_async(client_ip, bucket="webcode")
    role = str(user.get("role") or entry.get("role") or "user")
    display_name = str(user.get("display_name") or username)
    return await _issue_session_cookies(request, response, username, role, display_name)


@router.get("/admin/users")
async def admin_list_users(
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """List all users, their roles, media counts, and global web-code gate policy."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    users = await repo.list_users()
    media_counts: Dict[str, int] = {}
    try:
        try:
            items, _ = await repo.list_videos(skip=0, limit=5000, include_hidden=True)
        except TypeError:
            items, _ = await repo.list_videos(skip=0, limit=5000)
        for item in items:
            owner = str(item.get("owner_username") or "")
            if owner:
                media_counts[owner] = media_counts.get(owner, 0) + 1
    except Exception:
        pass
    policy = await _get_auth_policy(request, repo=repo)
    return {
        "users": [
            _serialize_user_summary(u, video_count=media_counts.get(str(u.get("username") or ""), 0))
            for u in users
        ],
        "policy": policy,
    }


@router.post("/admin/users")
async def admin_create_user(
    payload: AdminCreateUserRequest,
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Create a user account with an assigned role from the admin console."""
    username = (payload.username or "").strip().lower()
    if not _USERNAME_RE.match(username):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username must be 3-32 characters (letters, numbers, ., _, -).",
        )
    password = payload.password or ""
    if len(password) < 6:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password must be at least 6 characters long.",
        )
    role = _normalize_role(payload.role)
    display_name = (payload.display_name or "").strip()[:64] or username

    repo = getattr(request.app.state, "repository", None) or get_repository()
    existing = await repo.get_user_by_username(username)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with that username already exists.",
        )

    doc = {
        "username": username,
        "display_name": display_name,
        "password_hash": await asyncio.to_thread(hash_password, password),
        "role": role,
        "disabled": False,
        "created_at": datetime.utcnow().isoformat(),
    }
    saved = await repo.save_user(doc)
    return _serialize_user_summary(saved, video_count=0)


@router.patch("/admin/users/{username}")
async def admin_update_user(
    username: str,
    payload: AdminUpdateUserRequest,
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Update a user's role, display name, password, or active/disabled state."""
    clean_username = username.strip().lower()
    repo = getattr(request.app.state, "repository", None) or get_repository()
    target = await repo.get_user_by_username(clean_username)
    if not target:
        target = await repo.get_user_by_username(username.strip())
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    updated = dict(target)
    should_revoke_sessions = False
    if payload.role is not None:
        updated["role"] = _normalize_role(payload.role)
    if payload.display_name is not None:
        updated["display_name"] = payload.display_name.strip()[:64] or updated["username"]
    if payload.password is not None and payload.password != "":
        if len(payload.password) < 6:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Password must be at least 6 characters long.",
            )
        updated["password_hash"] = await asyncio.to_thread(hash_password, payload.password)
        should_revoke_sessions = True
    if payload.disabled is not None:
        updated["disabled"] = bool(payload.disabled)

    # Protect against locking out the last active admin
    was_active_admin = target.get("role") == "admin" and not target.get("disabled")
    will_be_active_admin = updated.get("role") == "admin" and not updated.get("disabled")
    if was_active_admin and not will_be_active_admin:
        all_users = await repo.list_users()
        other_active_admins = [
            u
            for u in all_users
            if u.get("username") != target.get("username")
            and u.get("role") == "admin"
            and not u.get("disabled")
        ]
        if not other_active_admins:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot demote or disable the last active administrator.",
            )

    saved = await repo.save_user(updated)
    if should_revoke_sessions:
        try:
            await device_session_store.revoke_all_for_user(str(target["username"]))
        except Exception:
            pass
    return _serialize_user_summary(saved)


@router.delete("/admin/users/{username}")
async def admin_delete_user(
    username: str,
    request: Request,
    admin_user: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Delete a user account (guards against self-deletion or removing last active admin)."""
    target_name = username.strip()
    repo = getattr(request.app.state, "repository", None) or get_repository()
    target = await repo.get_user_by_username(target_name)
    if not target and target_name.lower() != target_name:
        target_name = target_name.lower()
        target = await repo.get_user_by_username(target_name)
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if target.get("username") == admin_user.get("username"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot delete your own active administrator account.",
        )

    if target.get("role") == "admin" and not target.get("disabled"):
        all_users = await repo.list_users()
        other_active_admins = [
            u
            for u in all_users
            if u.get("username") != target.get("username")
            and u.get("role") == "admin"
            and not u.get("disabled")
        ]
        if not other_active_admins:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot delete the last active administrator.",
            )

    deleted = await repo.delete_user(str(target["username"]))
    if deleted:
        try:
            await device_session_store.revoke_all_for_user(str(target["username"]))
        except Exception:
            pass
    return {"deleted": deleted, "username": target["username"]}


@router.post("/admin/policy")
async def admin_update_auth_policy(
    payload: AdminAuthPolicyRequest,
    request: Request,
    _admin: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Toggle global authentication/web-code gate policy from the admin console."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    saved = await repo.save_setting(
        "auth_policy",
        {"web_code_required": bool(payload.web_code_required)},
    )
    return {"web_code_required": bool(saved.get("web_code_required", False))}
