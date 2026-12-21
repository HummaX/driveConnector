"""Core authentication endpoints: status, register, token, refresh, logout, me."""

import asyncio
from datetime import datetime
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials

try:
    from backend.auth import (
        decode_access_token,
        decode_refresh_token,
        device_session_store,
        extract_client_ip,
        get_current_user,
        get_current_user_strict,
        hash_password,
        password_needs_rehash,
        rate_limiter,
        refresh_token_store,
        verify_password,
    )
    from backend.config import settings
    from backend.database import get_repository
    from backend.permissions import resolve_user_permissions
except ImportError:
    from auth import (
        decode_access_token,
        decode_refresh_token,
        device_session_store,
        extract_client_ip,
        get_current_user,
        get_current_user_strict,
        hash_password,
        password_needs_rehash,
        rate_limiter,
        refresh_token_store,
        verify_password,
    )
    from config import settings
    from database import get_repository
    from permissions import resolve_user_permissions

from .helpers import (
    _USERNAME_RE,
    UserRegister,
    _bearer_optional,
    _get_auth_policy,
    _issue_session_cookies,
)

router = APIRouter()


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
    """Create a new personal user account (disabled by default unless ALLOW_PUBLIC_REGISTRATION=true)."""
    app_state = getattr(getattr(request, "app", None), "state", None)
    cur_settings = getattr(app_state, "settings", settings) if app_state else settings
    if not getattr(cur_settings, "ALLOW_PUBLIC_REGISTRATION", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Public registration is disabled. Ask an administrator to create your account.",
        )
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

    return await _issue_session_cookies(
        request,
        response,
        actual_username,
        user_role,
        display_name,
        permissions=resolve_user_permissions(user),
    )


@router.post("/refresh")
async def refresh_session(request: Request, response: Response) -> Dict[str, Any]:
    """Rotate HttpOnly refresh token cookie and issue a fresh short-lived access token."""
    raw_refresh = request.cookies.get("refresh_token")
    if not raw_refresh:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token missing")
    payload = decode_refresh_token(raw_refresh)
    jti = str(payload.get("jti") or "")
    username = str(payload.get("sub") or "")
    sid = str(payload.get("sid") or "") or None
    if sid and await device_session_store.is_revoked(sid):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="This device session has been signed out")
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
        request,
        response,
        username,
        role,
        display_name,
        existing_session_id=sid,
        is_refresh=True,
        permissions=resolve_user_permissions(user),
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
    raw_access = (
        auth_hdr.split(" ", 1)[1].strip()
        if auth_hdr.lower().startswith("bearer ")
        else request.cookies.get("access_token")
    )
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
        "permissions": resolve_user_permissions(current_user),
        "created_at": current_user.get("created_at"),
    }
