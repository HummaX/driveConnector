"""Google Drive API v3 file management, views, sharing, batch ops, quotas, and storage insights."""

import asyncio
from collections import defaultdict
from datetime import datetime, timedelta, timezone
import time
from typing import Any, Dict, List, Optional, Tuple

try:
    from backend.drive_transfer import DRIVE_FOLDER_MIME, _drive_api_request, _escape_drive_q
    from backend.providers.gdrive import GoogleDriveProvider
except ImportError:  # pragma: no cover
    from drive_transfer import DRIVE_FOLDER_MIME, _drive_api_request, _escape_drive_q  # type: ignore
    from providers.gdrive import GoogleDriveProvider  # type: ignore

DRIVE_LIST_FIELDS = (
    "nextPageToken, files("
    "id, name, mimeType, size, createdTime, modifiedTime, viewedByMeTime, "
    "parents, starred, trashed, shared, webViewLink, thumbnailLink, md5Checksum, "
    "description, owners(displayName, emailAddress, photoLink), "
    "capabilities(canEdit, canTrash, canDelete, canShare, canCopy), "
    "videoMediaMetadata, imageMediaMetadata"
    ")"
)

DRIVE_DETAIL_FIELDS = (
    "id, name, mimeType, size, createdTime, modifiedTime, viewedByMeTime, "
    "parents, starred, trashed, shared, webViewLink, thumbnailLink, md5Checksum, "
    "description, owners(displayName, emailAddress, photoLink), "
    "capabilities(canEdit, canTrash, canDelete, canShare, canCopy), "
    "videoMediaMetadata, imageMediaMetadata"
)

# Per-account short TTL cache for Google Drive storage quota (60s)
_QUOTA_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_QUOTA_TTL_SECONDS = 60.0


def _clean_drive_id(raw_id: str, field_name: str = "file_id") -> str:
    val = str(raw_id or "").strip()
    if not val or any(ch in val for ch in ("/", "\\", "?", "#", "&", " ")):
        raise ValueError(f"Invalid {field_name}.")
    return val


def normalize_drive_item(
    raw: Dict[str, Any],
    *,
    account_id: Optional[str] = None,
    account_email: Optional[str] = None,
    account_label: Optional[str] = None,
) -> Dict[str, Any]:
    """Convert raw Google Drive API v3 file JSON into Lumio's unified DriveBrowserItem shape."""
    mime = str(raw.get("mimeType") or "application/octet-stream")
    is_folder = mime == DRIVE_FOLDER_MIME
    vmeta = raw.get("videoMediaMetadata") if isinstance(raw.get("videoMediaMetadata"), dict) else {}
    imeta = raw.get("imageMediaMetadata") if isinstance(raw.get("imageMediaMetadata"), dict) else {}
    caps = raw.get("capabilities") if isinstance(raw.get("capabilities"), dict) else {}
    owners_raw = raw.get("owners") if isinstance(raw.get("owners"), list) else []
    owners = [
        {
            "display_name": str(o.get("displayName") or ""),
            "email": str(o.get("emailAddress") or ""),
            "photo_url": o.get("photoLink"),
        }
        for o in owners_raw
        if isinstance(o, dict)
    ]
    item: Dict[str, Any] = {
        "id": str(raw.get("id") or ""),
        "name": str(raw.get("name") or "Untitled"),
        "mime_type": mime,
        "is_folder": is_folder,
        "is_workspace_doc": mime.startswith("application/vnd.google-apps.") and not is_folder,
        "size": 0 if is_folder else int(raw.get("size") or 0),
        "created_time": raw.get("createdTime"),
        "modified_time": raw.get("modifiedTime"),
        "viewed_time": raw.get("viewedByMeTime"),
        "parents": [str(p) for p in (raw.get("parents") or []) if p],
        "starred": bool(raw.get("starred", False)),
        "trashed": bool(raw.get("trashed", False)),
        "shared": bool(raw.get("shared", False)),
        "web_view_link": raw.get("webViewLink"),
        "has_thumbnail": bool(raw.get("thumbnailLink")) and not is_folder,
        "thumbnail_link": raw.get("thumbnailLink"),
        "md5_checksum": raw.get("md5Checksum"),
        "description": raw.get("description") or "",
        "owners": owners,
        "owner_name": owners[0]["display_name"] if owners else "",
        "owner_email": owners[0]["email"] if owners else "",
        "can_edit": bool(caps.get("canEdit", True)),
        "can_trash": bool(caps.get("canTrash", True)),
        "can_delete": bool(caps.get("canDelete", True)),
        "can_share": bool(caps.get("canShare", True)),
        "can_copy": bool(caps.get("canCopy", not is_folder)),
        "width": vmeta.get("width") or imeta.get("width"),
        "height": vmeta.get("height") or imeta.get("height"),
        "duration_ms": int(vmeta.get("durationMillis") or 0) if vmeta.get("durationMillis") else None,
    }
    if account_id:
        item["account_id"] = account_id
    if account_email:
        item["account_email"] = account_email
    if account_label:
        item["account_label"] = account_label
    return item


