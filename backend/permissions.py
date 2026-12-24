"""Role presets and granular per-user feature permissions for Web & Mobile."""

from typing import Any, Callable, Dict, Optional

from fastapi import Depends, HTTPException, status

FEATURE_KEYS = (
    "library",
    "discover",
    "rg",
    "browser",
    "downloads",
    "uploads",
    "drive",
    "vault",
)

ALL_FEATURES_ENABLED: Dict[str, bool] = {k: True for k in FEATURE_KEYS}

ROLE_DEFAULT_PERMISSIONS: Dict[str, Dict[str, bool]] = {
    "admin": dict(ALL_FEATURES_ENABLED),
    "member": {
        "library": True,
        "discover": True,
        "rg": False,
        "browser": False,
        "downloads": True,
        "uploads": True,
        "drive": True,
        "vault": False,
    },
    "user": {
        "library": True,
        "discover": True,
        "rg": False,
        "browser": False,
        "downloads": True,
        "uploads": True,
        "drive": True,
        "vault": False,
    },
    "viewer": {
        "library": True,
        "discover": False,
        "rg": False,
        "browser": False,
        "downloads": False,
        "uploads": False,
        "drive": False,
        "vault": False,
    },
}


def default_permissions_for_role(role: Optional[str]) -> Dict[str, bool]:
    clean = str(role or "member").strip().lower()
    base = ROLE_DEFAULT_PERMISSIONS.get(clean, ROLE_DEFAULT_PERMISSIONS["member"])
    return dict(base)


def sanitize_permissions(raw: Optional[Dict[str, Any]], role: Optional[str] = "member") -> Dict[str, bool]:
    """Normalize explicit feature flags against role defaults (admins always get full access)."""
    clean_role = str(role or "member").strip().lower()
    if clean_role == "admin":
        return dict(ALL_FEATURES_ENABLED)
    resolved = default_permissions_for_role(clean_role)
    if isinstance(raw, dict):
        for key in FEATURE_KEYS:
            if key in raw and raw[key] is not None:
                resolved[key] = bool(raw[key])
    return resolved


def resolve_user_permissions(user: Optional[Dict[str, Any]]) -> Dict[str, bool]:
    """Compute effective feature permissions for a user document."""
    if not isinstance(user, dict):
        return default_permissions_for_role("viewer")
    role = str(user.get("role") or "user").strip().lower()
    if role == "admin":
        return dict(ALL_FEATURES_ENABLED)
    return sanitize_permissions(user.get("permissions"), role=role)


def user_has_permission(user: Optional[Dict[str, Any]], feature: str) -> bool:
    if feature not in FEATURE_KEYS:
        return False
    return bool(resolve_user_permissions(user).get(feature, False))


has_feature = user_has_permission


def require_feature(feature: str) -> Callable[..., Any]:
    """FastAPI dependency that enforces a feature permission for the current user."""
    try:
        from backend.auth import get_current_user
    except ImportError:
        from auth import get_current_user

    async def _checker(current_user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
        if not user_has_permission(current_user, feature):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Your account does not have access to '{feature}'.",
            )
        return current_user

    return _checker
