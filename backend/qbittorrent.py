"""Async qBittorrent Web API client for VPN-isolated high-speed torrent downloads."""

import json
from pathlib import Path
import time
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlparse

import httpx

MEDIA_EXTENSIONS = (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi")

_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}

QBIT_SPEED_PREFERENCES: Dict[str, Any] = {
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
_QBIT_TUNED_AT: Dict[str, float] = {}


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


async def apply_qbit_speed_preferences(base_url: str, force: bool = False) -> bool:
    """Apply high-throughput TCP-over-VPN libtorrent preferences via qBittorrent Web API."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return False
    now = time.monotonic()
    last = _QBIT_TUNED_AT.get(clean, 0.0)
    if not force and last and (now - last) < 300.0:
        return True
    try:
        async with httpx.AsyncClient(timeout=3.0, follow_redirects=True) as client:
            resp = await client.post(
                f"{clean}/api/v2/app/setPreferences",
                data={"json": json.dumps(QBIT_SPEED_PREFERENCES)},
            )
            if resp.status_code == 200:
                _QBIT_TUNED_AT[clean] = now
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
    """Set qBittorrent file priority (0=skip, 7=maximum) for one or more file indices."""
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
            )
            return resp.status_code == 200
    except Exception:
        return False


async def prioritize_single_video_file(base_url: str, infohash: str, file_idx: int = 0) -> bool:
    """Skip non-target files in multi-file torrents so only the selected video downloads."""
    files = await get_torrent_files(base_url, infohash)
    if not files:
        return False
    if len(files) <= 1:
        return True
    target = select_target_file_index(files, file_idx)
    if target is None:
        return True
    all_ids = [
        int(f.get("index") if f.get("index") is not None else pos)
        for pos, f in enumerate(files)
    ]
    skip_ids = [idx for idx in all_ids if idx != target]
    if skip_ids:
        await set_torrent_file_priority(base_url, infohash, skip_ids, 0)
    await set_torrent_file_priority(base_url, infohash, [target], 7)
    return True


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
        "sequentialDownload": "true",
        "firstLastPiecePrio": "true",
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


async def get_torrent_piece_states(base_url: str, infohash: str) -> List[int]:
    """Fetch per-piece download states (0=missing, 1=downloading, 2=done) from qBittorrent."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return []
    try:
        async with httpx.AsyncClient(timeout=3.0, follow_redirects=True) as client:
            resp = await client.get(
                f"{clean}/api/v2/torrents/pieceStates",
                params={"hash": infohash.strip().lower()},
            )
            if resp.status_code == 200:
                data = resp.json()
                if isinstance(data, list):
                    return [int(x) for x in data]
    except Exception:
        pass
    return []


async def get_torrent_properties(base_url: str, infohash: str) -> Dict[str, Any]:
    """Fetch torrent properties (including piece_size and total_size) from qBittorrent."""
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        return {}
    try:
        async with httpx.AsyncClient(timeout=3.0, follow_redirects=True) as client:
            resp = await client.get(
                f"{clean}/api/v2/torrents/properties",
                params={"hash": infohash.strip().lower()},
            )
            if resp.status_code == 200:
                data = resp.json()
                return data if isinstance(data, dict) else {}
    except Exception:
        pass
    return {}


def compute_live_stream_readiness(
    piece_states: List[int],
    files: List[Dict[str, Any]],
    file_idx: int,
    piece_size: int,
    min_buffer_bytes: int = 8 * 1024 * 1024,
) -> Dict[str, Any]:
    """Compute whether the target video has first/last pieces plus enough contiguous head buffer."""
    empty = {
        "stream_ready": False,
        "contiguous_bytes": 0,
        "file_size": 0,
        "file_offset": 0,
        "piece_size": max(0, int(piece_size or 0)),
        "first_piece": 0,
        "last_piece": 0,
        "target_index": None,
        "file_name": "",
    }
    if not files:
        return empty

    target_idx = select_target_file_index(files, file_idx)
    if target_idx is None:
        return empty

    file_offset = 0
    target_file: Optional[Dict[str, Any]] = None
    for pos, fobj in enumerate(files):
        idx = int(fobj.get("index") if fobj.get("index") is not None else pos)
        if idx == target_idx:
            target_file = fobj
            break
        file_offset += max(0, int(fobj.get("size") or 0))

    if target_file is None:
        return empty

    file_size = max(0, int(target_file.get("size") or 0))
    psize = max(0, int(piece_size or 0))
    file_name = str(target_file.get("name") or "")
    piece_range = target_file.get("piece_range")
    if isinstance(piece_range, (list, tuple)) and len(piece_range) == 2:
        first_piece = max(0, int(piece_range[0]))
        last_piece = max(first_piece, int(piece_range[1]))
    elif psize > 0 and file_size > 0:
        first_piece = file_offset // psize
        last_piece = (file_offset + file_size - 1) // psize
    else:
        first_piece = 0
        last_piece = 0

    result = {
        "stream_ready": False,
        "contiguous_bytes": 0,
        "file_size": file_size,
        "file_offset": file_offset,
        "piece_size": psize,
        "first_piece": first_piece,
        "last_piece": last_piece,
        "target_index": target_idx,
        "file_name": file_name,
    }
    if file_size <= 0 or psize <= 0 or not piece_states or last_piece >= len(piece_states):
        return result

    first_ready = piece_states[first_piece] == 2
    last_ready = piece_states[last_piece] == 2
    contiguous_pieces = 0
    for p in range(first_piece, last_piece + 1):
        if piece_states[p] == 2:
            contiguous_pieces += 1
        else:
            break

    if first_ready and (first_piece + contiguous_pieces - 1) >= last_piece:
        contiguous_bytes = file_size
    else:
        contiguous_bytes = min(file_size, contiguous_pieces * psize)

    min_head = min(file_size, max(1, int(min_buffer_bytes)))
    stream_ready = bool(
        first_ready
        and last_ready
        and (contiguous_bytes >= min_head or contiguous_pieces >= 2 or first_piece == last_piece)
    )
    result["contiguous_bytes"] = contiguous_bytes
    result["stream_ready"] = stream_ready
    return result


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

    def _is_media_file(path_obj: Path) -> bool:
        name_low = path_obj.name.lower()
        if name_low.endswith(".!qb"):
            name_low = name_low[:-4]
        return Path(name_low).suffix.lower() in MEDIA_EXTENSIONS

    def _safe_candidate(rel_name: str) -> Optional[Path]:
        clean_rel = (rel_name or "").lstrip("/\\")
        if not clean_rel:
            return None
        for base in (job_dir, root):
            for suffix in ("", ".!qB"):
                cand = (base / f"{clean_rel}{suffix}").resolve()
                try:
                    cand.relative_to(root)
                except ValueError:
                    continue
                if cand.is_file() and _is_media_file(cand):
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
            if entry.is_file() and _is_media_file(entry):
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