def _build_type_query(file_type: str) -> Optional[str]:
    ft = (file_type or "").strip().lower()
    if ft in ("", "all"):
        return None
    if ft == "folder" or ft == "folders":
        return f"mimeType = '{DRIVE_FOLDER_MIME}'"
    if ft == "video" or ft == "videos":
        return "mimeType contains 'video/'"
    if ft == "image" or ft == "images":
        return "mimeType contains 'image/'"
    if ft == "audio":
        return "mimeType contains 'audio/'"
    if ft in ("doc", "docs", "document", "documents"):
        return (
            "(mimeType contains 'pdf' or mimeType contains 'document' "
            "or mimeType contains 'spreadsheet' or mimeType contains 'presentation' "
            "or mimeType contains 'text/')"
        )
    if ft in ("archive", "archives"):
        return "(mimeType contains 'zip' or mimeType contains 'rar' or mimeType contains 'tar' or mimeType contains '7z')"
    return None


async def list_shared_drives(
    provider: GoogleDriveProvider,
    *,
    account_id: Optional[str] = None,
    account_email: Optional[str] = None,
    account_label: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """List Google Shared Drives (Team Drives) accessible to this account."""
    try:
        resp = await _drive_api_request(
            provider,
            "GET",
            f"{provider.DRIVE_API_BASE}/drives",
            params={"pageSize": 100, "fields": "drives(id, name, createdTime, hidden)"},
        )
        payload = resp.json() or {}
    except Exception:
        return []

    out: List[Dict[str, Any]] = []
    for d in payload.get("drives") or []:
        did = str(d.get("id") or "")
        if not did or d.get("hidden"):
            continue
        item: Dict[str, Any] = {
            "id": did,
            "name": str(d.get("name") or "Shared Drive"),
            "mime_type": DRIVE_FOLDER_MIME,
            "is_folder": True,
            "is_shared_drive": True,
            "is_workspace_doc": False,
            "size": 0,
            "created_time": d.get("createdTime"),
            "modified_time": d.get("createdTime"),
            "parents": [],
            "starred": False,
            "trashed": False,
            "shared": True,
            "has_thumbnail": False,
            "owners": [],
            "can_edit": False,
            "can_trash": False,
            "can_delete": False,
            "can_share": False,
            "can_copy": False,
        }
        if account_id:
            item["account_id"] = account_id
        if account_email:
            item["account_email"] = account_email
        if account_label:
            item["account_label"] = account_label
        out.append(item)
    return out


async def browse_drive_items(
    provider: GoogleDriveProvider,
    *,
    view: str = "my_drive",
    folder_id: str = "root",
    search: str = "",
    file_type: str = "all",
    min_size: int = 0,
    modified_days: int = 0,
    owner: str = "all",
    starred_only: bool = False,
    page_token: str = "",
    page_size: int = 100,
    fetch_all: bool = False,
    max_pages: int = 12,
    account_id: Optional[str] = None,
    account_email: Optional[str] = None,
    account_label: Optional[str] = None,
) -> Dict[str, Any]:
    """Browse Google Drive across views (my_drive, recent, starred, shared_with_me, shared_drives, trash)."""
    clean_view = (view or "my_drive").strip().lower()
    clean_folder = (folder_id or "root").strip() or "root"
    clean_search = (search or "").strip()

    # Shared Drives root lists the Drives themselves; clicking one enters folder_id != root
    if clean_view == "shared_drives" and clean_folder == "root" and not clean_search:
        drives = await list_shared_drives(
            provider,
            account_id=account_id,
            account_email=account_email,
            account_label=account_label,
        )
        return {
            "view": clean_view,
            "folder_id": "root",
            "search": "",
            "next_page_token": None,
            "items": drives,
            "total_count": len(drives),
        }

    clauses: List[str] = []
    order_by = "folder,name"

    if clean_view == "trash":
        clauses.append("trashed = true")
        order_by = "modifiedTime desc"
    else:
        clauses.append("trashed = false")
        if clean_search:
            clauses.append(f"name contains '{_escape_drive_q(clean_search)}'")
            order_by = "modifiedTime desc"
        elif clean_view == "recent":
            clauses.append(f"mimeType != '{DRIVE_FOLDER_MIME}'")
            order_by = "viewedByMeTime desc,modifiedTime desc"
        elif clean_view == "starred":
            clauses.append("starred = true")
            order_by = "folder,modifiedTime desc"
        elif clean_view == "shared_with_me":
            if clean_folder == "root":
                clauses.append("sharedWithMe = true")
                order_by = "folder,modifiedTime desc"
            else:
                clauses.append(f"'{_escape_drive_q(clean_folder)}' in parents")
        else:
            clauses.append(f"'{_escape_drive_q(clean_folder)}' in parents")

    type_q = _build_type_query(file_type)
    if type_q:
        clauses.append(type_q)
    if starred_only and clean_view != "starred":
        clauses.append("starred = true")
    if modified_days and modified_days > 0:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=int(modified_days))).strftime("%Y-%m-%dT%H:%M:%SZ")
        clauses.append(f"modifiedTime >= '{cutoff}'")
    owner_clean = (owner or "all").strip().lower()
    if owner_clean == "me":
        clauses.append("'me' in owners")
    elif owner_clean == "others":
        clauses.append("not 'me' in owners")

    q = " and ".join(clauses)
    eff_size = max(1, min(1000, int(page_size)))
    items: List[Dict[str, Any]] = []
    seen_ids = set()
    cur_token = (page_token or "").strip()
    pages_fetched = 0
    max_loop = max(1, int(max_pages)) if (fetch_all and clean_view != "recent") else 1

    while pages_fetched < max_loop:
        params: Dict[str, Any] = {
            "q": q,
            "pageSize": eff_size,
            "fields": DRIVE_LIST_FIELDS,
            "orderBy": order_by,
            "supportsAllDrives": "true",
            "includeItemsFromAllDrives": "true",
        }
        if cur_token:
            params["pageToken"] = cur_token

        resp = await _drive_api_request(provider, "GET", f"{provider.DRIVE_API_BASE}/files", params=params)
        payload = resp.json() or {}
        for raw in payload.get("files") or []:
            fid = str(raw.get("id") or "")
            if not fid or fid in seen_ids:
                continue
            seen_ids.add(fid)
            item = normalize_drive_item(
                raw,
                account_id=account_id,
                account_email=account_email,
                account_label=account_label,
            )
            if min_size > 0 and (item["is_folder"] or item["size"] < min_size):
                continue
            # Strip raw Google thumbnail_link before returning; route injects signed proxy URL
            item.pop("thumbnail_link", None)
            items.append(item)

        cur_token = str(payload.get("nextPageToken") or "").strip()
        pages_fetched += 1
        if not fetch_all or clean_view == "recent" or not cur_token:
            break

    return {
        "view": clean_view,
        "folder_id": clean_folder,
        "search": clean_search,
        "next_page_token": cur_token or None,
        "items": items,
        "total_count": len(items),
    }


