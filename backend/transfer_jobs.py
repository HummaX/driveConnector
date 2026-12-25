"""Transfer job executors shared by the Redis worker and the in-process fallback.

Every runner publishes live progress through ``TransferJobBroker`` so connected
browsers receive Server-Sent Events regardless of which process does the work.
"""

import asyncio
from datetime import datetime
import json
import logging
import os
from pathlib import Path
import re
import shutil
import sys
import time
from typing import Any, Dict, List, Optional
from urllib.parse import urljoin, urlparse
import uuid

import httpx

try:
    import backend.drive_accounts as drive_accounts
    import backend.drive_catalog as drive_catalog
    from backend.downloader import validate_external_url
    from backend.providers.gdrive import GoogleDriveProvider
except ImportError:  # pragma: no cover - script-style imports
    import drive_accounts  # type: ignore
    import drive_catalog  # type: ignore
    from downloader import validate_external_url  # type: ignore
    from providers.gdrive import GoogleDriveProvider  # type: ignore

logger = logging.getLogger("driveconnector.jobs")

MEDIA_EXTENSIONS = {".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".ts"}


class LiveTransfer(dict):
    """Transfer dict that publishes a snapshot through the broker on every update."""

    def __init__(self, broker: Any, transfer_id: str, initial: Optional[Dict[str, Any]] = None):
        super().__init__(initial or {})
        self._broker = broker
        self._transfer_id = transfer_id

    def update(self, *args: Any, **kwargs: Any) -> None:  # type: ignore[override]
        super().update(*args, **kwargs)
        self["updated_at"] = datetime.utcnow().isoformat()
        self._broker.schedule_publish(self._transfer_id, dict(self))

    def __setitem__(self, key: Any, value: Any) -> None:
        super().__setitem__(key, value)


async def _live_entry(broker: Any, transfer_id: str, fallback: Dict[str, Any]) -> LiveTransfer:
    current = await broker.get_transfer(transfer_id)
    return LiveTransfer(broker, transfer_id, current or fallback)


async def build_cloud_provider(
    app_settings: Any,
    username: Optional[str],
    drive_client: Any = None,
    *,
    repo: Any = None,
    account_id: Optional[str] = None,
    account_email: Optional[str] = None,
) -> Optional[GoogleDriveProvider]:
    """Create the user's Google Drive provider without needing an HTTP request."""
    clean_acct_id = (account_id or "").strip()
    clean_acct_email = (account_email or "").strip().lower()
    if repo is not None and username and ((clean_acct_id and clean_acct_id != "primary") or clean_acct_email):
        try:
            accts = await drive_accounts.list_drive_accounts(repo, username, include_secrets=True)
            for acct in accts:
                if acct.get("is_primary"):
                    continue
                a_id = str(acct.get("account_id") or "").strip()
                a_em = str(acct.get("email") or "").strip().lower()
                if (clean_acct_id and a_id == clean_acct_id) or (clean_acct_email and a_em == clean_acct_email):
                    return drive_accounts.build_provider_for_account(acct)
        except Exception as exc:  # noqa: BLE001
            logger.debug("Secondary Drive lookup skipped in job worker: %s", exc)

    cfg = await drive_catalog.get_drive_config(username=username)
    auth_type = str(cfg.get("auth_type") or "").strip().lower()
    api_key = (cfg.get("api_key") or ("" if username else app_settings.GOOGLE_API_KEY) or "").strip() or None
    sa_json = cfg.get("service_account_json") or None
    oauth_token = cfg.get("oauth_token") or None

    cred_path = Path(app_settings.GOOGLE_CREDENTIALS_FILE)
    credentials_file = cred_path if (not username and cred_path.is_file()) else None

    if drive_client is None and not (api_key or sa_json or oauth_token or credentials_file):
        return None

    if auth_type == "oauth" and oauth_token:
        return GoogleDriveProvider(oauth_token=oauth_token, drive_service=drive_client)
    if auth_type == "service_account" and (sa_json or credentials_file):
        return GoogleDriveProvider(
            credentials_json=sa_json, credentials_file=credentials_file, drive_service=drive_client
        )
    if auth_type == "api_key" and api_key:
        return GoogleDriveProvider(api_key=api_key, drive_service=drive_client)
    return GoogleDriveProvider(
        api_key=api_key,
        credentials_json=sa_json,
        credentials_file=credentials_file,
        oauth_token=oauth_token,
        drive_service=drive_client,
    )


def _idle_progress(**extra: Any) -> Dict[str, Any]:
    base = {
        "speed_bytes_sec": 0,
        "speed_mbs": 0.0,
        "eta_seconds": 0,
        "updated_at": datetime.utcnow().isoformat(),
    }
    base.update(extra)
    return base


class _ProgressTracker:
    """Throttled speed/ETA tracker producing transfer update dictionaries."""

    def __init__(self) -> None:
        self.last_t = time.monotonic()
        self.last_b = 0

    def sample(self, done: int, total: int, stage: Optional[str] = None) -> Optional[Dict[str, Any]]:
        now = time.monotonic()
        dt = now - self.last_t
        if dt < 0.25 and not (total > 0 and done >= total):
            return None
        bps = (done - self.last_b) / dt if dt > 0 else 0.0
        pct = round((done / total) * 100.0, 1) if total > 0 else 0.0
        eta = int((total - done) / bps) if bps > 0 and total > done else 0
        self.last_t = now
        self.last_b = done
        update: Dict[str, Any] = {
            "downloaded_bytes": done,
            "total_bytes": total,
            "speed_bytes_sec": int(bps),
            "speed_mbs": round(bps / (1024 * 1024), 2) if bps > 0 else 0.0,
            "eta_seconds": eta,
            "percentage": min(100.0, pct),
            "updated_at": datetime.utcnow().isoformat(),
        }
        if stage:
            update["stage"] = stage
        return update


def _find_local_media(app_settings: Any, video: Dict[str, Any], video_id: str) -> Optional[Path]:
    if video.get("local_path"):
        cand = Path(video["local_path"])
        if cand.is_file():
            return cand
    for ext in MEDIA_EXTENSIONS:
        cand = app_settings.videos_dir / f"{video_id}{ext}"
        if cand.is_file():
            return cand
    return None


# ---------------------------------------------------------------------- extract metadata
async def run_extract_metadata_job(
    repo: Any,
    app_settings: Any,
    broker: Any,
    payload: Dict[str, Any],
) -> None:
    """Probe media, build posters/tracks/sprites and mark the transfer ready."""
    try:
        from backend.routes.media import _extract_and_save_metadata
    except ImportError:  # pragma: no cover
        from routes.media import _extract_and_save_metadata  # type: ignore

    video_id = payload["video_id"]
    transfer_id = payload.get("transfer_id") or video_id
    local_path = Path(payload["local_path"])
    entry = await _live_entry(
        broker,
        transfer_id,
        {
            "video_id": transfer_id,
            "owner_username": payload.get("owner_username"),
            "title": payload.get("title") or local_path.stem,
            "source": payload.get("source") or "UPLOAD",
            "status": "PROCESSING",
        },
    )
    entry.update({"status": "PROCESSING", "stage": "Probing streams & generating media assets"})
    try:
        await _extract_and_save_metadata(repo, app_settings, video_id, local_path, transfer_entry=entry)
        await repo.update_video(video_id, {"status": "LOCAL_READY"})
        entry.update({"status": "LOCAL_READY", "stage": "Ready to stream", "percentage": 100.0})
    except Exception as exc:  # noqa: BLE001
        logger.error("Metadata job failed for %s: %s", video_id, exc)
        entry.update({"status": "FAILED", "stage": "Processing failed", "error": str(exc)})
        raise


# ---------------------------------------------------------------------- Drive download
async def run_download_drive_job(
    repo: Any,
    app_settings: Any,
    broker: Any,
    payload: Dict[str, Any],
    provider_override: Any = None,
) -> None:
    video_id = payload["video_id"]
    username = payload.get("owner_username") or None
    drive_file_id = payload["drive_file_id"]
    dest_path = Path(payload["dest_path"])
    entry = await _live_entry(
        broker,
        video_id,
        {
            "video_id": video_id,
            "owner_username": username,
            "title": payload.get("title") or video_id,
            "source": "GDRIVE",
            "status": "DOWNLOADING",
            "stage": "Downloading from Google Drive",
            "total_bytes": int(payload.get("file_size_bytes") or 0),
        },
    )
    part_path = dest_path.parent / f"{video_id}.{uuid.uuid4().hex}.part"
    tracker = _ProgressTracker()
    entry.update({"status": "DOWNLOADING", "error": None})
    provider = None
    created_provider = False
    try:
        if provider_override is not None:
            provider = provider_override
        else:
            provider = await build_cloud_provider(
                app_settings,
                username,
                repo=repo,
                account_id=payload.get("drive_account_id"),
                account_email=payload.get("drive_account_email"),
            )
            created_provider = provider is not None
        if provider is None:
            raise RuntimeError("Google Drive credentials are not configured.")

        def _progress(done: int, total: int) -> None:
            upd = tracker.sample(done, total)
            if upd:
                entry.update(upd)

        written = await provider.download_file(drive_file_id, part_path, progress_cb=_progress)
        await asyncio.to_thread(os.replace, str(part_path), str(dest_path))
        await repo.update_video(
            video_id,
            {"status": "LOCAL_READY", "local_path": str(dest_path), "file_size_bytes": written},
        )
        entry.update(
            {
                "status": "LOCAL_READY",
                "stage": "Ready to stream",
                "downloaded_bytes": written,
                "total_bytes": written,
                "percentage": 100.0,
                **_idle_progress(),
            }
        )
        try:
            from backend.routes.media import _extract_and_save_metadata
        except ImportError:  # pragma: no cover
            from routes.media import _extract_and_save_metadata  # type: ignore
        try:
            await _extract_and_save_metadata(repo, app_settings, video_id, dest_path)
        except Exception as meta_exc:  # noqa: BLE001
            logger.debug("Post-download metadata enrichment skipped for %s: %s", video_id, meta_exc)
    except Exception as exc:  # noqa: BLE001
        logger.error("Cloud download failed for %s: %s", video_id, exc)
        try:
            if part_path.exists():
                part_path.unlink()
        except OSError:
            pass
        await repo.update_video(video_id, {"status": "REMOTE_ONLY"})
        entry.update(_idle_progress(status="FAILED", stage="Download failed", error=str(exc)))
        raise
    finally:
        if created_provider and provider is not None and hasattr(provider, "close"):
            try:
                await provider.close()
            except Exception:
                pass


# ---------------------------------------------------------------------- Drive upload
async def run_upload_drive_job(
    repo: Any,
    app_settings: Any,
    broker: Any,
    payload: Dict[str, Any],
    provider_override: Any = None,
) -> None:
    import inspect

    video_id = payload["video_id"]
    transfer_id = payload["transfer_id"]
    username = payload.get("owner_username") or None
    local_path = Path(payload["local_path"])
    file_size = int(payload.get("file_size_bytes") or (local_path.stat().st_size if local_path.exists() else 0))
    entry = await _live_entry(
        broker,
        transfer_id,
        {
            "video_id": transfer_id,
            "owner_username": username,
            "title": f"Drive Upload · {payload.get('title') or video_id}",
            "source": "GDRIVE_UPLOAD",
            "is_hidden": bool(payload.get("is_hidden", False)),
            "status": "DOWNLOADING",
            "stage": "Starting Google Drive upload...",
            "total_bytes": file_size,
        },
    )
    tracker = _ProgressTracker()
    entry.update({"status": "DOWNLOADING", "error": None})
    provider = None
    created_provider = False
    req_acct = str(payload.get("account_id") or "").strip()
    try:
        if provider_override is not None:
            provider = provider_override
            created_provider = bool(payload.get("close_provider_override", False))
        elif req_acct and req_acct != "primary":
            acct = await drive_accounts.get_drive_account(repo, username or "", req_acct)
            provider = drive_accounts.build_provider_for_account(acct)
            created_provider = provider is not None
        else:
            provider = await build_cloud_provider(app_settings, username)
            created_provider = provider is not None
        if provider is None or not hasattr(provider, "upload_file"):
            raise RuntimeError("Google Drive is not configured.")

        def _on_progress(sent: int, total: int) -> None:
            upd = tracker.sample(sent, total, stage="Uploading to Google Drive...")
            if upd:
                entry.update(upd)

        def _on_status(stage_text: str) -> None:
            entry.update(_idle_progress(stage=stage_text))

        kwargs: Dict[str, Any] = {
            "filename": payload["upload_name"],
            "folder_id": payload.get("folder_id"),
            "progress_cb": _on_progress,
        }
        if "status_cb" in inspect.signature(provider.upload_file).parameters:
            kwargs["status_cb"] = _on_status
        res = await provider.upload_file(local_path, **kwargs)
        drive_id = str(res.get("id") or "").strip()
        updates: Dict[str, Any] = {"source": "GDRIVE"}
        if drive_id:
            updates["drive_file_id"] = drive_id
        if payload.get("delete_local") and local_path.is_file():
            try:
                local_path.unlink()
                updates["local_path"] = None
                updates["status"] = "REMOTE_ONLY"
            except OSError:
                pass
        await repo.update_video(video_id, updates)
        entry.update(
            _idle_progress(
                status="LOCAL_READY",
                stage="Uploaded to Google Drive",
                downloaded_bytes=file_size,
                total_bytes=file_size,
                percentage=100.0,
            )
        )
    except Exception as exc:  # noqa: BLE001
        logger.error("Drive upload failed for %s: %s", video_id, exc)
        entry.update(_idle_progress(status="FAILED", stage="Drive upload failed", error=str(exc)))
        raise
    finally:
        if created_provider and provider is not None and hasattr(provider, "close"):
            try:
                await provider.close()
            except Exception:
                pass


# ---------------------------------------------------------------------- URL download
_ALLOWED_INGEST_HEADERS = {
    "referer": "Referer",
    "user-agent": "User-Agent",
    "origin": "Origin",
    "cookie": "Cookie",
    "accept-language": "Accept-Language",
}


def _sanitize_http_headers(raw: Optional[Dict[str, Any]]) -> Dict[str, str]:
    """Allow only safe HTTP header names and strip CRLF control characters."""
    if not isinstance(raw, dict):
        return {}
    clean: Dict[str, str] = {}
    for k, v in raw.items():
        if not isinstance(k, str) or not isinstance(v, str):
            continue
        canon = _ALLOWED_INGEST_HEADERS.get(k.strip().lower())
        if not canon:
            continue
        val = v.replace("\r", "").replace("\n", "").strip()[:2048]
        if val:
            clean[canon] = val
    return clean


def _build_hls_ingest_ffmpeg_command(
    url: str,
    output_mp4: Path,
    headers: Optional[Dict[str, str]] = None,
    ffmpeg_bin: Optional[str] = None,
) -> List[str]:
    """Build lossless FFmpeg remux command saving an HLS playlist directly as faststart MP4."""
    bin_path = ffmpeg_bin or shutil.which("ffmpeg") or "ffmpeg"
    clean_hdrs = _sanitize_http_headers(headers)
    cmd: List[str] = [bin_path, "-y", "-loglevel", "warning"]
    if clean_hdrs:
        header_blob = "".join(f"{k}: {v}\r\n" for k, v in clean_hdrs.items())
        cmd.extend(["-headers", header_blob])
    whitelist = (
        "http,https,tls,crypto"
        if str(url).strip().lower().startswith(("http://", "https://"))
        else "file,http,https,tls,crypto"
    )
    cmd.extend(
        [
            "-protocol_whitelist",
            whitelist,
            "-reconnect",
            "1",
            "-reconnect_streamed",
            "1",
            "-reconnect_delay_max",
            "5",
            "-i",
            str(url),
            "-c",
            "copy",
            "-bsf:a",
            "aac_adtstoasc",
            "-movflags",
            "+faststart",
            str(output_mp4),
        ]
    )
    return cmd


async def _validate_hls_playlist_urls(
    playlist_url: str,
    headers: Dict[str, str],
    *,
    depth: int = 0,
) -> None:
    """Validate every URI and #EXT-X-KEY URI inside an HLS playlist against SSRF rules (fail-closed)."""
    if depth > 2:
        raise RuntimeError("HLS playlist nesting depth exceeds security limit.")
    await asyncio.to_thread(validate_external_url, playlist_url)
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
        cur = playlist_url
        for _ in range(4):
            resp = await client.get(cur, headers=headers or None)
            if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get("location"):
                cur = urljoin(cur, resp.headers["location"])
                await asyncio.to_thread(validate_external_url, cur)
                continue
            if resp.status_code != 200:
                raise RuntimeError(f"HLS playlist validation failed (HTTP {resp.status_code}).")
            body = resp.text[:512 * 1024]
            break
        else:
            raise RuntimeError("Too many redirects fetching HLS playlist.")

    seen_hosts: set[str] = set()
    nested_playlists: List[str] = []
    for raw_line in body.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#"):
            m = re.search(r'URI="([^"]+)"', line)
            if m:
                target = urljoin(cur, m.group(1))
                host = (urlparse(target).hostname or "").lower()
                if host not in seen_hosts:
                    await asyncio.to_thread(validate_external_url, target)
                    seen_hosts.add(host)
            continue
        target = urljoin(cur, line)
        host = (urlparse(target).hostname or "").lower()
        if host not in seen_hosts:
            await asyncio.to_thread(validate_external_url, target)
            seen_hosts.add(host)
        if ".m3u8" in urlparse(target).path.lower():
            nested_playlists.append(target)
            if len(nested_playlists) > 12:
                raise RuntimeError("HLS playlist contains too many nested playlists.")

    for sub_url in nested_playlists:
        await _validate_hls_playlist_urls(sub_url, headers, depth=depth + 1)


async def _remux_hls_to_mp4(url: str, output_mp4: Path, headers: Dict[str, str]) -> None:
    """Remux a remote HLS playlist into a playable local MP4 using FFmpeg stream copy."""
    await _validate_hls_playlist_urls(url, headers)
    cmd = _build_hls_ingest_ffmpeg_command(url, output_mp4, headers=headers)
    log_path = output_mp4.with_suffix(".ffmpeg.log")
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    log_fp = None
    try:
        log_fp = open(log_path, "wb")
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=log_fp,
        )
    finally:
        if log_fp is not None:
            try:
                log_fp.close()
            except OSError:
                pass

    try:
        await asyncio.wait_for(proc.wait(), timeout=1800.0)
    except asyncio.CancelledError:
        try:
            proc.kill()
            await proc.communicate()
        except Exception:
            pass
        log_path.unlink(missing_ok=True)
        raise
    except asyncio.TimeoutError:
        try:
            proc.kill()
            await proc.communicate()
        except Exception:
            pass
        log_path.unlink(missing_ok=True)
        raise RuntimeError("Timed out converting HLS stream to MP4.")

    tail = ""
    if log_path.is_file():
        try:
            lines = [ln.strip() for ln in log_path.read_text(encoding="utf-8", errors="ignore").splitlines() if ln.strip()]
            if lines:
                tail = lines[-1]
        except OSError:
            tail = ""
        log_path.unlink(missing_ok=True)

    if proc.returncode != 0 or not output_mp4.is_file() or output_mp4.stat().st_size <= 0:
        raise RuntimeError(f"HLS-to-MP4 conversion failed{f': {tail[:160]}' if tail else '.'}")


