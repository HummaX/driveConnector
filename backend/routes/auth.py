"""Authentication, session management, rotating refresh tokens, and Argon2id upgrade routes."""

from fastapi import APIRouter

try:
    from backend.routes.auth_routes import admin, core, sessions
    from backend.routes.auth_routes.helpers import (
        VALID_ROLES,
        AdminAuthPolicyRequest,
        AdminCreateUserRequest,
        AdminUpdateUserRequest,
        TokenResponse,
        UserRegister,
        WebCodeVerifyRequest,
    )
except ImportError:
    from routes.auth_routes import admin, core, sessions  # type: ignore
    from routes.auth_routes.helpers import (  # type: ignore
        VALID_ROLES,
        AdminAuthPolicyRequest,
        AdminCreateUserRequest,
        AdminUpdateUserRequest,
        TokenResponse,
        UserRegister,
        WebCodeVerifyRequest,
    )

router = APIRouter(prefix="/api/auth", tags=["auth"])
router.include_router(core.router)
router.include_router(sessions.router)
router.include_router(admin.router)

__all__ = [
    "router",
    "VALID_ROLES",
    "TokenResponse",
    "UserRegister",
    "WebCodeVerifyRequest",
    "AdminCreateUserRequest",
    "AdminUpdateUserRequest",
    "AdminAuthPolicyRequest",
]