async def get_drive_item_details(
    provider: GoogleDriveProvider,
    file_id: str,
) -> Dict[str, Any]:
    """Fetch full Drive metadata for a single file or folder."""
    clean_id = _clean_drive_id(file_id)
    resp = await _drive_api_request(
        provider,
        "GET",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}",
        params={
            "supportsAllDrives": "true",
            "fields": DRIVE_DETAIL_FIELDS,
        },
    )
    data = resp.json() or {}
    return normalize_drive_item(data)


async def rename_drive_item(
    provider: GoogleDriveProvider,
    file_id: str,
    new_name: str,
) -> Dict[str, Any]:
    """Rename a Google Drive file or folder."""
    clean_id = _clean_drive_id(file_id)
    clean_name = str(new_name or "").strip()
    if not clean_name:
        raise ValueError("New name is required.")
    if len(clean_name) > 255:
        raise ValueError("Name is too long (max 255 characters).")

    resp = await _drive_api_request(
        provider,
        "PATCH",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}",
        params={"supportsAllDrives": "true", "fields": "id, name, mimeType, modifiedTime"},
        json_body={"name": clean_name},
    )
    data = resp.json() or {}
    return {
        "id": str(data.get("id") or clean_id),
        "name": str(data.get("name") or clean_name),
        "mime_type": str(data.get("mimeType") or ""),
        "modified_time": data.get("modifiedTime"),
    }


