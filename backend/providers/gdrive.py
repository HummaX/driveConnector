"""Google Drive API v3 implementation of StorageProvider protocol."""

import asyncio
from datetime import datetime, timezone
import json
import logging
import mimetypes
import os
from pathlib import Path
import random
import re
import time
from typing import Any, AsyncIterator, Callable, Dict, List, Optional, Tuple, Union

from google.auth.transport.requests import Request as GoogleAuthRequest
from google.oauth2 import service_account
from google.oauth2.credentials import Credentials as OAuthCredentials
import httpx

try:
    import h2  # type: ignore  # noqa: F401
    _HTTP2_AVAILABLE = True
except ImportError:
    _HTTP2_AVAILABLE = False

from backend.providers.base import ConnectionStatus, PageResult, RemoteFileMetadata
from backend.streaming import MIME_MAP

logger = logging.getLogger(__name__)

DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive"]
DRIVE_READONLY_SCOPES = ["https://www.googleapis.com/auth/drive.readonly"]

_RETRYABLE_403_MARKERS = (
    "rateLimitExceeded",
    "userRateLimitExceeded",
    "quotaExceeded",
    "Quota exceeded",
    "Queries",
    "backendError",
    "sharingRateLimitExceeded",
)


_NON_RETRYABLE_403_MARKERS = (
    "storageQuotaExceeded",
    "downloadQuotaExceeded",
    "cannotDownloadAbusiveFile",
    "cannotDownloadFile",
)


def _is_retryable_drive_error(status_code: int, body_text: str) -> bool:
    """Return True for transient Google Drive 403 rate-limit, 429, or 5xx responses."""
    if status_code in (429, 500, 502, 503, 504):
        return True
    body = body_text or ""
    if status_code == 403:
        if any(marker in body for marker in _NON_RETRYABLE_403_MARKERS):
            return False
        return any(marker in body for marker in _RETRYABLE_403_MARKERS)
    return False


def _extract_drive_error_message(body_text: str) -> str:
    """Extract a concise human-readable message from a Google Drive JSON error body."""
    raw = (body_text or "").strip()
    if not raw:
        return "Unknown Google Drive error"
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            msg = (parsed.get("error") or {}).get("message")
            if msg:
                return str(msg).strip()
    except Exception:
        pass
    return raw[:300]


def _compute_backoff_delay(
    attempt: int, base_delay: float, retry_after_header: Optional[str] = None
) -> float:
    """Compute bounded exponential backoff with jitter (respecting Retry-After when numeric)."""
    if retry_after_header:
        try:
            ra = float(str(retry_after_header).strip())
            if ra > 0:
                return min(60.0, max(base_delay, ra))
        except ValueError:
            pass
    exp = min(60.0, float(base_delay) * (2 ** attempt))
    return exp * (0.85 + 0.3 * random.random())


