"""Zero-disk streaming Google Drive to Google Drive file & folder transfer engine."""

import asyncio
from datetime import datetime, timezone
import logging
import time
from typing import Any, Callable, Dict, List, Optional, Set, Tuple
import uuid

import httpx

try:
    from backend.providers.gdrive import (
        GoogleDriveProvider,
        _compute_backoff_delay,
        _extract_drive_error_message,
        _is_retryable_drive_error,
    )
except ImportError:  # pragma: no cover
    from providers.gdrive import (  # type: ignore
        GoogleDriveProvider,
        _compute_backoff_delay,
        _extract_drive_error_message,
        _is_retryable_drive_error,
    )

logger = logging.getLogger("driveconnector.drive_transfer")

DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder"
DEFAULT_CHUNK_SIZE = 32 * 1024 * 1024  # 32 MB pipelined RAM buffer (0 disk bytes written)
DEFAULT_MAX_CONCURRENT_FILES = 3


def _escape_drive_q(value: str) -> str:
    return str(value or "").replace("\\", "\\\\").replace("'", "\\'")


async def _drive_api_request(
    provider: GoogleDriveProvider,
    method: str,
    url: str,
    *,
    params: Optional[Dict[str, Any]] = None,
    json_body: Optional[Dict[str, Any]] = None,
    max_retries: int = 3,
) -> httpx.Response:
    """Execute an authenticated Google Drive REST request with automatic token refresh & retry."""
    client = await provider._get_client()
    refreshed = False
    for attempt in range(max_retries + 1):
        token = await provider._ensure_access_token()
        if not token:
            raise PermissionError("Google Drive OAuth token missing or expired. Reconnect the account.")
        headers = {"Authorization": f"Bearer {token}"}
        try:
            resp = await client.request(method, url, params=params, json=json_body, headers=headers)
        except httpx.TransportError as exc:
            if attempt < max_retries:
                await asyncio.sleep(_compute_backoff_delay(attempt, 1.0))
                continue
            raise RuntimeError(f"Google Drive network error: {exc}") from exc

        if resp.status_code == 401 and not refreshed:
            refreshed = True
            await provider._ensure_access_token(force_refresh=True, failed_token=token)
            continue
        if _is_retryable_drive_error(resp.status_code, resp.text or "") and attempt < max_retries:
            await asyncio.sleep(
                _compute_backoff_delay(attempt, 1.0, resp.headers.get("Retry-After"))
            )
            continue
        if resp.status_code >= 400:
            raise RuntimeError(
                f"Google Drive API error ({resp.status_code}): {_extract_drive_error_message(resp.text or '')}"
            )
        return resp
    raise RuntimeError("Google Drive API request exhausted retries.")