async def star_drive_item(
    provider: GoogleDriveProvider,
    file_id: str,
    starred: bool,
) -> Dict[str, Any]:
    """Star or unstar a Google Drive file or folder."""
    clean_id = _clean_drive_id(file_id)
    resp = await _drive_api_request(
        provider,
        "PATCH",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}",
        params={"supportsAllDrives": "true", "fields": "id, name, starred, modifiedTime"},
        json_body={"starred": bool(starred)},
    )
    data = resp.json() or {}
    return {
        "id": str(data.get("id") or clean_id),
        "name": str(data.get("name") or ""),
        "starred": bool(data.get("starred", starred)),
        "modified_time": data.get("modifiedTime"),
    }


async def copy_drive_item(
    provider: GoogleDriveProvider,
    file_id: str,
    *,
    name: Optional[str] = None,
    target_folder_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Duplicate a Google Drive file inside the same account."""
    clean_id = _clean_drive_id(file_id)
    body: Dict[str, Any] = {}
    if name and name.strip():
        body["name"] = name.strip()
    if target_folder_id and target_folder_id.strip() and target_folder_id.strip().lower() != "root":
        body["parents"] = [_clean_drive_id(target_folder_id, "target_folder_id")]

    resp = await _drive_api_request(
        provider,
        "POST",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}/copy",
        params={"supportsAllDrives": "true", "fields": DRIVE_DETAIL_FIELDS},
        json_body=body,
    )
    data = resp.json() or {}
    item = normalize_drive_item(data)
    item.pop("thumbnail_link", None)
    return item


async def move_drive_item(
    provider: GoogleDriveProvider,
    file_id: str,
    target_folder_id: str,
    source_folder_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Move a Google Drive file or folder to a new parent folder."""
    clean_id = _clean_drive_id(file_id)
    clean_target = _clean_drive_id(target_folder_id or "root", "target_folder_id")
    if clean_id == clean_target:
        raise ValueError("Cannot move a folder into itself.")

    remove_parents: List[str] = []
    if source_folder_id and source_folder_id.strip():
        remove_parents = [_clean_drive_id(source_folder_id, "source_folder_id")]
    else:
        meta = await get_drive_item_details(provider, clean_id)
        remove_parents = [p for p in meta.get("parents") or [] if p != clean_target]

    params: Dict[str, Any] = {
        "supportsAllDrives": "true",
        "addParents": clean_target,
        "fields": "id, name, parents, modifiedTime",
    }
    if remove_parents:
        params["removeParents"] = ",".join(remove_parents)

    resp = await _drive_api_request(
        provider,
        "PATCH",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}",
        params=params,
        json_body={},
    )
    data = resp.json() or {}
    return {
        "id": str(data.get("id") or clean_id),
        "name": str(data.get("name") or ""),
        "parents": [str(p) for p in (data.get("parents") or []) if p],
        "modified_time": data.get("modifiedTime"),
    }


