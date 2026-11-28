"""Authentication, JWT token lifecycle, and password hashing for driveConnector."""

from collections import defaultdict
from datetime import datetime, timedelta
import os
import time
from typing import Any, Dict, List, Optional

import bcrypt
from fastapi import Depends, HTTPException, Query, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from pydantic import BaseModel

try:
    from config import settings
except ImportError:
    from backend.config import settings

try:
    from database import get_db
except ImportError:
    from backend.database import get_db

security = HTTPBearer(auto_error=False)


class UserLogin(BaseModel):
    username: str
    password: str


class UserResponse(BaseModel):
    username: str
    role: str
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class LoginRateLimiter:
    """Sliding-window IP rate limiter against brute-force attacks."""

    def __init__(self, max_attempts: int = 10, window_seconds: int = 300):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._attempts: Dict[str, List[float]] = defaultdict(list)

    def is_allowed(self, client_ip: str) -> bool:
        now = time.time()
        window_start = now - self.window_seconds
        # Clean older entries
        self._attempts[client_ip] = [t for t in self._attempts[client_ip] if t > window_start]
        return len(self._attempts[client_ip]) < self.max_attempts

    def record_attempt(self, client_ip: str):
        self._attempts[client_ip].append(time.time())

    def reset(self, client_ip: str):
        if client_ip in self._attempts:
            del self._attempts[client_ip]


rate_limiter = LoginRateLimiter()


def hash_password(password: str) -> str:
    """Hash plain password using bcrypt."""
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a password without allowing malformed stored hashes to crash login."""
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except (ValueError, TypeError, AttributeError):
        return False


def create_access_token(data: Dict[str, Any], expires_delta: Optional[timedelta] = None) -> str:
    """Create a signed JWT access token."""
    to_encode = data.copy()
    expire = datetime.utcnow() + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "iat": datetime.utcnow()})
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def decode_access_token(token: str) -> Dict[str, Any]:
    """Decode and validate a signed JWT token."""
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        return payload
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )


async def get_user_by_username(username: str) -> Optional[Dict[str, Any]]:
    """Look up an existing user; a database failure must never authenticate anyone."""
    try:
        col = get_db()["users"]
        return await col.find_one({"username": username})
    except HTTPException:
        raise
    except Exception as exc:
        if "Database not initialized" in str(exc):
            try:
                from backend.database import get_repository
                repo = get_repository()
                return await repo.get_user_by_username(username)
            except Exception:
                pass
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is temporarily unavailable",
        ) from exc


async def init_admin_user():
    """Seed an administrator only for an empty, explicitly configured installation.

    Existing account documents and password hashes are never changed. In particular,
    a temporarily missing configured username must not create a second privileged
    account in a database that already contains users.
    """
    col = get_db()["users"]
    admin = await col.find_one({"username": settings.ADMIN_USERNAME})
    if admin:
        return
    if await col.find_one({}):
        return

    explicit_fields = getattr(settings, "model_fields_set", set())
    password_is_configured = (
        "ADMIN_DEFAULT_PASSWORD" in os.environ or "ADMIN_DEFAULT_PASSWORD" in explicit_fields
    )
    if not password_is_configured or not settings.ADMIN_DEFAULT_PASSWORD:
        raise RuntimeError(
            "An initial administrator password must be configured privately for a new database."
        )
    hashed = hash_password(settings.ADMIN_DEFAULT_PASSWORD)
    await col.insert_one(
        {
            "username": settings.ADMIN_USERNAME,
            "password_hash": hashed,
            "role": "admin",
            "created_at": datetime.utcnow(),
        }
    )


async def _lookup_user_for_request(request: Request, username: str) -> Optional[Dict[str, Any]]:
    """Resolve user from request.app.state.repository when available, else DB/global repo."""
    app_state = getattr(getattr(request, "app", None), "state", None)
    repo = getattr(app_state, "repository", None) if app_state else None
    if repo is not None:
        user = await repo.get_user_by_username(username)
        if user:
            return user
    return await get_user_by_username(username)


async def get_current_user(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Dict[str, Any]:
    """Enforce authentication via Bearer header or httponly cookie (or bypass if DISABLE_AUTH)."""
    app_settings = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_settings, "settings", settings) if app_settings else settings

    raw_token = credentials.credentials if credentials else request.cookies.get("access_token")
    if getattr(current_settings, "DISABLE_AUTH", False) and not raw_token:
        return {"username": current_settings.ADMIN_USERNAME, "role": "admin"}
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_access_token(raw_token)
    username = payload.get("sub")
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject"
        )

    user = await _lookup_user_for_request(request, username)
    if not user:
        if getattr(current_settings, "DISABLE_AUTH", False):
            return {"username": username, "role": "admin"}
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="User no longer exists"
        )
    return user


async def require_admin(
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Ensure the authenticated user has the admin role."""
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required",
        )
    return current_user


async def get_current_user_flexible(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    token: Optional[str] = Query(None),
) -> Dict[str, Any]:
    """Flexible auth for video streams and media assets."""
    raw_token = None
    if credentials:
        raw_token = credentials.credentials
    elif token:
        raw_token = token
    elif "access_token" in request.cookies:
        raw_token = request.cookies["access_token"]

    app_settings = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_settings, "settings", settings) if app_settings else settings

    if not raw_token:
        if getattr(current_settings, "DISABLE_AUTH", False):
            return {"username": current_settings.ADMIN_USERNAME, "role": "admin"}
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to stream or access media",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(raw_token)
    username = payload.get("sub")
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject"
        )

    user = await _lookup_user_for_request(request, username)
    if not user:
        if getattr(current_settings, "DISABLE_AUTH", False):
            return {"username": username, "role": "admin"}
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user


async def validate_ws_token(token: Optional[str] = Query(None)) -> Optional[Dict[str, Any]]:
    """Validate token for WebSocket connections."""
    if getattr(settings, "DISABLE_AUTH", False):
        return {"username": settings.ADMIN_USERNAME, "role": "admin"}
    if not token:
        return None
    try:
        payload = decode_access_token(token)
        username = payload.get("sub")
        if username:
            return await get_user_by_username(username)
    except Exception:
        pass
    return None