async def browse_drive_folder(
    provider: GoogleDriveProvider,
    folder_id: str = "root",
    search: str = "",
    page_token: str = "",
    page_size: int = 200,
    fetch_all: bool = False,
    max_pages: int = 25,
) -> Dict[str, Any]:
    """List folders and files inside a Google Drive folder (optionally fetching all pages)."""
    clean_folder = (folder_id or "root").strip() or "root"
    clean_search = (search or "").strip()

    if clean_search:
        q = f"trashed = false and name contains '{_escape_drive_q(clean_search)}'"
    else:
        q = f"'{_escape_drive_q(clean_folder)}' in parents and trashed = false"

    eff_size = max(1, min(1000, int(page_size)))
    items: List[Dict[str, Any]] = []
    seen_ids = set()
    cur_token = (page_token or "").strip()
    pages_fetched = 0
    max_loop = max(1, int(max_pages)) if fetch_all else 1

    while pages_fetched < max_loop:
        params: Dict[str, Any] = {
            "q": q,
            "pageSize": eff_size,
            "fields": "nextPageToken, files(id, name, mimeType, size, modifiedTime, parents, thumbnailLink, videoMediaMetadata)",
            "orderBy": "folder,name",
            "supportsAllDrives": "true",
            "includeItemsFromAllDrives": "true",
        }
        if cur_token:
            params["pageToken"] = cur_token

        resp = await _drive_api_request(provider, "GET", f"{provider.DRIVE_API_BASE}/files", params=params)
        payload = resp.json() or {}
        for f in payload.get("files") or []:
            fid = str(f.get("id") or "")
            if not fid or fid in seen_ids:
                continue
            seen_ids.add(fid)
            mime = str(f.get("mimeType") or "application/octet-stream")
            is_folder = mime == DRIVE_FOLDER_MIME
            vmeta = f.get("videoMediaMetadata") if isinstance(f.get("videoMediaMetadata"), dict) else {}
            items.append(
                {
                    "id": fid,
                    "name": str(f.get("name") or "Untitled"),
                    "mime_type": mime,
                    "is_folder": is_folder,
                    "is_workspace_doc": mime.startswith("application/vnd.google-apps.") and not is_folder,
                    "size": 0 if is_folder else int(f.get("size") or 0),
                    "modified_time": f.get("modifiedTime"),
                    "parents": [str(p) for p in (f.get("parents") or []) if p],
                    "has_thumbnail": bool(f.get("thumbnailLink")) and not is_folder,
                    "width": vmeta.get("width"),
                    "height": vmeta.get("height"),
                    "duration_ms": int(vmeta.get("durationMillis") or 0) if vmeta.get("durationMillis") else None,
                }
            )

        cur_token = str(payload.get("nextPageToken") or "").strip()
        pages_fetched += 1
        if not fetch_all or not cur_token:
            break

    items.sort(key=lambda it: (0 if it["is_folder"] else 1, it["name"].lower()))
    return {
        "folder_id": clean_folder,
        "search": clean_search,
        "next_page_token": cur_token or None,
        "items": items,
        "total_count": len(items),
    }


async def create_drive_folder(
    provider: GoogleDriveProvider,
    name: str,
    parent_id: str = "root",
) -> Dict[str, str]:
    """Create a folder inside `parent_id` on the target Google Drive."""
    clean_name = (name or "").strip()
    if not clean_name:
        raise ValueError("Folder name is required.")
    clean_parent = (parent_id or "root").strip() or "root"
    body: Dict[str, Any] = {
        "name": clean_name,
        "mimeType": DRIVE_FOLDER_MIME,
    }
    if clean_parent.lower() != "root":
        body["parents"] = [clean_parent]

    resp = await _drive_api_request(
        provider,
        "POST",
        f"{provider.DRIVE_API_BASE}/files",
        params={"supportsAllDrives": "true", "fields": "id, name"},
        json_body=body,
    )
    data = resp.json() or {}
    return {"id": str(data.get("id") or ""), "name": str(data.get("name") or clean_name)}


async def trash_drive_file(provider: GoogleDriveProvider, file_id: str) -> None:
    """Move a Google Drive file or folder to Trash safely (recoverable)."""
    clean_id = (file_id or "").strip()
    if not clean_id:
        return
    await _drive_api_request(
        provider,
        "PATCH",
        f"{provider.DRIVE_API_BASE}/files/{clean_id}",
        params={"supportsAllDrives": "true"},
        json_body={"trashed": True},
    )


