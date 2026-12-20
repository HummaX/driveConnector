"""Admin user management and authentication policy endpoints."""

import asyncio
from datetime import datetime
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException, Request, status

try:
    from backend.auth import device_session_store, hash_password, require_admin
    from backend.database import get_repository
    from backend.permissions import sanitize_permissions
except ImportError:
    from auth import device_session_store, hash_password, require_admin
    from database import get_repository
    from permissions import sanitize_permissions

from .helpers import (
    _USERNAME_RE,
    AdminAuthPolicyRequest,
    AdminCreateUserRequest,
    AdminUpdateUserRequest,
    _get_auth_policy,
    _normalize_role,
    _serialize_user_summary,
)

router = APIRouter()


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
        "permissions": sanitize_permissions(payload.permissions, role=role),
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
        if payload.permissions is None:
            updated["permissions"] = sanitize_permissions(None, role=updated["role"])
    if payload.permissions is not None:
        updated["permissions"] = sanitize_permissions(payload.permissions, role=updated.get("role", "member"))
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