class GoogleDriveProvider:
    """StorageProvider backed by Google Drive API v3."""

    DRIVE_API_BASE = "https://www.googleapis.com/drive/v3"
    DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3"

    def __init__(
        self,
        api_key: Optional[str] = None,
        credentials_json: Optional[Union[Dict[str, Any], str]] = None,
        credentials_file: Optional[Path] = None,
        oauth_token: Optional[Union[Dict[str, Any], str]] = None,
        drive_service: Optional[Any] = None,
        httpx_client: Optional[httpx.AsyncClient] = None,
    ):
        self.api_key = api_key
        self.credentials_json = credentials_json
        self.credentials_file = credentials_file
        self.oauth_token = oauth_token
        self._drive_service = drive_service
        self._http_client = httpx_client
        self._bulk_http_client: Optional[httpx.AsyncClient] = None
        self._injected_http_client = httpx_client is not None
        self._access_token: Optional[str] = None
        self._token_expiry: float = 0.0
        self._creds_obj: Optional[Any] = None
        self._token_lock = asyncio.Lock()

    async def _get_client(self) -> httpx.AsyncClient:
        if self._http_client is None or self._http_client.is_closed:
            self._http_client = httpx.AsyncClient(
                http2=False,
                trust_env=False,
                timeout=httpx.Timeout(30.0, read=300.0, write=300.0),
                follow_redirects=True,
                limits=httpx.Limits(
                    max_connections=100,
                    max_keepalive_connections=40,
                    keepalive_expiry=60.0,
                ),
            )
        return self._http_client

    async def _get_bulk_client(self) -> httpx.AsyncClient:
        """Multi-socket HTTP/1.1 client bypassing VPN proxies for full-speed Drive pulls."""
        if self._injected_http_client and self._http_client is not None and not self._http_client.is_closed:
            return self._http_client
        if self._bulk_http_client is None or self._bulk_http_client.is_closed:
            self._bulk_http_client = httpx.AsyncClient(
                http2=False,
                trust_env=False,
                timeout=httpx.Timeout(30.0, read=300.0, write=300.0),
                follow_redirects=True,
                limits=httpx.Limits(
                    max_connections=32,
                    max_keepalive_connections=16,
                    keepalive_expiry=60.0,
                ),
            )
        return self._bulk_http_client

    async def close(self) -> None:
        if self._http_client is not None and not self._http_client.is_closed:
            await self._http_client.aclose()
        if self._bulk_http_client is not None and not self._bulk_http_client.is_closed:
            await self._bulk_http_client.aclose()

    def _build_credentials(self) -> Optional[Any]:
        if self._creds_obj is not None:
            return self._creds_obj

        if self.credentials_json:
            try:
                info = (
                    json.loads(self.credentials_json)
                    if isinstance(self.credentials_json, str)
                    else self.credentials_json
                )
                if isinstance(info, dict) and info.get("type") == "service_account":
                    self._creds_obj = service_account.Credentials.from_service_account_info(
                        info, scopes=DRIVE_SCOPES
                    )
                    return self._creds_obj
            except Exception as exc:
                logger.warning("Failed to parse service account JSON: %s", exc)

        if self.credentials_file and Path(self.credentials_file).is_file():
            try:
                self._creds_obj = service_account.Credentials.from_service_account_file(
                    str(self.credentials_file), scopes=DRIVE_SCOPES
                )
                return self._creds_obj
            except Exception as exc:
                logger.warning("Failed to load credentials file: %s", exc)

        if self.oauth_token:
            try:
                token_info = (
                    json.loads(self.oauth_token)
                    if isinstance(self.oauth_token, str)
                    else self.oauth_token
                )
                if isinstance(token_info, dict):
                    tok_scopes = token_info.get("scopes") or DRIVE_SCOPES
                    self._creds_obj = OAuthCredentials.from_authorized_user_info(
                        token_info, scopes=tok_scopes
                    )
                    return self._creds_obj
            except Exception as exc:
                logger.warning("Failed to parse OAuth token JSON: %s", exc)

        return None

    async def _ensure_access_token(
        self,
        *,
        force_refresh: bool = False,
        failed_token: Optional[str] = None,
    ) -> Optional[str]:
        if not force_refresh and self._access_token and time.time() < self._token_expiry - 60:
            return self._access_token

        async with self._token_lock:
            # If another coroutine already refreshed away from failed_token, reuse the fresh token
            if (
                force_refresh
                and failed_token
                and self._access_token
                and self._access_token != failed_token
                and time.time() < self._token_expiry - 60
            ):
                return self._access_token
            if not force_refresh and self._access_token and time.time() < self._token_expiry - 60:
                return self._access_token

            creds = self._build_credentials()
            if creds is None:
                return None

            def _refresh_sync() -> Optional[str]:
                if force_refresh or not creds.valid or not creds.token:
                    creds.refresh(GoogleAuthRequest())
                return creds.token

            token = await asyncio.to_thread(_refresh_sync)
            if token:
                self._access_token = token
                expiry = getattr(creds, "expiry", None)
                if expiry is not None:
                    if getattr(expiry, "tzinfo", None) is None:
                        expiry = expiry.replace(tzinfo=timezone.utc)
                    self._token_expiry = expiry.timestamp()
                else:
                    self._token_expiry = time.time() + 3300.0
            return self._access_token

    def _get_auth_headers(self, token: Optional[str] = None) -> Dict[str, str]:
        tok = token if token is not None else self._access_token
        headers = {}
        if tok:
            headers["Authorization"] = f"Bearer {tok}"
        return headers

    def _get_auth_params(self, token: Optional[str] = None) -> Dict[str, str]:
        tok = token if token is not None else self._access_token
        params = {}
        if self.api_key and not tok:
            params["key"] = self.api_key
        return params

    async def get_metadata(self, file_id: str) -> RemoteFileMetadata:
        # If service injected (e.g. Google API client mock)
        if self._drive_service is not None:
            def _sync_get():
                return self._drive_service.files().get(
                    fileId=file_id,
                    fields="id, name, size, mimeType, modifiedTime, md5Checksum, thumbnailLink",
                    supportsAllDrives=True,
                ).execute()
            data = await asyncio.to_thread(_sync_get)
            size = int(data.get("size", 0))
            mod_time = None
            if data.get("modifiedTime"):
                try:
                    mod_time = datetime.fromisoformat(data["modifiedTime"].replace("Z", "+00:00"))
                except Exception:
                    pass
            return RemoteFileMetadata(
                id=data["id"],
                name=data.get("name", file_id),
                size=size,
                mime_type=data.get("mimeType", "video/mp4"),
                modified_time=mod_time,
                md5_checksum=data.get("md5Checksum"),
                thumbnail_url=data.get("thumbnailLink"),
                is_directory=data.get("mimeType") == "application/vnd.google-apps.folder",
            )

        token = await self._ensure_access_token()
        client = await self._get_client()
        url = f"{self.DRIVE_API_BASE}/files/{file_id}"
        resp = None
        refreshed_auth = False
        for attempt in range(3):
            params = self._get_auth_params(token)
            params["fields"] = "id, name, size, mimeType, modifiedTime, md5Checksum, thumbnailLink"
            params["supportsAllDrives"] = "true"
            resp = await client.get(url, params=params, headers=self._get_auth_headers(token))
            if resp.status_code == 401 and not refreshed_auth:
                refreshed_auth = True
                token = await self._ensure_access_token(force_refresh=True, failed_token=token) or token
                continue
            if resp.status_code in (429, 500, 502, 503, 504) and attempt < 2:
                await asyncio.sleep(_compute_backoff_delay(attempt, 0.5, resp.headers.get("Retry-After")))
                continue
            break
        assert resp is not None
        if resp.status_code == 404:
            raise FileNotFoundError(f"Google Drive file not found: {file_id}")
        resp.raise_for_status()
        data = resp.json()

        size = int(data.get("size", 0))
        mod_time = None
        if data.get("modifiedTime"):
            try:
                mod_time = datetime.fromisoformat(data["modifiedTime"].replace("Z", "+00:00"))
            except Exception:
                pass

        return RemoteFileMetadata(
            id=data["id"],
            name=data.get("name", file_id),
            size=size,
            mime_type=data.get("mimeType", "video/mp4"),
            modified_time=mod_time,
            md5_checksum=data.get("md5Checksum"),
            thumbnail_url=data.get("thumbnailLink"),
            is_directory=data.get("mimeType") == "application/vnd.google-apps.folder",
        )

    async def read_range(
        self,
        file_id: str,
        start: int,
        end: int,
        *,
        bulk: bool = False,
        chunk_size: int = 128 * 1024,
    ) -> AsyncIterator[bytes]:
        """Pipes byte range directly from Drive media endpoint using Range header."""
        if self._drive_service is not None and hasattr(self._drive_service, "get_media"):
            def _sync_media():
                req = self._drive_service.get_media(fileId=file_id)
                return req.execute()
            data = await asyncio.to_thread(_sync_media)
            sliced = data[start : end + 1]
            c_sz = 64 * 1024
            for i in range(0, len(sliced), c_sz):
                yield sliced[i : i + c_sz]
            return

        client = await (self._get_bulk_client() if bulk else self._get_client())
        url = f"{self.DRIVE_API_BASE}/files/{file_id}"
        eff_chunk = max(16 * 1024, int(chunk_size))

        force_refresh_next = False
        last_failed_token: Optional[str] = None
        for attempt in range(4):
            tok = await self._ensure_access_token(
                force_refresh=force_refresh_next,
                failed_token=last_failed_token,
            )
            force_refresh_next = False
            params = self._get_auth_params(tok)
            params["alt"] = "media"
            params["supportsAllDrives"] = "true"

            headers = self._get_auth_headers(tok)
            headers["Range"] = f"bytes={start}-{end}"

            sent_any = False
            try:
                async with client.stream("GET", url, params=params, headers=headers) as resp:
                    if resp.status_code == 401 and attempt < 2:
                        force_refresh_next = True
                        last_failed_token = tok
                        continue
                    if resp.status_code not in (200, 206):
                        raw_body = await resp.aread()
                        body_txt = raw_body.decode("utf-8", errors="ignore")
                        if attempt < 3 and _is_retryable_drive_error(resp.status_code, body_txt):
                            delay = _compute_backoff_delay(attempt, 0.6, resp.headers.get("Retry-After"))
                            await asyncio.sleep(delay)
                            continue
                        resp.raise_for_status()
                    async for chunk in resp.aiter_bytes(chunk_size=eff_chunk):
                        sent_any = True
                        yield chunk
                    return
            except httpx.TransportError:
                if attempt < 2 and not sent_any:
                    await asyncio.sleep(_compute_backoff_delay(attempt, 0.25))
                    continue
                raise

    async def download_file(
        self,
        file_id: str,
        dest_path: Path,
        progress_cb: Optional[Callable[[int, int], None]] = None,
        *,
        max_concurrency: int = 6,
        part_size: int = 32 * 1024 * 1024,
        max_retries: int = 5,
    ) -> int:
        """Download a Google Drive file via multi-socket HTTP/1.1 parallel Range workers."""
        dest_path = Path(dest_path).resolve()
        dest_path.parent.mkdir(parents=True, exist_ok=True)

        meta = await self.get_metadata(file_id)
        total_size = max(0, int(meta.size or 0))
        if total_size == 0:
            await asyncio.to_thread(dest_path.write_bytes, b"")
            if progress_cb:
                progress_cb(0, 0)
            return 0

        use_bulk_kwargs = getattr(self.read_range, "__func__", None) is GoogleDriveProvider.read_range

        def _iter_range(s: int, e: int) -> AsyncIterator[bytes]:
            if use_bulk_kwargs:
                return self.read_range(file_id, s, e, bulk=True, chunk_size=512 * 1024)
            return self.read_range(file_id, s, e)

        eff_part = max(65536, int(part_size))
        eff_conc = max(1, int(max_concurrency))
        if total_size <= eff_part or eff_conc <= 1 or self._drive_service is not None:
            bytes_downloaded = 0
            fh = await asyncio.to_thread(open, dest_path, "wb")
            try:
                async for chunk in _iter_range(0, total_size - 1):
                    await asyncio.to_thread(fh.write, chunk)
                    bytes_downloaded += len(chunk)
                    if progress_cb:
                        progress_cb(min(bytes_downloaded, total_size), total_size)
            finally:
                await asyncio.to_thread(fh.close)
            return bytes_downloaded

        def _preallocate_file() -> Any:
            fobj = open(dest_path, "w+b")
            fobj.truncate(total_size)
            return fobj

        fh = await asyncio.to_thread(_preallocate_file)
        fd = fh.fileno()
        can_pwrite = hasattr(os, "pwrite")
        write_lock = asyncio.Lock()
        sem = asyncio.Semaphore(eff_conc)
        bytes_downloaded = 0
        flush_threshold = 4 * 1024 * 1024
        ranges: List[Tuple[int, int]] = [
            (s, min(total_size - 1, s + eff_part - 1)) for s in range(0, total_size, eff_part)
        ]

        async def _write_at(pos: int, data: bytes) -> None:
            if can_pwrite:
                def _do_pwrite() -> None:
                    view = memoryview(data)
                    written = 0
                    while written < len(view):
                        n = os.pwrite(fd, view[written:], pos + written)  # type: ignore[attr-defined]
                        if n <= 0:
                            raise OSError("pwrite wrote 0 bytes")
                        written += n
                await asyncio.to_thread(_do_pwrite)
                return
            async with write_lock:
                def _do_write() -> None:
                    fh.seek(pos)
                    fh.write(data)
                await asyncio.to_thread(_do_write)

        async def _download_part(start: int, end: int) -> None:
            nonlocal bytes_downloaded
            part_len = end - start + 1
            async with sem:
                for attempt in range(max_retries + 1):
                    cur_offset = start
                    try:
                        buf = bytearray()
                        async for piece in _iter_range(start, end):
                            buf.extend(piece)
                            if len(buf) >= flush_threshold:
                                block = bytes(buf)
                                buf.clear()
                                await _write_at(cur_offset, block)
                                cur_offset += len(block)
                                bytes_downloaded += len(block)
                                if progress_cb:
                                    progress_cb(min(bytes_downloaded, total_size), total_size)
                        if buf:
                            block = bytes(buf)
                            await _write_at(cur_offset, block)
                            cur_offset += len(block)
                            bytes_downloaded += len(block)
                            if progress_cb:
                                progress_cb(min(bytes_downloaded, total_size), total_size)
                        if cur_offset - start < part_len:
                            raise RuntimeError(
                                f"Truncated range {start}-{end}: got {cur_offset - start}/{part_len} bytes"
                            )
                        return
                    except Exception as exc:
                        written_so_far = cur_offset - start
                        if written_so_far > 0:
                            bytes_downloaded = max(0, bytes_downloaded - written_so_far)
                        retry_after: Optional[str] = None
                        if isinstance(exc, httpx.HTTPStatusError):
                            sc = exc.response.status_code
                            body_txt = ""
                            try:
                                body_txt = exc.response.text or ""
                            except Exception:
                                pass
                            retry_after = exc.response.headers.get("Retry-After")
                            if sc == 404 or not _is_retryable_drive_error(sc, body_txt):
                                raise RuntimeError(f"Drive download failed ({sc}): {_extract_drive_error_message(body_txt)}") from exc
                        if attempt >= max_retries:
                            raise RuntimeError(f"Parallel Drive download failed ({start}-{end}): {exc}") from exc
                        await asyncio.sleep(_compute_backoff_delay(attempt, 1.5, retry_after))

        tasks = [asyncio.create_task(_download_part(s, e)) for s, e in ranges]
        try:
            await asyncio.gather(*tasks)
        except BaseException:
            for t in tasks:
                if not t.done():
                    t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            raise
        finally:
            await asyncio.to_thread(fh.close)

        return total_size

    async def upload_file(
        self,
        src_path: Path,
        filename: Optional[str] = None,
        folder_id: Optional[str] = None,
        mime_type: Optional[str] = None,
        progress_cb: Optional[Callable[[int, int], None]] = None,
        chunk_size: int = 32 * 1024 * 1024,
        status_cb: Optional[Callable[[str], None]] = None,
        max_retries: int = 8,
        retry_base_delay: float = 2.0,
    ) -> Dict[str, Any]:
        """Stream a local file to Google Drive via Resumable Upload API with rate-limit retries."""
        path_obj = Path(src_path).resolve()
        if not path_obj.is_file():
            raise FileNotFoundError(f"Local file not found: {path_obj}")

        token = await self._ensure_access_token()
        if not token:
            raise PermissionError(
                "Uploading to Google Drive requires Google Sign-In or Gmail OAuth."
            )

        total_size = path_obj.stat().st_size
        target_name = (filename or path_obj.name).strip() or path_obj.name
        resolved_mime = mime_type or MIME_MAP.get(path_obj.suffix.lower()) or mimetypes.guess_type(target_name)[0] or "video/mp4"

        meta_body: Dict[str, Any] = {"name": target_name}
        if folder_id and str(folder_id).strip().lower() != "root":
            meta_body["parents"] = [str(folder_id).strip()]

        client = await self._get_client()
        init_url = f"{self.DRIVE_UPLOAD_BASE}/files?uploadType=resumable&supportsAllDrives=true"

        init_resp = None
        refreshed_auth = False
        for attempt in range(max_retries + 1):
            init_headers = {
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json; charset=UTF-8",
                "X-Upload-Content-Type": resolved_mime,
                "X-Upload-Content-Length": str(total_size),
            }
            try:
                init_resp = await client.post(init_url, headers=init_headers, json=meta_body)
            except httpx.TransportError as exc:
                if attempt < max_retries:
                    delay = _compute_backoff_delay(attempt, retry_base_delay)
                    if status_cb:
                        status_cb(f"Network hiccup — retrying in {max(1, int(round(delay)))}s...")
                    await asyncio.sleep(delay)
                    continue
                raise RuntimeError(f"Drive resumable upload init failed: {exc}") from exc

            if init_resp.status_code == 401 and not refreshed_auth:
                refreshed_auth = True
                token = await self._ensure_access_token(force_refresh=True, failed_token=token) or token
                continue

            if init_resp.status_code == 403 and "storageQuotaExceeded" in (init_resp.text or ""):
                raise RuntimeError(
                    "Google Service Accounts have 0 GB storage on personal Gmail. "
                    "Use Google Sign-In or Gmail OAuth in Drive Sync to upload to your personal Google Drive."
                )

            if _is_retryable_drive_error(init_resp.status_code, init_resp.text or "") and attempt < max_retries:
                delay = _compute_backoff_delay(
                    attempt,
                    retry_base_delay,
                    init_resp.headers.get("Retry-After") if hasattr(init_resp, "headers") else None,
                )
                if status_cb:
                    status_cb(f"Google Drive rate limit — retrying in {max(1, int(round(delay)))}s...")
                await asyncio.sleep(delay)
                continue
            break

        assert init_resp is not None
        if init_resp.status_code >= 400:
            raise RuntimeError(
                f"Drive resumable upload init failed ({init_resp.status_code}): "
                f"{_extract_drive_error_message(init_resp.text or '')}"
            )

        upload_url = init_resp.headers.get("location") or init_resp.headers.get("Location")
        if not upload_url:
            raise RuntimeError("Google Drive did not return a resumable upload Location URL.")

        if total_size == 0:
            put_resp = await client.put(
                upload_url,
                headers={"Content-Length": "0", "Content-Type": resolved_mime},
                content=b"",
            )
            if put_resp.status_code == 403 and "storageQuotaExceeded" in (put_resp.text or ""):
                raise RuntimeError(
                    "Google Service Accounts have 0 GB storage on personal Gmail. "
                    "Use Google Sign-In or Gmail OAuth in Drive Sync to upload to your personal Google Drive."
                )
            if put_resp.status_code not in (200, 201):
                raise RuntimeError(
                    f"Drive upload failed ({put_resp.status_code}): "
                    f"{_extract_drive_error_message(put_resp.text or '')}"
                )
            if progress_cb:
                progress_cb(0, 0)
            return put_resp.json()

        offset = 0
        final_data: Dict[str, Any] = {}
        fh = await asyncio.to_thread(open, path_obj, "rb")
        prefetch_task: Optional[asyncio.Task[bytes]] = None
        prefetch_offset = -1

        def _read_chunk_at(pos: int, size: int) -> bytes:
            fh.seek(pos)
            return fh.read(size)

        try:
            while offset < total_size:
                if prefetch_task is not None and prefetch_offset == offset:
                    chunk = await prefetch_task
                    prefetch_task = None
                    prefetch_offset = -1
                else:
                    if prefetch_task is not None:
                        await asyncio.gather(prefetch_task, return_exceptions=True)
                        prefetch_task = None
                        prefetch_offset = -1
                    chunk = await asyncio.to_thread(_read_chunk_at, offset, chunk_size)

                if not chunk:
                    break
                end_byte = offset + len(chunk) - 1
                next_off = offset + len(chunk)
                if next_off < total_size:
                    prefetch_offset = next_off
                    prefetch_task = asyncio.create_task(
                        asyncio.to_thread(_read_chunk_at, next_off, chunk_size)
                    )
                put_headers = {
                    "Content-Length": str(len(chunk)),
                    "Content-Range": f"bytes {offset}-{end_byte}/{total_size}",
                    "Content-Type": resolved_mime,
                }

                put_resp = None
                had_retry = False
                for attempt in range(max_retries + 1):
                    try:
                        put_resp = await client.put(upload_url, headers=put_headers, content=chunk)
                    except httpx.TransportError as exc:
                        if attempt < max_retries:
                            had_retry = True
                            delay = _compute_backoff_delay(attempt, retry_base_delay)
                            if status_cb:
                                status_cb(
                                    f"Network hiccup — retrying in {max(1, int(round(delay)))}s ({attempt + 1}/{max_retries})..."
                                )
                            await asyncio.sleep(delay)
                            continue
                        raise RuntimeError(f"Drive chunk upload failed: {exc}") from exc

                    if put_resp.status_code == 403 and "storageQuotaExceeded" in (put_resp.text or ""):
                        raise RuntimeError(
                            "Google Service Accounts have 0 GB storage on personal Gmail. "
                            "Use Google Sign-In or Gmail OAuth in Drive Sync to upload to your personal Google Drive."
                        )

                    if _is_retryable_drive_error(put_resp.status_code, put_resp.text or "") and attempt < max_retries:
                        had_retry = True
                        delay = _compute_backoff_delay(
                            attempt,
                            retry_base_delay,
                            put_resp.headers.get("Retry-After") if hasattr(put_resp, "headers") else None,
                        )
                        if status_cb:
                            status_cb(
                                f"Google Drive rate limit — retrying in {max(1, int(round(delay)))}s ({attempt + 1}/{max_retries})..."
                            )
                        await asyncio.sleep(delay)
                        continue
                    break

                assert put_resp is not None
                if had_retry and status_cb and put_resp.status_code in (200, 201, 308):
                    status_cb("Uploading to Google Drive...")

                if put_resp.status_code in (200, 201):
                    final_data = put_resp.json() if put_resp.text else {}
                    offset = total_size
                    if progress_cb:
                        progress_cb(offset, total_size)
                    break
                if put_resp.status_code == 308:
                    range_hdr = (
                        put_resp.headers.get("range") or put_resp.headers.get("Range")
                        if hasattr(put_resp, "headers")
                        else None
                    )
                    m_range = re.search(r"bytes=0-(\d+)", str(range_hdr or ""))
                    if m_range:
                        offset = max(offset + 1, int(m_range.group(1)) + 1)
                    else:
                        offset += len(chunk)
                    if progress_cb:
                        progress_cb(offset, total_size)
                    continue

                raise RuntimeError(
                    f"Drive chunk upload failed ({put_resp.status_code}): "
                    f"{_extract_drive_error_message(put_resp.text or '')}"
                )
        finally:
            if prefetch_task is not None:
                await asyncio.gather(prefetch_task, return_exceptions=True)
            await asyncio.to_thread(fh.close)

        return final_data or {"id": "", "name": target_name, "size": total_size}

    async def list_items(
        self, folder_id: Optional[str] = None, page_token: Optional[str] = None
    ) -> PageResult:
        if self._drive_service is not None:
            def _sync_list():
                query = "trashed = false"
                if folder_id:
                    safe_fid = str(folder_id).replace("\\", "\\\\").replace("'", "\\'")
                    query += f" and '{safe_fid}' in parents"
                req = self._drive_service.files().list(
                    q=query,
                    pageSize=100,
                    pageToken=page_token,
                    fields="files(id, name, size, mimeType, modifiedTime, md5Checksum, thumbnailLink), nextPageToken",
                    supportsAllDrives=True,
                    includeItemsFromAllDrives=True,
                )
                return req.execute()

            data = await asyncio.to_thread(_sync_list)
            items = []
            for f in data.get("files", []):
                items.append(
                    RemoteFileMetadata(
                        id=f["id"],
                        name=f.get("name", f["id"]),
                        size=int(f.get("size", 0)),
                        mime_type=f.get("mimeType", "video/mp4"),
                        thumbnail_url=f.get("thumbnailLink"),
                        md5_checksum=f.get("md5Checksum"),
                        is_directory=f.get("mimeType") == "application/vnd.google-apps.folder",
                    )
                )
            return PageResult(items=items, next_page_token=data.get("nextPageToken"))

        await self._ensure_access_token()
        client = await self._get_client()
        url = f"{self.DRIVE_API_BASE}/files"
        params = self._get_auth_params()
        query = "trashed = false"
        if folder_id:
            safe_fid = str(folder_id).replace("\\", "\\\\").replace("'", "\\'")
            query += f" and '{safe_fid}' in parents"
        params["q"] = query
        params["pageSize"] = "100"
        params["fields"] = "files(id, name, size, mimeType, modifiedTime, md5Checksum, thumbnailLink), nextPageToken"
        params["supportsAllDrives"] = "true"
        params["includeItemsFromAllDrives"] = "true"
        if page_token:
            params["pageToken"] = page_token

        resp = await client.get(url, params=params, headers=self._get_auth_headers())
        resp.raise_for_status()
        data = resp.json()

        items = []
        for f in data.get("files", []):
            items.append(
                RemoteFileMetadata(
                    id=f["id"],
                    name=f.get("name", f["id"]),
                    size=int(f.get("size", 0)),
                    mime_type=f.get("mimeType", "video/mp4"),
                    thumbnail_url=f.get("thumbnailLink"),
                    md5_checksum=f.get("md5Checksum"),
                    is_directory=f.get("mimeType") == "application/vnd.google-apps.folder",
                )
            )
        return PageResult(items=items, next_page_token=data.get("nextPageToken"))

    async def test_connection(self) -> ConnectionStatus:
        t0 = time.perf_counter()
        try:
            if self._drive_service is not None:
                def _sync_test():
                    return self._drive_service.files().list(pageSize=1).execute()
                await asyncio.to_thread(_sync_test)
                latency = (time.perf_counter() - t0) * 1000.0
                return ConnectionStatus(
                    connected=True,
                    message="Google Drive service connected",
                    latency_ms=latency,
                    storage_type="gdrive",
                )

            await self._ensure_access_token()
            client = await self._get_client()
            url = f"{self.DRIVE_API_BASE}/about"
            params = self._get_auth_params()
            params["fields"] = "user"
            resp = await client.get(url, params=params, headers=self._get_auth_headers())
            latency = (time.perf_counter() - t0) * 1000.0
            if resp.status_code == 200:
                return ConnectionStatus(
                    connected=True,
                    message="Google Drive API connected successfully",
                    latency_ms=latency,
                    storage_type="gdrive",
                )
            return ConnectionStatus(
                connected=False,
                message=f"Drive API returned HTTP {resp.status_code}",
                latency_ms=latency,
                storage_type="gdrive",
            )
        except Exception as e:
            latency = (time.perf_counter() - t0) * 1000.0
            return ConnectionStatus(
                connected=False,
                message=f"Connection error: {str(e)}",
                latency_ms=latency,
                storage_type="gdrive",
            )
