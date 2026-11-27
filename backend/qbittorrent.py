"""Async qBittorrent Web API client for VPN-isolated high-speed torrent downloads."""

from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlparse

import httpx

MEDIA_EXTENSIONS = (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi")

_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def effective_qbit_url(app_settings: Any) -> str:
    """Return effective qBittorrent base URL, mapping loopback inside Docker Compose to gluetun."""
    raw = (getattr(app_settings, "QBITTORRENT_URL", "") or "").strip().rstrip("/")
    if not raw:
        return ""
    parsed = urlparse(raw)
    ctrl_raw = (getattr(app_settings, "GLUETUN_CONTROL_URL", "") or "").strip()
    ctrl_host = (urlparse(ctrl_raw).hostname or "").strip() if ctrl_raw else ""
    if (parsed.hostname or "").lower() in _LOOPBACK_HOSTS and ctrl_host and ctrl_host.lower() not in _LOOPBACK_HOSTS:
        scheme = parsed.scheme or "http"
        port = parsed.port or 8080
        host_part = f"[{ctrl_host}]" if ":" in ctrl_host else ctrl_host
        return f"{scheme}://{host_part}:{port}"
    return raw


def build_magnet_uri(
    infohash: str,
    title: str = "",
    trackers: Optional[List[str]] = None,
) -> str:
    """Build an RFC-clean magnet URI with deduplicated tracker announce URLs."""
    ih = (infohash or "").strip().lower()
    parts = [f"magnet:?xt=urn:btih:{ih}"]
    if title and title.strip():
        parts.append(f"dn={quote(title.strip(), safe='')}")
    seen: set[str] = set()
    for raw in trackers or []:
        s = str(raw or "").strip()
        if s.startswith("tracker:"):
            s = s[8:].strip()
        if not s or not s.startswith(("udp://", "http://", "https://", "wss://")):
            continue
        if s not in seen:
            seen.add(s)
            parts.append(f"tr={quote(s, safe='')}")
    return "&".join(parts)


async def is_qbit_available(base_url: str, timeout: float = 2.0) -> bool:
    """Return True if the qBittorrent Web API responds on /api/v2/app/version."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return False
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            resp = await client.get(f"{clean}/api/v2/app/version")
            return resp.status_code == 200 and bool(getattr(resp, "text", "").strip())
    except Exception:
        return False


async def add_magnet(
    base_url: str,
    magnet_uri: str,
    save_path: str,
    tag: str,
    category: str = "driveconnector",
) -> bool:
    """Add a magnet torrent in rarest-first mode directly to target storage directory."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return False
    form = {
        "urls": magnet_uri,
        "savepath": save_path,
        "category": category,
        "tags": tag,
        "sequentialDownload": "false",
        "autoTMM": "false",
    }
    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
            resp = await client.post(f"{clean}/api/v2/torrents/add", data=form)
            return resp.status_code == 200
    except Exception:
        return False


async def get_torrents(
    base_url: str,
    hashes: Optional[str] = None,
    category: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Fetch torrent status objects from qBittorrent /api/v2/torrents/info."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return []
    params: Dict[str, str] = {}
    if hashes:
        params["hashes"] = hashes.strip().lower()
    if category:
        params["category"] = category
    try:
        async with httpx.AsyncClient(timeout=3.0, follow_redirects=True) as client:
            resp = await client.get(f"{clean}/api/v2/torrents/info", params=params)
            if resp.status_code == 200:
                data = resp.json()
                return data if isinstance(data, list) else []
    except Exception:
        pass
    return []


async def get_torrent_files(base_url: str, infohash: str) -> List[Dict[str, Any]]:
    """Fetch individual file entries for a torrent infohash."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return []
    try:
        async with httpx.AsyncClient(timeout=3.0, follow_redirects=True) as client:
            resp = await client.get(
                f"{clean}/api/v2/torrents/files",
                params={"hash": infohash.strip().lower()},
            )
            if resp.status_code == 200:
                data = resp.json()
                return data if isinstance(data, list) else []
    except Exception:
        pass
    return []


async def _post_qbit_hashes(base_url: str, endpoints: tuple[str, ...], infohash: str, extra: Optional[Dict[str, str]] = None) -> bool:
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return False
    data: Dict[str, str] = {"hashes": infohash.strip().lower()}
    if extra:
        data.update(extra)
    try:
        async with httpx.AsyncClient(timeout=5.0, follow_redirects=True) as client:
            for ep in endpoints:
                resp = await client.post(f"{clean}{ep}", data=data)
                if resp.status_code == 200:
                    return True
                if resp.status_code not in (404, 405):
                    return False
    except Exception:
        return False
    return False


async def pause_torrent(base_url: str, infohash: str) -> bool:
    """Pause an active qBittorrent download (supports both v4 pause and v5 stop API)."""
    return await _post_qbit_hashes(
        base_url,
        ("/api/v2/torrents/stop", "/api/v2/torrents/pause"),
        infohash,
    )


async def resume_torrent(base_url: str, infohash: str) -> bool:
    """Resume a paused qBittorrent download (supports both v4 resume and v5 start API)."""
    return await _post_qbit_hashes(
        base_url,
        ("/api/v2/torrents/start", "/api/v2/torrents/resume"),
        infohash,
    )


async def delete_torrent(base_url: str, infohash: str, delete_files: bool = False) -> bool:
    """Remove torrent from qBittorrent, optionally deleting downloaded files."""
    return await _post_qbit_hashes(
        base_url,
        ("/api/v2/torrents/delete",),
        infohash,
        extra={"deleteFiles": "true" if delete_files else "false"},
    )


def normalize_qbit_transfer(info: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize qBittorrent /torrents/info object into Active Transfers telemetry."""
    downloaded = max(0, int(info.get("completed") or info.get("downloaded") or 0))
    total = max(0, int(info.get("size") or info.get("total_size") or 0))
    speed_bps = max(0, int(info.get("dlspeed") or 0))
    speed_mbs = round(speed_bps / (1024 * 1024), 2) if speed_bps > 0 else 0.0
    raw_eta = int(info.get("eta") or 0)
    eta_sec = 0 if (raw_eta <= 0 or raw_eta >= 8640000) else raw_eta

    raw_prog = float(info.get("progress") or 0.0)
    pct = round(max(0.0, min(100.0, raw_prog * 100.0)), 1)
    seeds = max(0, int(info.get("num_seeds") or 0))
    leechs = max(0, int(info.get("num_leechs") or 0))
    peers = seeds + leechs

    qbit_state = str(info.get("state") or "").strip()
    low_state = qbit_state.lower()
    is_complete = (
        pct >= 100.0 and total > 0
    ) or low_state in {"uploading", "stalledup", "queuedup", "forcedup", "pausedup", "stoppedup", "checkingup"}
    is_paused = not is_complete and low_state in {"pauseddl", "stoppeddl"}
    is_error = low_state in {"error", "missingfiles"}

    return {
        "downloaded_bytes": downloaded,
        "total_bytes": total,
        "speed_bytes_sec": speed_bps,
        "speed_mbs": speed_mbs,
        "eta_seconds": eta_sec,
        "percentage": pct,
        "peers": peers,
        "seeds": seeds,
        "qbit_state": qbit_state,
        "is_complete": is_complete,
        "is_paused": is_paused,
        "is_error": is_error,
    }


def resolve_downloaded_video_file(
    videos_dir: Path,
    video_id: str,
    files: Optional[List[Dict[str, Any]]] = None,
    file_idx: int = 0,
) -> Optional[Path]:
    """Locate the primary downloaded video file safely inside videos_dir."""
    root = videos_dir.resolve()
    job_dir = (videos_dir / video_id).resolve()
    try:
        job_dir.relative_to(root)
    except ValueError:
        return None

    def _safe_candidate(rel_name: str) -> Optional[Path]:
        clean_rel = (rel_name or "").lstrip("/\\")
        if not clean_rel:
            return None
        for base in (job_dir, root):
            cand = (base / clean_rel).resolve()
            try:
                cand.relative_to(root)
            except ValueError:
                continue
            if cand.is_file() and cand.suffix.lower() in MEDIA_EXTENSIONS:
                return cand
        return None

    if files:
        # 1. Exact file index if it points to a media file
        for idx_pos, fobj in enumerate(files):
            f_index = int(fobj.get("index") if fobj.get("index") is not None else idx_pos)
            if f_index == file_idx:
                cand = _safe_candidate(str(fobj.get("name") or ""))
                if cand is not None:
                    return cand

    # 2. Largest non-sample media file inside job_dir (or falling back to any media file inside job_dir)
    candidates: List[Path] = []
    if job_dir.is_dir():
        for entry in job_dir.rglob("*"):
            if entry.is_file() and entry.suffix.lower() in MEDIA_EXTENSIONS:
                candidates.append(entry.resolve())
    elif files:
        for fobj in files:
            cand = _safe_candidate(str(fobj.get("name") or ""))
            if cand is not None:
                candidates.append(cand)

    if not candidates:
        return None

    non_samples = [p for p in candidates if "sample" not in p.name.lower()]
    pool = non_samples or candidates
    pool.sort(key=lambda p: p.stat().st_size, reverse=True)
    return pool[0]