async def stream_copy_file(
    src_provider: GoogleDriveProvider,
    dst_provider: GoogleDriveProvider,
    src_file_id: str,
    filename: str,
    mime_type: Optional[str],
    total_size: int,
    dest_folder_id: str = "root",
    *,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    progress_cb: Optional[Callable[[int, int], None]] = None,
    cancel_event: Optional[asyncio.Event] = None,
    pause_event: Optional[asyncio.Event] = None,
    max_retries: int = 4,
    retry_base_delay: float = 1.5,
) -> Dict[str, Any]:
    """Stream one file directly from `src_provider` to `dst_provider` in RAM chunks (zero local disk)."""
    dst_token = await dst_provider._ensure_access_token()
    if not dst_token:
        raise PermissionError("Destination Google Drive OAuth token missing or expired.")

    resolved_mime = (mime_type or "").strip() or "application/octet-stream"
    target_name = (filename or "Untitled").strip() or "Untitled"
    meta_body: Dict[str, Any] = {"name": target_name}
    if dest_folder_id and str(dest_folder_id).strip().lower() != "root":
        meta_body["parents"] = [str(dest_folder_id).strip()]

    dst_client = await dst_provider._get_client()
    init_url = f"{dst_provider.DRIVE_UPLOAD_BASE}/files?uploadType=resumable&supportsAllDrives=true"

    init_resp = None
    refreshed = False
    for attempt in range(max_retries + 1):
        init_headers = {
            "Authorization": f"Bearer {dst_token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Type": resolved_mime,
            "X-Upload-Content-Length": str(max(0, int(total_size))),
        }
        try:
            init_resp = await dst_client.post(init_url, headers=init_headers, json=meta_body)
        except httpx.TransportError as exc:
            if attempt < max_retries:
                await asyncio.sleep(_compute_backoff_delay(attempt, retry_base_delay))
                continue
            raise RuntimeError(f"Destination Drive upload init failed: {exc}") from exc

        if init_resp.status_code == 401 and not refreshed:
            refreshed = True
            dst_token = await dst_provider._ensure_access_token(force_refresh=True, failed_token=dst_token) or dst_token
            continue
        if _is_retryable_drive_error(init_resp.status_code, init_resp.text or "") and attempt < max_retries:
            await asyncio.sleep(
                _compute_backoff_delay(attempt, retry_base_delay, init_resp.headers.get("Retry-After"))
            )
            continue
        break

    assert init_resp is not None
    if init_resp.status_code >= 400:
        raise RuntimeError(
            f"Destination Drive upload init failed ({init_resp.status_code}): "
            f"{_extract_drive_error_message(init_resp.text or '')}"
        )

    upload_url = init_resp.headers.get("location") or init_resp.headers.get("Location")
    if not upload_url:
        raise RuntimeError("Destination Google Drive did not return a resumable upload Location URL.")

    size_int = max(0, int(total_size))
    if size_int == 0:
        put_resp = await dst_client.put(
            upload_url,
            headers={"Content-Length": "0", "Content-Type": resolved_mime},
            content=b"",
        )
        if put_resp.status_code not in (200, 201):
            raise RuntimeError(
                f"Destination Drive 0-byte upload failed ({put_resp.status_code}): "
                f"{_extract_drive_error_message(put_resp.text or '')}"
            )
        if progress_cb:
            progress_cb(0, 0)
        return put_resp.json()

    eff_chunk = max(65536, int(chunk_size))

    async def _read_source_chunk(start_off: int, end_off: int) -> bytes:
        buf = bytearray()
        async for piece in src_provider.read_range(src_file_id, start_off, end_off):
            if cancel_event and cancel_event.is_set():
                raise asyncio.CancelledError("Transfer cancelled by user.")
            if pause_event is not None:
                await pause_event.wait()
            buf.extend(piece)
        return bytes(buf)

    offset = 0
    final_data: Dict[str, Any] = {}
    prefetch_task: Optional[asyncio.Task[bytes]] = None
    prefetch_offset = -1
    try:
        while offset < size_int:
            if cancel_event and cancel_event.is_set():
                raise asyncio.CancelledError("Transfer cancelled by user.")
            if pause_event is not None:
                await pause_event.wait()

            req_end = min(size_int - 1, offset + eff_chunk - 1)
            if prefetch_task is not None and prefetch_offset == offset:
                chunk = await prefetch_task
                prefetch_task = None
                prefetch_offset = -1
            else:
                if prefetch_task is not None:
                    prefetch_task.cancel()
                    await asyncio.gather(prefetch_task, return_exceptions=True)
                    prefetch_task = None
                    prefetch_offset = -1
                chunk = await _read_source_chunk(offset, req_end)

            if not chunk:
                raise RuntimeError(f"Source Google Drive returned empty chunk at offset {offset} for '{target_name}'.")

            end_byte = offset + len(chunk) - 1
            next_off = end_byte + 1
            if next_off < size_int:
                next_end = min(size_int - 1, next_off + eff_chunk - 1)
                prefetch_offset = next_off
                prefetch_task = asyncio.create_task(_read_source_chunk(next_off, next_end))

            put_headers = {
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {offset}-{end_byte}/{size_int}",
                "Content-Type": resolved_mime,
            }

            put_resp = None
            for attempt in range(max_retries + 1):
                try:
                    put_resp = await dst_client.put(upload_url, headers=put_headers, content=chunk)
                except httpx.TransportError as exc:
                    if attempt < max_retries:
                        await asyncio.sleep(_compute_backoff_delay(attempt, retry_base_delay))
                        continue
                    raise RuntimeError(f"Destination Drive chunk upload failed: {exc}") from exc

                if _is_retryable_drive_error(put_resp.status_code, put_resp.text or "") and attempt < max_retries:
                    await asyncio.sleep(
                        _compute_backoff_delay(attempt, retry_base_delay, put_resp.headers.get("Retry-After"))
                    )
                    continue
                break

            assert put_resp is not None
            if put_resp.status_code == 308:
                range_hdr = put_resp.headers.get("Range") or put_resp.headers.get("range")
                if range_hdr and "-" in range_hdr:
                    offset = int(range_hdr.split("-")[-1]) + 1
                else:
                    offset = end_byte + 1
                if progress_cb:
                    progress_cb(min(offset, size_int), size_int)
                continue
            if put_resp.status_code in (200, 201):
                offset = size_int
                if progress_cb:
                    progress_cb(size_int, size_int)
                try:
                    final_data = put_resp.json()
                except Exception:
                    final_data = {}
                break

            raise RuntimeError(
                f"Destination Drive upload failed ({put_resp.status_code}): "
                f"{_extract_drive_error_message(put_resp.text or '')}"
            )
    finally:
        if prefetch_task is not None:
            prefetch_task.cancel()
            await asyncio.gather(prefetch_task, return_exceptions=True)

    return final_data