def _build_ytdlp_ingest_command(
    url: str,
    output_mp4: Path,
    headers: Optional[Dict[str, str]] = None,
    ytdlp_bin: Optional[str] = None,
) -> List[str]:
    """Build a yt-dlp extraction command saving the best single playable MP4 stream."""
    bin_path = ytdlp_bin or shutil.which("yt-dlp")
    cmd: List[str] = [bin_path] if bin_path else [sys.executable, "-m", "yt_dlp"]
    cmd.extend(
        [
            "--no-playlist",
            "--no-part",
            "--proto",
            "-file,-data",
            "--concurrent-fragments",
            "8",
            "--buffer-size",
            "1M",
            "--merge-output-format",
            "mp4",
            "-f",
            "bv*+ba/b",
            "-o",
            str(output_mp4),
        ]
    )
    for k, v in _sanitize_http_headers(headers).items():
        cmd.extend(["--add-header", f"{k}:{v}"])
    cmd.append(str(url))
    return cmd


async def _validate_ytdlp_resolved_urls(url: str, headers: Dict[str, str]) -> None:
    """Pre-inspect yt-dlp resolved media URLs with --dump-single-json to block HTML-embedded SSRF targets."""
    await asyncio.to_thread(validate_external_url, url)
    bin_path = shutil.which("yt-dlp")
    probe_cmd: List[str] = [bin_path] if bin_path else [sys.executable, "-m", "yt_dlp"]
    probe_cmd.extend(["--dump-single-json", "--no-download", "--no-playlist", "--proto", "-file,-data"])
    for k, v in _sanitize_http_headers(headers).items():
        probe_cmd.extend(["--add-header", f"{k}:{v}"])
    probe_cmd.append(str(url))

    proc = await asyncio.create_subprocess_exec(
        *probe_cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        out_b, _ = await asyncio.wait_for(proc.communicate(), timeout=45.0)
    except asyncio.TimeoutError:
        try:
            proc.kill()
            await proc.wait()
        except Exception:
            pass
        raise RuntimeError("Timed out validating external video URL.")
    if proc.returncode != 0 or not out_b:
        return
    try:
        info = json.loads(out_b.decode("utf-8", errors="ignore"))
    except Exception:
        return
    if not isinstance(info, dict):
        return
    urls_to_check: List[str] = []
    for k in ("url", "manifest_url", "webpage_url"):
        val = info.get(k)
        if isinstance(val, str) and val.strip():
            urls_to_check.append(val.strip())
    for list_key in ("requested_formats", "formats"):
        entries = info.get(list_key)
        if isinstance(entries, list):
            for f in entries[:40]:
                if not isinstance(f, dict):
                    continue
                for k in ("url", "manifest_url", "fragment_base_url"):
                    val = f.get(k)
                    if isinstance(val, str) and val.strip():
                        urls_to_check.append(val.strip())
    seen_hosts: set[str] = set()
    for target in urls_to_check:
        host = (urlparse(target).hostname or "").lower()
        if host and host in seen_hosts:
            continue
        await asyncio.to_thread(validate_external_url, target)
        if host:
            seen_hosts.add(host)


async def _download_via_ytdlp(url: str, output_mp4: Path, headers: Dict[str, str]) -> Path:
    """Fallback extractor using yt-dlp (validates extracted stream targets against SSRF first)."""
    await _validate_ytdlp_resolved_urls(url, headers)
    cmd = _build_ytdlp_ingest_command(url, output_mp4, headers=headers)
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    log_path = output_mp4.with_suffix(".ytdlp.log")
    log_fp = None
    try:
        log_fp = open(log_path, "wb")
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=log_fp,
        )
    finally:
        if log_fp is not None:
            try:
                log_fp.close()
            except OSError:
                pass

    try:
        await asyncio.wait_for(proc.wait(), timeout=1800.0)
    except asyncio.CancelledError:
        try:
            proc.kill()
            await proc.communicate()
        except Exception:
            pass
        log_path.unlink(missing_ok=True)
        raise
    except asyncio.TimeoutError:
        try:
            proc.kill()
            await proc.communicate()
        except Exception:
            pass
        log_path.unlink(missing_ok=True)
        raise RuntimeError("Timed out extracting webpage video via yt-dlp.")

    tail = ""
    if log_path.is_file():
        try:
            lines = [ln.strip() for ln in log_path.read_text(encoding="utf-8", errors="ignore").splitlines() if ln.strip()]
            if lines:
                tail = lines[-1]
        except OSError:
            tail = ""
        log_path.unlink(missing_ok=True)

    if proc.returncode != 0 or not output_mp4.is_file() or output_mp4.stat().st_size <= 0:
        raise RuntimeError(f"yt-dlp extraction failed{f': {tail[:160]}' if tail else '.'}")
    return output_mp4


