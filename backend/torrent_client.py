"""Async torrent daemon Web API client for VPN-isolated high-speed downloads."""

import json
from pathlib import Path
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote, urlparse

import httpx

MEDIA_EXTENSIONS = (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts")

_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}

TORRENT_SPEED_PREFERENCES: Dict[str, Any] = {
    "bittorrent_protocol": 1,  # 1 = TCP only (avoids uTP-over-WireGuard UDP throttling)
    "announce_to_all_trackers": True,
    "announce_to_all_tiers": True,
    "max_connec": 1000,
    "max_connec_per_torrent": 300,
    "max_uploads": 50,
    "max_uploads_per_torrent": 15,
    "up_limit": 4 * 1024 * 1024,  # 4 MiB/s for healthy tit-for-tat unchoking
    "dl_limit": 0,
    "async_io_threads": 8,
    "hashing_threads": 4,
    "file_pool_size": 500,
    "max_concurrent_http_announces": 100,
    "resolve_peer_countries": False,
    "coalesce_reads_and_writes": True,
}
_TORRENT_CLIENT_TUNED_AT: Dict[str, float] = {}


def effective_torrent_client_url(app_settings: Any) -> str:
    """Return effective torrent client base URL, mapping loopback inside Docker Compose to gluetun."""
    raw = (
        getattr(app_settings, "TORRENT_CLIENT_URL", "")
        or getattr(app_settings, "QBITTORRENT_URL", "")
        or ""
    ).strip().rstrip("/")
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


async def is_torrent_client_available(base_url: str, timeout: float = 2.0) -> bool:
    """Return True if the torrent client Web API responds on /api/v2/app/version."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return False
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            resp = await client.get(f"{clean}/api/v2/app/version")
            return resp.status_code == 200 and bool(getattr(resp, "text", "").strip())
    except Exception:
        return False


async def get_torrent_transfer_stats(
    base_url: str, timeout: float = 1.5
) -> Optional[Dict[str, int]]:
    """Fetch cumulative and session transfer byte counters from the torrent Web API."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return None
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            resp = await client.get(f"{clean}/api/v2/sync/maindata", params={"rid": "0"})
            if resp.status_code == 200:
                data = resp.json() or {}
                state = data.get("server_state") if isinstance(data, dict) else None
                if isinstance(state, dict):
                    return {
                        "alltime_dl": max(0, int(state.get("alltime_dl") or 0)),
                        "alltime_ul": max(0, int(state.get("alltime_ul") or 0)),
                        "dl_info_data": max(0, int(state.get("dl_info_data") or 0)),
                        "up_info_data": max(0, int(state.get("up_info_data") or 0)),
                        "dl_info_speed": max(0, int(state.get("dl_info_speed") or 0)),
                        "up_info_speed": max(0, int(state.get("up_info_speed") or 0)),
                    }
            info_resp = await client.get(f"{clean}/api/v2/transfer/info")
            if info_resp.status_code == 200:
                info = info_resp.json() or {}
                if isinstance(info, dict):
                    dl = max(0, int(info.get("dl_info_data") or 0))
                    ul = max(0, int(info.get("up_info_data") or 0))
                    return {
                        "alltime_dl": dl,
                        "alltime_ul": ul,
                        "dl_info_data": dl,
                        "up_info_data": ul,
                        "dl_info_speed": max(0, int(info.get("dl_info_speed") or 0)),
                        "up_info_speed": max(0, int(info.get("up_info_speed") or 0)),
                    }
    except Exception:
        return None
    return None