async def restore_drive_item(
    provider: GoogleDriveProvider,
    file_id: str,
) -> Dict[str, Any]:
    """Restore a trashed file or folder from Google Drive Trash."""
    clean_id = _clean_drive_id(file_id)
    resp = await _drive_api_request(
        provider,
        "PATCH",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}",
        params={"supportsAllDrives": "true", "fields": "id, name, trashed, modifiedTime"},
        json_body={"trashed": False},
    )
    data = resp.json() or {}
    return {
        "restored": True,
        "id": str(data.get("id") or clean_id),
        "name": str(data.get("name") or ""),
        "trashed": bool(data.get("trashed", False)),
    }


async def delete_drive_item(
    provider: GoogleDriveProvider,
    file_id: str,
    permanent: bool = False,
) -> Dict[str, Any]:
    """Move a Google Drive file or folder to Trash (or permanently delete if requested)."""
    clean_id = _clean_drive_id(file_id)
    if permanent:
        await _drive_api_request(
            provider,
            "DELETE",
            f"{provider.DRIVE_API_BASE}/files/{clean_id}",
            params={"supportsAllDrives": "true"},
        )
        return {"deleted": True, "trashed": False, "id": clean_id}

    await _drive_api_request(
        provider,
        "PATCH",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}",
        params={"supportsAllDrives": "true", "fields": "id, trashed"},
        json_body={"trashed": True},
    )
    return {"deleted": True, "trashed": True, "id": clean_id}


async def empty_drive_trash(provider: GoogleDriveProvider) -> Dict[str, Any]:
    """Permanently delete all items currently in this Google Drive account's Trash."""
    await _drive_api_request(
        provider,
        "DELETE",
        f"{provider.DRIVE_API_BASE}/files/trash",
    )
    return {"emptied": True}


async def list_drive_permissions(
    provider: GoogleDriveProvider,
    file_id: str,
) -> Dict[str, Any]:
    """List sharing permissions and webViewLink for a Google Drive file/folder."""
    clean_id = _clean_drive_id(file_id)
    meta_task = get_drive_item_details(provider, clean_id)
    perm_task = _drive_api_request(
        provider,
        "GET",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}/permissions",
        params={
            "supportsAllDrives": "true",
            "fields": "permissions(id, type, role, emailAddress, displayName, photoLink)",
        },
    )
    meta, perm_resp = await asyncio.gather(meta_task, perm_task)
    perms_raw = (perm_resp.json() or {}).get("permissions") or []
    permissions = [
        {
            "id": str(p.get("id") or ""),
            "type": str(p.get("type") or ""),
            "role": str(p.get("role") or ""),
            "email": str(p.get("emailAddress") or ""),
            "display_name": str(p.get("displayName") or ""),
            "photo_url": p.get("photoLink"),
        }
        for p in perms_raw
        if isinstance(p, dict)
    ]
    anyone_perm = next((p for p in permissions if p["type"] == "anyone"), None)
    return {
        "file_id": clean_id,
        "web_view_link": meta.get("web_view_link") or f"https://drive.google.com/file/d/{clean_id}/view",
        "anyone_access": bool(anyone_perm),
        "anyone_role": anyone_perm["role"] if anyone_perm else None,
        "anyone_permission_id": anyone_perm["id"] if anyone_perm else None,
        "permissions": permissions,
    }


async def set_drive_link_sharing(
    provider: GoogleDriveProvider,
    file_id: str,
    *,
    enabled: bool,
    role: str = "reader",
) -> Dict[str, Any]:
    """Enable or disable 'Anyone with the link' sharing for a Google Drive item."""
    clean_id = _clean_drive_id(file_id)
    clean_role = role if role in ("reader", "commenter", "writer") else "reader"
    current = await list_drive_permissions(provider, clean_id)
    existing_id = current.get("anyone_permission_id")

    if not enabled:
        if existing_id:
            await _drive_api_request(
                provider,
                "DELETE",
                f"{provider.DRIVE_API_BASE}/files/{clean_id}/permissions/{existing_id}",
                params={"supportsAllDrives": "true"},
            )
    else:
        if existing_id and current.get("anyone_role") == clean_role:
            return current
        if existing_id:
            await _drive_api_request(
                provider,
                "PATCH",
                f"{provider.DRIVE_API_BASE}/files/{clean_id}/permissions/{existing_id}",
                params={"supportsAllDrives": "true", "fields": "id, role, type"},
                json_body={"role": clean_role},
            )
        else:
            await _drive_api_request(
                provider,
                "POST",
                f"{provider.DRIVE_API_BASE}/files/{clean_id}/permissions",
                params={"supportsAllDrives": "true", "fields": "id, role, type"},
                json_body={"type": "anyone", "role": clean_role},
            )

    return await list_drive_permissions(provider, clean_id)