async def _parallel_range_download_url(
    *,
    client: httpx.AsyncClient,
    url: str,
    headers: Dict[str, str],
    part_path: Path,
    total_bytes: int,
    entry: Any,
    tracker: _ProgressTracker,
    workers: int = 6,
) -> bool:
    """Download a direct URL in parallel HTTP 206 byte ranges (6x speedup on per-stream throttled CDNs)."""
    if total_bytes < 12 * 1024 * 1024:
        return False
    num_workers = max(2, min(workers, total_bytes // (4 * 1024 * 1024)))
    slice_size = (total_bytes + num_workers - 1) // num_workers
    ranges = [
        (i * slice_size, min(total_bytes - 1, (i + 1) * slice_size - 1))
        for i in range(num_workers)
        if i * slice_size < total_bytes
    ]
    if len(ranges) < 2:
        return False

    part_path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(part_path), os.O_CREAT | os.O_RDWR | os.O_TRUNC, 0o644)
    try:
        os.ftruncate(fd, total_bytes)
    except OSError:
        os.close(fd)
        part_path.unlink(missing_ok=True)
        return False

    downloaded_counter = [0]
    write_lock = asyncio.Lock()

    async def _fetch_slice(start: int, end: int) -> None:
        expected_len = end - start + 1
        pos = start
        for attempt in range(3):
            slice_headers = dict(headers)
            slice_headers["Range"] = f"bytes={pos}-{end}"
            req = client.build_request("GET", url, headers=slice_headers)
            resp = await client.send(req, stream=True)
            try:
                if resp.status_code != 206:
                    raise RuntimeError(f"Range rejected (HTTP {resp.status_code})")
                async for chunk in resp.aiter_bytes(chunk_size=1024 * 1024):
                    if not chunk:
                        continue
                    write_off = pos
                    pos += len(chunk)
                    if hasattr(os, "pwrite"):
                        def _pwrite_all(data: bytes, offset: int) -> None:
                            view = memoryview(data)
                            written_n = 0
                            while written_n < len(view):
                                n = os.pwrite(fd, view[written_n:], offset + written_n)
                                if n <= 0:
                                    raise OSError("Short pwrite on range download")
                                written_n += n

                        await asyncio.to_thread(_pwrite_all, chunk, write_off)
                    else:
                        async with write_lock:
                            await asyncio.to_thread(os.lseek, fd, write_off, os.SEEK_SET)
                            await asyncio.to_thread(os.write, fd, chunk)
                    downloaded_counter[0] += len(chunk)
                    upd = tracker.sample(downloaded_counter[0], total_bytes)
                    if upd:
                        entry.update(upd)
                if pos - start >= expected_len:
                    return
                raise RuntimeError("Truncated range slice")
            except Exception:
                if attempt >= 2 or pos == start:
                    raise
                await asyncio.sleep(0.8 * (attempt + 1))
            finally:
                await resp.aclose()

    try:
        entry.update({"stage": f"Downloading ({len(ranges)}× parallel streams)", "total_bytes": total_bytes})
        await asyncio.gather(*(_fetch_slice(s, e) for s, e in ranges))
        return downloaded_counter[0] >= total_bytes
    except Exception:
        part_path.unlink(missing_ok=True)
        return False
    finally:
        try:
            os.close(fd)
        except OSError:
            pass


async def run_download_url_job(
    repo: Any,
    app_settings: Any,
    broker: Any,
    payload: Dict[str, Any],
) -> None:
    video_id = payload["video_id"]
    url = payload["url"]
    dest_path = Path(payload["dest_path"])
    clean_headers = _sanitize_http_headers(payload.get("headers"))
    entry = await _live_entry(
        broker,
        video_id,
        {
            "video_id": video_id,
            "owner_username": payload.get("owner_username"),
            "title": payload.get("title") or video_id,
            "source": "URL",
            "is_hidden": bool(payload.get("is_hidden", False)),
            "status": "DOWNLOADING",
            "stage": "Connecting to URL",
        },
    )
    part_path = dest_path.parent / f"{video_id}.{uuid.uuid4().hex}.part"
    part_mp4 = dest_path.parent / f"{video_id}.{uuid.uuid4().hex}.part.mp4"
    entry.update({"status": "DOWNLOADING", "error": None})
    try:
        current_url = url
        resolved_is_hls = urlparse(current_url).path.rstrip("/").lower().endswith(".m3u8")
        resolved_is_html = False
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(30.0, read=120.0), follow_redirects=False
        ) as client:
            for _hop in range(5):
                await asyncio.to_thread(validate_external_url, current_url)
                req = client.build_request("GET", current_url, headers=clean_headers or None)
                resp = await client.send(req, stream=True)
                if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get("location"):
                    next_url = urljoin(current_url, resp.headers["location"])
                    await resp.aclose()
                    current_url = next_url
                    resolved_is_hls = resolved_is_hls or urlparse(current_url).path.rstrip("/").lower().endswith(".m3u8")
                    continue
                try:
                    if resp.status_code not in (200, 206):
                        raise RuntimeError(f"Upstream returned HTTP {resp.status_code}")
                    ct = (resp.headers.get("content-type") or "").lower()
                    if "mpegurl" in ct or urlparse(current_url).path.rstrip("/").lower().endswith(".m3u8"):
                        resolved_is_hls = True
                        break
                    if "text/html" in ct or "application/xhtml" in ct:
                        resolved_is_html = True
                        break
                    try:
                        total_bytes = max(0, int(resp.headers.get("content-length") or 0))
                    except (TypeError, ValueError):
                        total_bytes = 0
                    max_dl_bytes = int(getattr(app_settings, "MAX_URL_DOWNLOAD_BYTES", 25 * 1024**3) or 25 * 1024**3)
                    if total_bytes > max_dl_bytes:
                        raise RuntimeError(f"File exceeds maximum allowed download size ({max_dl_bytes // (1024**3)} GB).")
                    downloaded = 0
                    last_disk_check = 0
                    min_free_bytes = app_settings.effective_min_free_disk_bytes(app_settings.videos_dir)
                    tracker = _ProgressTracker()
                    accept_ranges = (resp.headers.get("accept-ranges") or "").lower()
                    can_parallel = (
                        total_bytes >= 12 * 1024 * 1024
                        and "bytes" in accept_ranges
                        and "none" not in accept_ranges
                    )
                    if can_parallel:
                        usage = await asyncio.to_thread(shutil.disk_usage, app_settings.videos_dir)
                        if usage.free - total_bytes < min_free_bytes:
                            raise RuntimeError("Server storage reserve reached — aborting download.")
                        await resp.aclose()
                        parallel_ok = await _parallel_range_download_url(
                            client=client,
                            url=current_url,
                            headers=clean_headers,
                            part_path=part_path,
                            total_bytes=total_bytes,
                            entry=entry,
                            tracker=tracker,
                            workers=6,
                        )
                        if parallel_ok:
                            break
                        # Parallel range rejected by origin — reopen clean single stream
                        req = client.build_request("GET", current_url, headers=clean_headers or None)
                        resp = await client.send(req, stream=True)
                        if resp.status_code not in (200, 206):
                            raise RuntimeError(f"Upstream returned HTTP {resp.status_code}")

                    entry.update({"stage": "Downloading from URL", "total_bytes": total_bytes})

                    def _open_part():
                        part_path.parent.mkdir(parents=True, exist_ok=True)
                        return open(part_path, "wb")

                    fh = await asyncio.to_thread(_open_part)
                    try:
                        async for chunk in resp.aiter_bytes(chunk_size=1024 * 1024):
                            downloaded += len(chunk)
                            if downloaded > max_dl_bytes:
                                raise RuntimeError("Download exceeded maximum allowed file size.")
                            if downloaded - last_disk_check >= 16 * 1024 * 1024:
                                last_disk_check = downloaded
                                usage = await asyncio.to_thread(shutil.disk_usage, app_settings.videos_dir)
                                if usage.free < min_free_bytes:
                                    raise RuntimeError("Server storage reserve reached — aborting download.")
                            await asyncio.to_thread(fh.write, chunk)
                            upd = tracker.sample(downloaded, total_bytes)
                            if upd:
                                entry.update(upd)
                    finally:
                        await asyncio.to_thread(fh.close)
                finally:
                    await resp.aclose()
                break
            else:
                raise RuntimeError("Too many redirects while fetching external URL.")

        if not resolved_is_hls and not resolved_is_html and part_path.is_file() and part_path.stat().st_size > 0:
            def _sniff_part_head() -> bytes:
                with open(part_path, "rb") as chk:
                    return chk.read(64).lstrip().lower()

            head = await asyncio.to_thread(_sniff_part_head)
            if head.startswith(b"#extm3u"):
                resolved_is_hls = True
            elif part_path.stat().st_size < 1024 * 1024 and (head.startswith(b"<!doctype") or head.startswith(b"<html")):
                resolved_is_html = True

        if resolved_is_hls:
            part_path.unlink(missing_ok=True)
            final_dest = dest_path if dest_path.suffix.lower() == ".mp4" else dest_path.with_suffix(".mp4")
            entry.update(_idle_progress(status="DOWNLOADING", stage="Converting HLS stream to MP4..."))
            await _remux_hls_to_mp4(current_url, part_mp4, clean_headers)
            await asyncio.to_thread(os.replace, str(part_mp4), str(final_dest))
            dest_path = final_dest
        elif resolved_is_html:
            part_path.unlink(missing_ok=True)
            final_dest = dest_path if dest_path.suffix.lower() == ".mp4" else dest_path.with_suffix(".mp4")
            entry.update(_idle_progress(status="DOWNLOADING", stage="Extracting video via yt-dlp..."))
            await _download_via_ytdlp(current_url, part_mp4, clean_headers)
            await asyncio.to_thread(os.replace, str(part_mp4), str(final_dest))
            dest_path = final_dest
        else:
            await asyncio.to_thread(os.replace, str(part_path), str(dest_path))

        final_size = dest_path.stat().st_size
        await repo.update_video(
            video_id,
            {"status": "PROCESSING", "local_path": str(dest_path), "file_size_bytes": final_size},
        )
        entry.update(
            {
                "status": "PROCESSING",
                "stage": "Probing streams & generating media assets",
                "downloaded_bytes": final_size,
                "total_bytes": final_size,
                "percentage": 10.0,
                **_idle_progress(),
            }
        )
        try:
            from backend.routes.media import _extract_and_save_metadata
        except ImportError:  # pragma: no cover
            from routes.media import _extract_and_save_metadata  # type: ignore
        await _extract_and_save_metadata(repo, app_settings, video_id, dest_path, transfer_entry=entry)
        await repo.update_video(video_id, {"status": "LOCAL_READY"})
        entry.update({"status": "LOCAL_READY", "stage": "Ready to stream", "percentage": 100.0})
    except Exception as exc:  # noqa: BLE001
        logger.error("External URL download failed for %s: %s", video_id, exc)
        for leftover in (part_path, part_mp4):
            try:
                if leftover.exists():
                    leftover.unlink()
            except OSError:
                pass
        await repo.update_video(video_id, {"status": "FAILED"})
        entry.update(_idle_progress(status="FAILED", stage="Download failed", error=str(exc)))
        raise


async def run_sync_drive_job(
    repo: Any,
    app_settings: Any,
    broker: Any,
    payload: Dict[str, Any],
) -> None:
    try:
        from backend.drive_catalog import sync_drive_catalog
    except ImportError:  # pragma: no cover
        from drive_catalog import sync_drive_catalog  # type: ignore

    await sync_drive_catalog(
        folder_id=payload.get("folder_id"),
        repo_override=repo,
        root_label=str(payload.get("root_label") or ""),
        username=payload.get("owner_username") or None,
    )


JOB_RUNNERS = {
    "extract_metadata": run_extract_metadata_job,
    "download_drive": run_download_drive_job,
    "upload_drive": run_upload_drive_job,
    "download_url": run_download_url_job,
    "sync_drive": run_sync_drive_job,
}