async def apply_torrent_speed_preferences(base_url: str, force: bool = False) -> bool:
    """Apply high-throughput TCP-over-VPN libtorrent preferences via torrent Web API."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return False
    now = time.monotonic()
    last = _TORRENT_CLIENT_TUNED_AT.get(clean, 0.0)
    if not force and last and (now - last) < 300.0:
        return True
    try:
        async with httpx.AsyncClient(timeout=3.0, follow_redirects=True) as client:
            resp = await client.post(
                f"{clean}/api/v2/app/setPreferences",
                data={"json": json.dumps(TORRENT_SPEED_PREFERENCES)},
                headers={"Origin": clean, "Referer": f"{clean}/"},
            )
            if resp.status_code == 200:
                _TORRENT_CLIENT_TUNED_AT[clean] = now
                return True
    except Exception:
        pass
    return False


def select_target_file_index(files: List[Dict[str, Any]], file_idx: int = 0) -> Optional[int]:
    """Select the target video file index in a multi-file torrent, falling back to largest non-sample."""
    if not files:
        return None

    normalized: List[tuple[int, str, int]] = []
    for pos, fobj in enumerate(files):
        idx = int(fobj.get("index") if fobj.get("index") is not None else pos)
        name = str(fobj.get("name") or "")
        size = int(fobj.get("size") or 0)
        normalized.append((idx, name, size))

    for idx, name, _size in normalized:
        if idx == file_idx and Path(name).suffix.lower() in MEDIA_EXTENSIONS:
            return idx

    video_entries = [entry for entry in normalized if Path(entry[1]).suffix.lower() in MEDIA_EXTENSIONS]
    if not video_entries:
        return None
    non_samples = [entry for entry in video_entries if "sample" not in Path(entry[1]).name.lower()]
    pool = non_samples or video_entries
    pool.sort(key=lambda item: item[2], reverse=True)
    return pool[0][0]


async def set_torrent_file_priority(
    base_url: str,
    infohash: str,
    file_ids: List[int],
    priority: int,
) -> bool:
    """Set torrent file priority (0=skip, 7=maximum) for one or more file indices."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean or not file_ids:
        return True
    try:
        async with httpx.AsyncClient(timeout=5.0, follow_redirects=True) as client:
            resp = await client.post(
                f"{clean}/api/v2/torrents/filePrio",
                data={
                    "hash": infohash.strip().lower(),
                    "id": "|".join(str(i) for i in file_ids),
                    "priority": str(int(priority)),
                },
                headers={"Origin": clean, "Referer": f"{clean}/"},
            )
            return resp.status_code == 200
    except Exception:
        return False


async def prioritize_torrent_files(
    base_url: str,
    infohash: str,
    file_indices: List[int],
) -> bool:
    """Keep selected video files active in multi-file torrents and skip unselected files."""
    files = await get_torrent_files(base_url, infohash)
    if not files:
        return False
    if len(files) <= 1:
        return True
    wanted: set[int] = set()
    for raw_idx in file_indices:
        target = select_target_file_index(files, int(raw_idx))
        if target is not None:
            wanted.add(target)
    if not wanted:
        return True
    all_ids = [
        int(f.get("index") if f.get("index") is not None else pos)
        for pos, f in enumerate(files)
    ]
    skip_ids = [idx for idx in all_ids if idx not in wanted]
    if skip_ids:
        await set_torrent_file_priority(base_url, infohash, skip_ids, 0)
    await set_torrent_file_priority(base_url, infohash, sorted(wanted), 7)
    return True


async def prioritize_single_video_file(base_url: str, infohash: str, file_idx: int = 0) -> bool:
    """Skip non-target files in multi-file torrents so only the selected video downloads."""
    return await prioritize_torrent_files(base_url, infohash, [file_idx])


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
            resp = await client.post(
                f"{clean}/api/v2/torrents/add",
                data=form,
                headers={"Origin": clean, "Referer": f"{clean}/"},
            )
            return resp.status_code == 200
    except Exception:
        return False


_SHARED_QBIT_CLIENT: Optional[httpx.AsyncClient] = None


def _get_qbit_client() -> httpx.AsyncClient:
    global _SHARED_QBIT_CLIENT
    if _SHARED_QBIT_CLIENT is None or _SHARED_QBIT_CLIENT.is_closed:
        _SHARED_QBIT_CLIENT = httpx.AsyncClient(
            timeout=3.5,
            follow_redirects=False,
            limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
        )
    return _SHARED_QBIT_CLIENT