async def delete_drive_permission(
    provider: GoogleDriveProvider,
    file_id: str,
    permission_id: str,
) -> Dict[str, Any]:
    """Revoke a specific permission on a Google Drive item."""
    clean_id = _clean_drive_id(file_id)
    clean_pid = _clean_drive_id(permission_id, "permission_id")
    await _drive_api_request(
        provider,
        "DELETE",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}/permissions/{clean_pid}",
        params={"supportsAllDrives": "true"},
    )
    return await list_drive_permissions(provider, clean_id)


async def batch_drive_action(
    provider: GoogleDriveProvider,
    action: str,
    file_ids: List[str],
    *,
    target_folder_id: Optional[str] = None,
    source_folder_id: Optional[str] = None,
    permanent: bool = False,
    concurrency: int = 5,
) -> Dict[str, Any]:
    """Execute a Drive action across multiple file IDs concurrently."""
    clean_action = (action or "").strip().lower()
    valid_ids = [fid.strip() for fid in file_ids if fid and fid.strip()]
    if not valid_ids:
        raise ValueError("Select at least one item.")

    sem = asyncio.Semaphore(max(1, concurrency))
    succeeded: List[str] = []
    failed: List[Dict[str, str]] = []

    async def _one(fid: str) -> None:
        async with sem:
            try:
                if clean_action == "star":
                    await star_drive_item(provider, fid, True)
                elif clean_action == "unstar":
                    await star_drive_item(provider, fid, False)
                elif clean_action == "trash":
                    await delete_drive_item(provider, fid, permanent=False)
                elif clean_action == "delete":
                    await delete_drive_item(provider, fid, permanent=True if permanent else False)
                elif clean_action == "restore":
                    await restore_drive_item(provider, fid)
                elif clean_action == "move":
                    await move_drive_item(
                        provider,
                        fid,
                        target_folder_id=target_folder_id or "root",
                        source_folder_id=source_folder_id,
                    )
                elif clean_action == "copy":
                    await copy_drive_item(provider, fid, target_folder_id=target_folder_id)
                else:
                    raise ValueError(f"Unsupported batch action: {clean_action}")
                succeeded.append(fid)
            except Exception as exc:
                failed.append({"id": fid, "error": str(exc)})

    await asyncio.gather(*(_one(fid) for fid in valid_ids))
    return {
        "action": clean_action,
        "processed": len(succeeded),
        "succeeded_ids": succeeded,
        "failed": failed,
    }


async def get_account_storage_quota(
    provider: GoogleDriveProvider,
    cache_key: str,
    *,
    force_refresh: bool = False,
) -> Dict[str, Any]:
    """Fetch live Google Drive storageQuota with a 60-second TTL cache."""
    now = time.monotonic()
    if not force_refresh and cache_key in _QUOTA_CACHE:
        exp, cached = _QUOTA_CACHE[cache_key]
        if now < exp:
            return dict(cached)
    try:
        resp = await _drive_api_request(
            provider,
            "GET",
            f"{provider.DRIVE_API_BASE}/about",
            params={"fields": "storageQuota, user(displayName, emailAddress, photoLink)"},
        )
        data = resp.json() or {}
        sq = data.get("storageQuota") if isinstance(data.get("storageQuota"), dict) else {}
        limit_bytes = int(sq.get("limit") or 0)
        usage_bytes = int(sq.get("usage") or 0)
        usage_drive = int(sq.get("usageInDrive") or 0)
        usage_trash = int(sq.get("usageInDriveTrash") or 0)
        result = {
            "limit_bytes": limit_bytes,
            "usage_bytes": usage_bytes,
            "usage_in_drive_bytes": usage_drive,
            "usage_in_trash_bytes": usage_trash,
            "free_bytes": max(0, limit_bytes - usage_bytes) if limit_bytes > 0 else 0,
            "percent_used": round((usage_bytes / limit_bytes) * 100.0, 1) if limit_bytes > 0 else 0.0,
        }
        _QUOTA_CACHE[cache_key] = (now + _QUOTA_TTL_SECONDS, result)
        return dict(result)
    except Exception:
        return {
            "limit_bytes": 0,
            "usage_bytes": 0,
            "usage_in_drive_bytes": 0,
            "usage_in_trash_bytes": 0,
            "free_bytes": 0,
            "percent_used": 0.0,
        }


