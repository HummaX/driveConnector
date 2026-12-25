"""Google Drive file management operations (rename, move, trash/delete, thumbnails, metadata)."""

from typing import Any, Dict, List, Optional, Tuple

try:
    from backend.drive_transfer import DRIVE_FOLDER_MIME, _drive_api_request
    from backend.providers.gdrive import GoogleDriveProvider
except ImportError:  # pragma: no cover
    from drive_transfer import DRIVE_FOLDER_MIME, _drive_api_request  # type: ignore
    from providers.gdrive import GoogleDriveProvider  # type: ignore


def _clean_drive_id(raw_id: str, field_name: str = "file_id") -> str:
    val = str(raw_id or "").strip()
    if not val or any(ch in val for ch in ("/", "\\", "?", "#", "&", " ")):
        raise ValueError(f"Invalid {field_name}.")
    return val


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
            "fields": "id, name, mimeType, size, modifiedTime, parents, thumbnailLink, videoMediaMetadata",
        },
    )
    data = resp.json() or {}
    mime = str(data.get("mimeType") or "application/octet-stream")
    is_folder = mime == DRIVE_FOLDER_MIME
    vmeta = data.get("videoMediaMetadata") if isinstance(data.get("videoMediaMetadata"), dict) else {}
    return {
        "id": str(data.get("id") or clean_id),
        "name": str(data.get("name") or "Untitled"),
        "mime_type": mime,
        "is_folder": is_folder,
        "size": 0 if is_folder else int(data.get("size") or 0),
        "modified_time": data.get("modifiedTime"),
        "parents": [str(p) for p in (data.get("parents") or []) if p],
        "thumbnail_link": data.get("thumbnailLink"),
        "width": vmeta.get("width"),
        "height": vmeta.get("height"),
        "duration_ms": int(vmeta.get("durationMillis") or 0) if vmeta.get("durationMillis") else None,
    }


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


async def fetch_drive_thumbnail(
    provider: GoogleDriveProvider,
    file_id: str,
) -> Optional[Tuple[bytes, str]]:
    """Fetch a Drive file's thumbnail image bytes via Google's thumbnailLink."""
    meta = await get_drive_item_details(provider, file_id)
    thumb_url = str(meta.get("thumbnail_link") or "").strip()
    if not thumb_url:
        return None
    # Request a crisp 640px wide thumbnail when Google serves a size-parameterized URL (=s220)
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
        # Some Google thumbnail CDN URLs reject Authorization headers; retry without it
        resp2 = await client.get(thumb_url, follow_redirects=True)
        if resp2.status_code >= 400 or not resp2.content:
            return None
        resp = resp2
    ctype = (resp.headers.get("content-type") or "image/jpeg").split(";")[0].strip()
    if not ctype.startswith("image/"):
        ctype = "image/jpeg"
    return resp.content, ctype