async def get_torrents_with_status(
    base_url: str,
    hashes: Optional[str] = None,
    category: Optional[str] = None,
) -> Tuple[bool, List[Dict[str, Any]]]:
    """Return (reachable, torrents_list) so callers distinguish qBittorrent restarts from deleted torrents."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return False, []
    params: Dict[str, str] = {}
    if hashes:
        params["hashes"] = hashes.strip().lower()
    if category:
        params["category"] = category
    try:
        client = _get_qbit_client()
        resp = await client.get(f"{clean}/api/v2/torrents/info", params=params)
        if resp.status_code == 200:
            data = resp.json()
            return True, (data if isinstance(data, list) else [])
        return False, []
    except Exception:
        return False, []


async def get_torrents(
    base_url: str,
    hashes: Optional[str] = None,
    category: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Fetch torrent status objects from /api/v2/torrents/info."""
    _ok, items = await get_torrents_with_status(base_url, hashes=hashes, category=category)
    return items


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


async def _post_torrent_hashes(base_url: str, endpoints: tuple[str, ...], infohash: str, extra: Optional[Dict[str, str]] = None) -> bool:
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return False
    data: Dict[str, str] = {"hashes": infohash.strip().lower()}
    if extra:
        data.update(extra)
    try:
        async with httpx.AsyncClient(timeout=5.0, follow_redirects=True) as client:
            for ep in endpoints:
                resp = await client.post(
                    f"{clean}{ep}",
                    data=data,
                    headers={"Origin": clean, "Referer": f"{clean}/"},
                )
                if resp.status_code == 200:
                    return True
                if resp.status_code not in (404, 405):
                    return False
    except Exception:
        return False
    return False


async def pause_torrent(base_url: str, infohash: str) -> bool:
    """Pause an active torrent download (supports both v4 pause and v5 stop API)."""
    return await _post_torrent_hashes(
        base_url,
        ("/api/v2/torrents/stop", "/api/v2/torrents/pause"),
        infohash,
    )


async def resume_torrent(base_url: str, infohash: str) -> bool:
    """Resume a paused torrent download (supports both v4 resume and v5 start API)."""
    return await _post_torrent_hashes(
        base_url,
        ("/api/v2/torrents/start", "/api/v2/torrents/resume"),
        infohash,
    )


async def delete_torrent(base_url: str, infohash: str, delete_files: bool = False) -> bool:
    """Remove torrent from download engine, optionally deleting downloaded files."""
    return await _post_torrent_hashes(
        base_url,
        ("/api/v2/torrents/delete",),
        infohash,
        extra={"deleteFiles": "true" if delete_files else "false"},
    )


def normalize_torrent_transfer(info: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize /torrents/info object into Active Transfers telemetry."""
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

    engine_state = str(info.get("state") or "").strip()
    low_state = engine_state.lower()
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
        "leechers": leechs,
        "engine_state": engine_state,
        "is_complete": is_complete,
        "is_paused": is_paused,
        "is_error": is_error,
    }


def resolve_downloaded_video_file(
    videos_dir: Path,
    video_id: str,
    files: Optional[List[Dict[str, Any]]] = None,
    file_idx: int = 0,
    save_path: Optional[str] = None,
) -> Optional[Path]:
    """Locate the primary downloaded video file safely inside videos_dir."""
    root = videos_dir.resolve()
    job_dir = (videos_dir / video_id).resolve()
    try:
        job_dir.relative_to(root)
    except ValueError:
        return None

    search_dirs: List[Path] = [job_dir]
    if save_path:
        leaf = Path(str(save_path).rstrip("/\\")).name
        if leaf:
            extra_dir = (videos_dir / leaf).resolve()
            try:
                extra_dir.relative_to(root)
                if extra_dir not in search_dirs and extra_dir != root:
                    search_dirs.append(extra_dir)
            except ValueError:
                pass

    def _safe_candidate(rel_name: str) -> Optional[Path]:
        clean_rel = (rel_name or "").lstrip("/\\")
        if not clean_rel:
            return None
        for base in (*search_dirs, root):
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

    # 2. Largest non-sample media file inside job_dir/extra_dir (or from files list)
    candidates: List[Path] = []
    for base_dir in search_dirs:
        if base_dir.is_dir():
            for entry in base_dir.rglob("*"):
                try:
                    resolved = entry.resolve()
                    resolved.relative_to(root)
                except (ValueError, OSError):
                    continue
                if resolved.is_file() and resolved.suffix.lower() in MEDIA_EXTENSIONS:
                    candidates.append(resolved)
    if not candidates and files:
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