class DriveTransferManager:
    """Manages background Drive-to-Drive streaming transfers and publishes live progress."""

    def __init__(self, max_concurrent_files: int = DEFAULT_MAX_CONCURRENT_FILES) -> None:
        self._jobs: Dict[str, Dict[str, Any]] = {}
        self._tasks: Dict[str, asyncio.Task[None]] = {}
        self._cancel_events: Dict[str, asyncio.Event] = {}
        self._pause_events: Dict[str, asyncio.Event] = {}
        self._retry_specs: Dict[str, Dict[str, Any]] = {}
        self._max_concurrent_files = max(1, int(max_concurrent_files))

    def _publish_to_app(self, app: Any, job: Dict[str, Any]) -> None:
        job["updated_at"] = datetime.now(timezone.utc).isoformat()
        snap = dict(job)
        transfers = getattr(getattr(app, "state", None), "transfers", None)
        if isinstance(transfers, dict):
            transfers[job["transfer_id"]] = snap
        broker = getattr(getattr(app, "state", None), "transfer_broker", None)
        if broker is not None:
            if hasattr(broker, "schedule_publish"):
                try:
                    broker.schedule_publish(job["transfer_id"], snap)
                except Exception:
                    pass
            elif hasattr(broker, "set_transfer"):
                try:
                    asyncio.create_task(broker.set_transfer(job["transfer_id"], snap))
                except Exception:
                    pass

    def list_jobs(self, username: str) -> List[Dict[str, Any]]:
        clean_user = (username or "").strip()
        rows = [dict(j) for j in self._jobs.values() if not clean_user or j.get("owner_username") == clean_user]
        rows.sort(key=lambda r: float(r.get("created_at") or 0), reverse=True)
        return rows[:50]

    def pause_job(self, transfer_id: str, username: str, app: Any = None) -> Dict[str, Any]:
        job = self._jobs.get(transfer_id)
        if not job or (username and job.get("owner_username") != username):
            raise KeyError("Drive transfer job not found.")
        pev = self._pause_events.get(transfer_id)
        if pev is not None:
            pev.clear()
        if job.get("status") == "DOWNLOADING":
            job["status"] = "PAUSED"
            job["stage"] = "Paused"
            job["speed_bytes_sec"] = 0
            job["speed_mbs"] = 0.0
            if app is not None:
                self._publish_to_app(app, job)
        return dict(job)

    def resume_job(self, transfer_id: str, username: str, app: Any = None) -> Dict[str, Any]:
        job = self._jobs.get(transfer_id)
        if not job or (username and job.get("owner_username") != username):
            raise KeyError("Drive transfer job not found.")
        pev = self._pause_events.get(transfer_id)
        if pev is not None:
            pev.set()
        if job.get("status") == "PAUSED":
            job["status"] = "DOWNLOADING"
            job["stage"] = f"Resuming {job.get('current_file') or 'transfer'}..."
            if app is not None:
                self._publish_to_app(app, job)
        return dict(job)

    def get_retry_spec(self, transfer_id: str, username: str) -> Dict[str, Any]:
        job = self._jobs.get(transfer_id)
        if not job or (username and job.get("owner_username") != username):
            raise KeyError("Drive transfer job not found.")
        spec = self._retry_specs.get(transfer_id)
        if not spec:
            raise ValueError("Retry metadata unavailable for this job.")
        return dict(spec)

    def cancel_job(self, transfer_id: str, username: str) -> Dict[str, Any]:
        job = self._jobs.get(transfer_id)
        if not job or (username and job.get("owner_username") != username):
            raise KeyError("Drive transfer job not found.")
        pev = self._pause_events.get(transfer_id)
        if pev is not None:
            pev.set()
        ev = self._cancel_events.get(transfer_id)
        if ev is not None:
            ev.set()
        task = self._tasks.get(transfer_id)
        if task is not None and not task.done():
            task.cancel()
        job["status"] = "CANCELLED"
        job["stage"] = "Cancelled"
        job["speed_bytes_sec"] = 0
        job["speed_mbs"] = 0.0
        return dict(job)

    async def start_transfer(
        self,
        *,
        app: Any,
        username: str,
        src_provider: GoogleDriveProvider,
        dst_provider: GoogleDriveProvider,
        src_label: str,
        dst_label: str,
        items: List[Dict[str, Any]],
        dest_folder_id: str = "root",
        mode: str = "copy",
        source_account_id: str = "",
        dest_account_id: str = "",
    ) -> Dict[str, Any]:
        clean_mode = "move" if str(mode).lower() == "move" else "copy"
        transfer_id = f"d2d-{uuid.uuid4().hex[:12]}"
        label_prefix = "Move" if clean_mode == "move" else "Copy"
        title = (
            f"{label_prefix} {items[0].get('name', 'Item')} ({src_label} -> {dst_label})"
            if len(items) == 1
            else f"{label_prefix} {len(items)} items ({src_label} -> {dst_label})"
        )

        initial_total = sum(max(0, int(it.get("size") or 0)) for it in items if not it.get("is_folder"))
        job: Dict[str, Any] = {
            "id": transfer_id,
            "transfer_id": transfer_id,
            "video_id": transfer_id,
            "title": title,
            "source": "DRIVE_TRANSFER",
            "mode": clean_mode,
            "owner_username": username,
            "source_label": src_label,
            "dest_label": dst_label,
            "status": "DOWNLOADING",
            "stage": "Scanning selected files...",
            "percentage": 0.0,
            "downloaded_bytes": 0,
            "total_bytes": initial_total,
            "speed_bytes_sec": 0,
            "speed_mbs": 0.0,
            "eta_seconds": 0,
            "files_completed": 0,
            "files_total": len(items),
            "skipped_docs": 0,
            "current_file": "",
            "created_at": time.time(),
        }
        self._jobs[transfer_id] = job
        cancel_ev = asyncio.Event()
        pause_ev = asyncio.Event()
        pause_ev.set()  # Unpaused by default
        self._cancel_events[transfer_id] = cancel_ev
        self._pause_events[transfer_id] = pause_ev
        if source_account_id and dest_account_id:
            self._retry_specs[transfer_id] = {
                "source_account_id": source_account_id,
                "dest_account_id": dest_account_id,
                "items": [dict(it) for it in items],
                "dest_folder_id": dest_folder_id or "root",
                "mode": clean_mode,
            }
        self._publish_to_app(app, job)

        task = asyncio.create_task(
            self._run_job(
                app=app,
                job=job,
                src_provider=src_provider,
                dst_provider=dst_provider,
                items=items,
                dest_folder_id=dest_folder_id or "root",
                mode=clean_mode,
                cancel_event=cancel_ev,
                pause_event=pause_ev,
            )
        )
        self._tasks[transfer_id] = task
        return dict(job)

    async def _collect_plan(
        self,
        src_provider: GoogleDriveProvider,
        items: List[Dict[str, Any]],
        cancel_event: asyncio.Event,
    ) -> Tuple[List[Tuple[Tuple[str, ...], Dict[str, Any]]], List[Tuple[str, ...]], List[str], int]:
        file_entries: List[Tuple[Tuple[str, ...], Dict[str, Any]]] = []
        folder_paths: List[Tuple[str, ...]] = []
        root_moved_folders: List[str] = []
        skipped_docs = 0
        visited_folders: Set[str] = set()

        async def _walk(folder_id: str, path_parts: Tuple[str, ...]) -> None:
            nonlocal skipped_docs
            if not folder_id or folder_id in visited_folders:
                return
            visited_folders.add(folder_id)
            folder_paths.append(path_parts)
            token = ""
            while True:
                if cancel_event.is_set():
                    raise asyncio.CancelledError()
                page = await browse_drive_folder(src_provider, folder_id=folder_id, page_token=token)
                for child in page["items"]:
                    if child["is_folder"]:
                        await _walk(child["id"], path_parts + (child["name"],))
                    elif child.get("is_workspace_doc"):
                        skipped_docs += 1
                    else:
                        file_entries.append((path_parts, child))
                token = str(page.get("next_page_token") or "")
                if not token:
                    break

        for it in items:
            mime = str(it.get("mime_type") or "")
            is_dir = bool(it.get("is_folder") or mime == DRIVE_FOLDER_MIME)
            if is_dir:
                root_moved_folders.append(str(it["id"]))
                await _walk(str(it["id"]), (str(it.get("name") or "Folder"),))
            elif mime.startswith("application/vnd.google-apps."):
                skipped_docs += 1
            else:
                file_entries.append(((), dict(it)))

        return file_entries, folder_paths, root_moved_folders, skipped_docs

    async def _run_job(
        self,
        *,
        app: Any,
        job: Dict[str, Any],
        src_provider: GoogleDriveProvider,
        dst_provider: GoogleDriveProvider,
        items: List[Dict[str, Any]],
        dest_folder_id: str,
        mode: str,
        cancel_event: asyncio.Event,
        pause_event: Optional[asyncio.Event] = None,
    ) -> None:
        started_at = time.monotonic()
        try:
            file_entries, folder_paths, root_folder_ids, skipped_docs = await self._collect_plan(
                src_provider, items, cancel_event
            )
            total_bytes = sum(max(0, int(f.get("size") or 0)) for _, f in file_entries)
            job["files_total"] = len(file_entries)
            job["total_bytes"] = total_bytes
            job["skipped_docs"] = skipped_docs
            job["stage"] = f"Preparing {len(file_entries)} file(s)..."
            self._publish_to_app(app, job)

            folder_cache: Dict[Tuple[str, ...], str] = {(): dest_folder_id}

            async def _ensure_dest_path(parts: Tuple[str, ...]) -> str:
                if parts in folder_cache:
                    return folder_cache[parts]
                parent_id = await _ensure_dest_path(parts[:-1])
                created = await create_drive_folder(dst_provider, parts[-1], parent_id=parent_id)
                folder_cache[parts] = created["id"]
                return created["id"]

            for path_parts in folder_paths:
                if path_parts:
                    await _ensure_dest_path(path_parts)

            file_bytes_done: Dict[int, int] = {}
            completed_files = 0
            last_publish_ts = 0.0
            sem = asyncio.Semaphore(self._max_concurrent_files)

            def _publish_metrics(*, force: bool = False) -> None:
                nonlocal last_publish_ts
                now = time.monotonic()
                if not force and (now - last_publish_ts) < 0.2:
                    return
                last_publish_ts = now
                now_bytes = sum(file_bytes_done.values())
                if total_bytes > 0:
                    now_bytes = min(total_bytes, now_bytes)
                elapsed = max(0.25, now - started_at)
                bps = now_bytes / elapsed
                rem = max(0, total_bytes - now_bytes)
                pct = (
                    100.0
                    if (completed_files >= len(file_entries) and (total_bytes == 0 or now_bytes >= total_bytes))
                    else (round(min(99.5, (now_bytes / total_bytes) * 100.0), 1) if total_bytes > 0 else 50.0)
                )
                job["downloaded_bytes"] = now_bytes
                job["files_completed"] = completed_files
                job["percentage"] = pct
                job["speed_bytes_sec"] = int(bps)
                job["speed_mbs"] = round(bps / (1024 * 1024), 2)
                job["eta_seconds"] = int(rem / bps) if bps > 0 and total_bytes > 0 else 0
                self._publish_to_app(app, job)

            async def _transfer_one(idx: int, path_parts: Tuple[str, ...], fitem: Dict[str, Any]) -> None:
                nonlocal completed_files
                fsize = max(0, int(fitem.get("size") or 0))
                fname = str(fitem.get("name") or "File")
                target_parent = folder_cache.get(path_parts, dest_folder_id)
                async with sem:
                    if cancel_event.is_set():
                        raise asyncio.CancelledError()
                    if pause_event is not None:
                        await pause_event.wait()
                    job["current_file"] = fname
                    job["stage"] = f"Streaming {fname} ({completed_files + 1}/{len(file_entries)})"
                    _publish_metrics(force=True)

                    def _on_chunk_progress(done_in_file: int, _total_in_file: int) -> None:
                        file_bytes_done[idx] = min(fsize, done_in_file) if fsize > 0 else done_in_file
                        _publish_metrics(force=False)

                    await stream_copy_file(
                        src_provider,
                        dst_provider,
                        str(fitem["id"]),
                        fname,
                        fitem.get("mime_type"),
                        fsize,
                        target_parent,
                        progress_cb=_on_chunk_progress,
                        cancel_event=cancel_event,
                        pause_event=pause_event,
                    )

                    if mode == "move":
                        try:
                            await trash_drive_file(src_provider, str(fitem["id"]))
                        except Exception as exc:
                            logger.warning("Failed to trash source file %s after move: %s", fitem.get("id"), exc)

                    file_bytes_done[idx] = fsize
                    completed_files += 1
                    _publish_metrics(force=True)

            if file_entries:
                await asyncio.gather(*(_transfer_one(idx, pp, fi) for idx, (pp, fi) in enumerate(file_entries)))

            if mode == "move" and skipped_docs == 0:
                for rf_id in root_folder_ids:
                    try:
                        await trash_drive_file(src_provider, rf_id)
                    except Exception as exc:
                        logger.warning("Failed to trash moved source folder %s: %s", rf_id, exc)

            job["status"] = "LOCAL_READY"
            suffix = f" ({skipped_docs} Google Docs skipped)" if skipped_docs > 0 else ""
            job["stage"] = f"Completed {completed_files} file(s){suffix}"
            job["percentage"] = 100.0
            job["speed_bytes_sec"] = 0
            job["speed_mbs"] = 0.0
            job["eta_seconds"] = 0
            self._publish_to_app(app, job)
        except asyncio.CancelledError:
            job["status"] = "CANCELLED"
            job["stage"] = "Cancelled"
            job["speed_bytes_sec"] = 0
            job["speed_mbs"] = 0.0
            self._publish_to_app(app, job)
        except Exception as exc:
            logger.warning("Drive-to-Drive transfer %s failed: %s", job["transfer_id"], exc)
            job["status"] = "FAILED"
            job["stage"] = f"Failed: {exc}"
            job["speed_bytes_sec"] = 0
            job["speed_mbs"] = 0.0
            self._publish_to_app(app, job)
        finally:
            tid = str(job.get("transfer_id") or "")
            self._tasks.pop(tid, None)
            self._cancel_events.pop(tid, None)
            self._pause_events.pop(tid, None)
            if len(self._jobs) > 100:
                finished_ids = [
                    (k, float(v.get("created_at") or 0.0))
                    for k, v in self._jobs.items()
                    if v.get("status") in ("LOCAL_READY", "FAILED", "CANCELLED")
                ]
                finished_ids.sort(key=lambda pair: pair[1])
                for old_tid, _ in finished_ids[: max(0, len(self._jobs) - 100)]:
                    self._jobs.pop(old_tid, None)
                    self._retry_specs.pop(old_tid, None)
            try:
                await src_provider.close()
            except Exception:
                pass
            try:
                await dst_provider.close()
            except Exception:
                pass
