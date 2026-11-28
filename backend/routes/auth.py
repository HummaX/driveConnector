"""Authentication and session management routes."""

from datetime import datetime
import re
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel

try:
    from backend.auth import (
        UserLogin,
        create_access_token,
        get_current_user,
        hash_password,
        rate_limiter,
        verify_password,
    )
    from backend.config import settings
    from backend.database import get_repository
except ImportError:
    from auth import (
        UserLogin,
        create_access_token,
        get_current_user,
        hash_password,
        rate_limiter,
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
    """Create a new personal user account and issue a session token."""
    client_ip = request.client.host if request.client else "unknown"
    if not rate_limiter.is_allowed(client_ip):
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
        rate_limiter.record_attempt(client_ip)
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
    rate_limiter.reset(client_ip)

    app_state = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_state, "settings", settings) if app_state else settings
    expires_in = current_settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    access_token = create_access_token(data={"sub": username, "role": "user"})
    response.set_cookie(
        key="access_token",
        value=access_token,
        max_age=expires_in,
        httponly=True,
        samesite="lax",
    )
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "username": username,
        "role": "user",
        "display_name": display_name,
    }


@router.post("/token")
async def login_for_access_token(
    request: Request,
    response: Response,
) -> Dict[str, Any]:
    """Authenticate credentials and issue JWT access token."""
    client_ip = request.client.host if request.client else "unknown"

    if not rate_limiter.is_allowed(client_ip):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please try again later.",
        )

    # Extract credentials from JSON or Form body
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

    if not user or not verify_password(password, user.get("password_hash", "")):
        rate_limiter.record_attempt(client_ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    rate_limiter.reset(client_ip)

    actual_username = user.get("username") or clean_username
    user_role = user.get("role", "admin")
    display_name = user.get("display_name") or actual_username

    expires_in = settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    access_token = create_access_token(
        data={"sub": actual_username, "role": user_role}
    )

    # Set HTTP-only cookie for media streaming players
    response.set_cookie(
        key="access_token",
        value=access_token,
        max_age=expires_in,
        httponly=True,
        samesite="lax",
    )

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": expires_in,
        "username": actual_username,
        "role": user_role,
        "display_name": display_name,
    }


@router.post("/logout")
async def logout_user(response: Response) -> Dict[str, Any]:
    """Clear the authentication cookie and sign out."""
    response.delete_cookie("access_token")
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