def _classify_category(mime: str, name: str) -> str:
    ml = (mime or "").lower()
    nl = (name or "").lower()
    if ml.startswith("video/") or nl.endswith((".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts")):
        return "videos"
    if ml.startswith("image/") or nl.endswith((".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif")):
        return "images"
    if ml.startswith("audio/") or nl.endswith((".mp3", ".m4a", ".aac", ".flac", ".wav", ".ogg")):
        return "audio"
    if (
        "pdf" in ml
        or "document" in ml
        or "spreadsheet" in ml
        or "presentation" in ml
        or ml.startswith("text/")
        or nl.endswith((".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".md"))
    ):
        return "documents"
    return "other"


async def compute_storage_insights(
    account_providers: List[Tuple[Dict[str, Any], GoogleDriveProvider]],
    *,
    max_files_per_account: int = 800,
) -> Dict[str, Any]:
    """Analyze storage across one or all connected Google Drive accounts: quotas, categories, large files & duplicates."""

    async def _scan_account(acct: Dict[str, Any], provider: GoogleDriveProvider):
        aid = str(acct.get("account_id") or "")
        email = str(acct.get("email") or "")
        label = str(acct.get("display_name") or email or aid)
        quota = await get_account_storage_quota(provider, f"{aid}:{email}")
        scanned: List[Dict[str, Any]] = []
        token = ""
        pages = 0
        max_pages = max(1, (max_files_per_account + 199) // 200)
        try:
            while pages < max_pages and len(scanned) < max_files_per_account:
                params: Dict[str, Any] = {
                    "q": f"trashed = false and mimeType != '{DRIVE_FOLDER_MIME}' and 'me' in owners",
                    "pageSize": min(200, max_files_per_account - len(scanned)),
                    "fields": DRIVE_LIST_FIELDS,
                    "orderBy": "quotaBytesUsed desc",
                    "supportsAllDrives": "true",
                    "includeItemsFromAllDrives": "true",
                }
                if token:
                    params["pageToken"] = token
                resp = await _drive_api_request(provider, "GET", f"{provider.DRIVE_API_BASE}/files", params=params)
                payload = resp.json() or {}
                for raw in payload.get("files") or []:
                    item = normalize_drive_item(
                        raw,
                        account_id=aid,
                        account_email=email,
                        account_label=label,
                    )
                    item.pop("thumbnail_link", None)
                    scanned.append(item)
                token = str(payload.get("nextPageToken") or "").strip()
                pages += 1
                if not token:
                    break
        except Exception:
            pass
        return {
            "account_id": aid,
            "email": email,
            "display_name": label,
            "is_primary": bool(acct.get("is_primary", False)),
            "quota": quota,
            "files": scanned,
        }

    results = await asyncio.gather(*(_scan_account(a, p) for a, p in account_providers))

    total_limit = 0
    total_used = 0
    total_trash = 0
    accounts_summary: List[Dict[str, Any]] = []
    all_files: List[Dict[str, Any]] = []
    categories: Dict[str, Dict[str, Any]] = {
        k: {"category": k, "bytes": 0, "count": 0}
        for k in ("videos", "images", "audio", "documents", "other")
    }

    for entry in results:
        q = entry["quota"]
        total_limit += int(q.get("limit_bytes") or 0)
        total_used += int(q.get("usage_bytes") or 0)
        total_trash += int(q.get("usage_in_trash_bytes") or 0)
        accounts_summary.append(
            {
                "account_id": entry["account_id"],
                "email": entry["email"],
                "display_name": entry["display_name"],
                "is_primary": entry["is_primary"],
                "scanned_files": len(entry["files"]),
                "quota": q,
            }
        )
        for f in entry["files"]:
            all_files.append(f)
            cat = _classify_category(f.get("mime_type", ""), f.get("name", ""))
            categories[cat]["bytes"] += int(f.get("size") or 0)
            categories[cat]["count"] += 1

    # Largest files across all scanned accounts
    largest_files = sorted(all_files, key=lambda x: int(x.get("size") or 0), reverse=True)[:40]

    # Exact duplicate finder (primary key = md5Checksum when present & size > 0; fallback = exact lowercase name + size)
    dup_buckets: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for f in all_files:
        sz = int(f.get("size") or 0)
        if sz <= 0:
            continue
        md5 = str(f.get("md5_checksum") or "").strip().lower()
        key = f"md5:{md5}:{sz}" if md5 else f"ns:{f.get('name', '').strip().lower()}:{sz}"
        dup_buckets[key].append(f)

    duplicate_groups: List[Dict[str, Any]] = []
    reclaimable_bytes = 0
    for key, group in dup_buckets.items():
        if len(group) < 2:
            continue
        group_sorted = sorted(group, key=lambda x: str(x.get("modified_time") or ""), reverse=True)
        unit_size = int(group_sorted[0].get("size") or 0)
        waste = unit_size * (len(group_sorted) - 1)
        reclaimable_bytes += waste
        duplicate_groups.append(
            {
                "signature": key,
                "name": group_sorted[0].get("name") or "Duplicate File",
                "mime_type": group_sorted[0].get("mime_type") or "",
                "unit_size_bytes": unit_size,
                "count": len(group_sorted),
                "reclaimable_bytes": waste,
                "items": group_sorted,
            }
        )
    duplicate_groups.sort(key=lambda g: g["reclaimable_bytes"], reverse=True)

    return {
        "combined_quota": {
            "limit_bytes": total_limit,
            "usage_bytes": total_used,
            "usage_in_trash_bytes": total_trash,
            "free_bytes": max(0, total_limit - total_used) if total_limit > 0 else 0,
            "percent_used": round((total_used / total_limit) * 100.0, 1) if total_limit > 0 else 0.0,
        },
        "accounts": accounts_summary,
        "scanned_files_total": len(all_files),
        "categories": list(categories.values()),
        "largest_files": largest_files,
        "duplicate_groups": duplicate_groups[:50],
        "duplicate_reclaimable_bytes": reclaimable_bytes,
    }


async def fetch_drive_thumbnail(
    provider: GoogleDriveProvider,
    file_id: str,
) -> Optional[Tuple[bytes, str]]:
    """Fetch a Drive file's thumbnail image bytes via Google's thumbnailLink."""
    meta = await get_drive_item_details(provider, file_id)
    thumb_url = str(meta.get("thumbnail_link") or "").strip()
    if not thumb_url:
        return None
    if "=s220" in thumb_url:
        thumb_url = thumb_url.replace("=s220", "=s640")

    token = await provider._ensure_access_token()
    client = await provider._get_client()
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    resp = await client.get(thumb_url, headers=headers, follow_redirects=True)
    if resp.status_code == 401 and token:
        token = await provider._ensure_access_token(force_refresh=True, failed_token=token)
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        resp = await client.get(thumb_url, headers=headers, follow_redirects=True)
    if resp.status_code >= 400 or not resp.content:
        resp2 = await client.get(thumb_url, follow_redirects=True)
        if resp2.status_code >= 400 or not resp2.content:
            return None
        resp = resp2
    ctype = (resp.headers.get("content-type") or "image/jpeg").split(";")[0].strip()
    if not ctype.startswith("image/"):
        ctype = "image/jpeg"
    return resp.content, ctype
