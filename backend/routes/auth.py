"""Authentication, session management, rotating refresh tokens, and Argon2id upgrade routes."""

from datetime import datetime
import re
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel

try:
    from backend.auth import (
        create_access_token,
        create_refresh_token,
        decode_refresh_token,
        generate_csrf_token,
        get_current_user,
        hash_password,
        password_needs_rehash,
        rate_limiter,
        refresh_token_store,
        verify_password,
    )
    from backend.config import settings
    from backend.database import get_repository
except ImportError:
    from auth import (
        create_access_token,
        create_refresh_token,
        decode_refresh_token,
        generate_csrf_token,
        get_current_user,
        hash_password,
        password_needs_rehash,
        rate_limiter,
        refresh_token_store,
        verify_password,
    )
    from config import settings
    from database import get_repository

router = APIRouter(prefix="/api/auth", tags=["auth"])

_USERNAME_RE = re.compile(r"^[a-z0-9_.-]{3,32}$")


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class UserRegister(BaseModel):
    username: str
    password: str
    display_name: Optional[str] = None


def _is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme or "http"
    return proto.split(",")[0].strip().lower() == "https"


async def _issue_session_cookies(
    request: Request,
    response: Response,
    username: str,
    role: str,
    display_name: str,
) -> Dict[str, Any]:
    app_state = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_state, "settings", settings) if app_state else settings
    is_secure = _is_https_request(request)

    expires_in = current_settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    access_token = create_access_token(data={"sub": username, "role": role})
    refresh_token, jti, refresh_ttl = create_refresh_token(username, role)
    await refresh_token_store.issue(jti, username, refresh_ttl)

    csrf_token = generate_csrf_token()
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
    }


@router.get("/status")
async def get_auth_status(request: Request) -> Dict[str, Any]:
    """Return whether user login is required on this server."""
    app_state = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_state, "settings", settings) if app_state else settings
    return {"auth_required": not bool(getattr(current_settings, "DISABLE_AUTH", False))}


@router.post("/register")
async def register_user(
    payload: UserRegister,
    request: Request,
    response: Response,
) -> Dict[str, Any]:
    """Create a new personal user account and issue a rotating session."""
    client_ip = request.client.host if request.client else "unknown"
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
        "password_hash": hash_password(password),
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
    client_ip = request.client.host if request.client else "unknown"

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
    if not user or not verify_password(password, stored_hash):
        await rate_limiter.record_attempt_async(client_ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    await rate_limiter.reset_async(client_ip)

    # Transparently upgrade legacy bcrypt hashes to Argon2id on login
    if password_needs_rehash(stored_hash):
        try:
            upgraded = dict(user)
            upgraded["password_hash"] = hash_password(password)
            await repo.save_user(upgraded)
        except Exception:
            pass

    actual_username = user.get("username") or clean_username
    user_role = user.get("role", "admin")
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
    if not await refresh_token_store.consume(jti):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token was already used or revoked",
        )

    repo = getattr(request.app.state, "repository", None) or get_repository()
    user = await repo.get_user_by_username(username)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")

    role = user.get("role", "user")
    display_name = user.get("display_name") or username
    return await _issue_session_cookies(request, response, username, role, display_name)


@router.post("/logout")
async def logout_user(request: Request, response: Response) -> Dict[str, Any]:
    """Revoke refresh token, clear session cookies, and sign out."""
    raw_refresh = request.cookies.get("refresh_token")
    if raw_refresh:
        try:
            payload = decode_refresh_token(raw_refresh)
            await refresh_token_store.revoke(str(payload.get("jti") or ""))
        except Exception:
            pass
    response.delete_cookie("access_token")
    response.delete_cookie("refresh_token", path="/api/auth")
    response.delete_cookie("csrf_token")
    return {"logged_out": True}


@router.get("/me")
async def read_users_me(
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Retrieve profile and role information for currently authenticated user."""
    return {
        "username": current_user["username"],
        "role": current_user.get("role", "admin"),
        "display_name": current_user.get("display_name") or current_user["username"],
        "created_at": current_user.get("created_at"),
    }
