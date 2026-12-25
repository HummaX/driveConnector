"""Torrent engine telemetry polling and startup recovery."""

import asyncio
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import Request
import httpx

try:
    from backend.config import settings as global_settings
    from backend.database import get_repository
    from backend.torrent_client import (
        effective_torrent_client_url,
        get_torrents,
        normalize_torrent_transfer,
    )
except ImportError:
    from config import settings as global_settings
    from database import get_repository
    from torrent_client import (
        effective_torrent_client_url,
        get_torrents,
        normalize_torrent_transfer,
    )

from .helpers import _dep, _effective_stream_engine_url, _get_download_tasks, _get_settings, _get_transfers
from .stream_engine import (
    _STREAM_ENGINE_TUNED_AT,
    _apply_stream_engine_speed_profile,
    _bootstrap_stream_engine,
    parse_stream_engine_stats,
)
from .torrent_paths import _format_eta_words
from .torrent_watcher import _spawn_torrent_watcher


async def _sync_torrent_transfers_state(
    app_settings: Any,
    repo: Any,
    transfers: Dict[str, Dict[str, Any]],
    tasks: Dict[str, asyncio.Task],
    *,
    spawn_missing_watchers: bool = False,
) -> int:
    """Sync active torrent downloads into transfers and recover orphaned jobs after restarts."""
    torrent_url = effective_torrent_client_url(app_settings)
    if not torrent_url:
        return 0
    torrent_items = await _dep("get_torrents", get_torrents)(torrent_url, category="driveconnector")
    if not torrent_items and not any(t.get("engine") in {"torrent_client", "qbittorrent"} for t in transfers.values()):
        return 0

    recovered_count = 0
    by_hash = {str(it.get("hash") or "").strip().lower(): it for it in torrent_items if it.get("hash")}
    watcher_fn = _dep("_spawn_torrent_watcher", _spawn_torrent_watcher)

    for ih, raw_info in by_hash.items():
        norm = normalize_torrent_transfer(raw_info)
        tags = [t.strip() for t in str(raw_info.get("tags") or "").split(",") if t.strip()]
        tagged_vid = next((t for t in tags if t.startswith(("discover-", "stremio-"))), "")
        existing_entry = next(
            (
                e
                for e in transfers.values()
                if e.get("engine") in {"torrent_client", "qbittorrent"} and str(e.get("infohash") or "").lower() == ih
            ),
            None,
        )
        video_id = (existing_entry or {}).get("video_id") or tagged_vid or f"discover-{ih[:16]}-0"
        if existing_entry is None:
            doc = await repo.get_by_id(video_id)
            if doc and doc.get("status") == "LOCAL_READY":
                continue
            title = (doc or {}).get("title") or str(raw_info.get("name") or f"Torrent · {ih[:10]}").strip()
            transfers[video_id] = {
                "video_id": video_id,
                "owner_username": (doc or {}).get("owner_username") or "",
                "is_hidden": bool((doc or {}).get("is_hidden", False)),
                "title": title,
                "source": "DISCOVER_VPN",
                "engine": "torrent_client",
                "download_mode": "direct_download",
                "infohash": ih,
                "file_idx": 0,
                "filename": raw_info.get("name"),
                "poster_url": (doc or {}).get("poster_url"),
                "sources": [],
                "status": "PAUSED" if norm["is_paused"] else "DOWNLOADING",
                "stage": "Resuming download",
                "downloaded_bytes": 0,
                "total_bytes": 0,
                "speed_bytes_sec": 0,
                "speed_mbs": 0.0,
                "eta_seconds": 0,
                "percentage": 0.0,
                "peers": 0,
                "seeds": 0,
                "leechers": 0,
                "error": None,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
            existing_entry = transfers[video_id]
            recovered_count += 1

        if existing_entry.get("status") not in {"DOWNLOADING", "PAUSED"}:
            continue

        existing_entry.update({
            "downloaded_bytes": norm["downloaded_bytes"],
            "total_bytes": norm["total_bytes"] or int(existing_entry.get("total_bytes") or 0),
            "speed_bytes_sec": norm["speed_bytes_sec"],
            "speed_mbs": norm["speed_mbs"],
            "eta_seconds": norm["eta_seconds"],
            "percentage": norm["percentage"],
            "peers": norm["peers"],
            "seeds": norm["seeds"],
            "leechers": norm["leechers"],
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })
        if norm["is_paused"]:
            existing_entry["status"] = "PAUSED"
            existing_entry["stage"] = "Paused"
        elif norm["is_complete"]:
            existing_entry["stage"] = "Finalizing downloaded file..."
        elif norm["speed_bytes_sec"] > 0:
            existing_entry["status"] = "DOWNLOADING"
            existing_entry["stage"] = (
                f"Ready in {_format_eta_words(norm['eta_seconds'])}" if norm["eta_seconds"] > 0 else "Downloading..."
            )
        elif norm["peers"] > 0:
            existing_entry["status"] = "DOWNLOADING"
            existing_entry["stage"] = "Connecting to sources..."

        if spawn_missing_watchers:
            cur_task = tasks.get(video_id)
            if cur_task is None or cur_task.done():
                watcher_fn(
                    tasks,
                    repo,
                    app_settings,
                    transfers,
                    torrent_url,
                    video_id,
                    ih,
                    int(existing_entry.get("file_idx") or 0),
                    poster_url=existing_entry.get("poster_url"),
                )

    return recovered_count


async def recover_torrent_transfers_on_startup(app: Any) -> int:
    """Re-attach any active torrent downloads from before a container restart."""
    app_settings = getattr(app.state, "settings", None) or global_settings
    repo = getattr(app.state, "repository", None) or get_repository()
    transfers = getattr(app.state, "transfers", None)
    if transfers is None:
        transfers = {}
        app.state.transfers = transfers
    tasks = getattr(app.state, "download_tasks", None)
    if tasks is None:
        tasks = {}
        app.state.download_tasks = tasks
    return await _sync_torrent_transfers_state(
        app_settings, repo, transfers, tasks, spawn_missing_watchers=True
    )


async def refresh_torrent_transfers(request: Request) -> None:
    """Poll download engines for active DISCOVER_VPN transfers."""
    transfers = _get_transfers(request)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    tasks = _get_download_tasks(request)

    await _sync_torrent_transfers_state(
        app_settings, repo, transfers, tasks, spawn_missing_watchers=True
    )

    active = [
        (key, entry)
        for key, entry in list(transfers.items())
        if entry.get("source") in {"DISCOVER_VPN", "STREMIO_VPN"}
        and entry.get("engine") not in {"torrent_client", "qbittorrent"}
        and entry.get("status") in {"DOWNLOADING", "PROCESSING"}
        and entry.get("infohash")
    ]
    if not active:
        return

    base = _dep("_effective_stream_engine_url", _effective_stream_engine_url)(app_settings)
    httpx_mod = _dep("httpx", httpx)
    async with httpx_mod.AsyncClient(timeout=1.5, follow_redirects=True) as client:
        for _, entry in active:
            ih = entry["infohash"]
            f_idx = int(entry.get("file_idx") or 0)
            stats_payload: Optional[Dict[str, Any]] = None
            for url in (f"{base}/{ih}/{f_idx}/stats.json", f"{base}/stats.json"):
                try:
                    resp = await client.get(url, headers={"Accept": "application/json"})
                    if resp.status_code == 200:
                        data = resp.json()
                        if isinstance(data, dict) and any(
                            k in data for k in ("downloaded", "streamLen", "downloadSpeed", "streamProgress", "peers")
                        ):
                            stats_payload = data
                            break
                except Exception:
                    continue

            if not stats_payload:
                continue

            parsed = parse_stream_engine_stats(stats_payload)
            if entry.get("download_mode") == "direct_download":
                entry["peers"] = parsed["peers"]
                if not entry.get("total_bytes") and parsed["total_bytes"] > 0:
                    entry["total_bytes"] = parsed["total_bytes"]
                if int(entry.get("downloaded_bytes") or 0) == 0 and parsed["peers"] > 0:
                    entry["stage"] = f"Connected to {parsed['peers']} VPN peers · buffering..."
                entry["updated_at"] = datetime.now(timezone.utc).isoformat()
                continue

            entry.update(parsed)
            entry["updated_at"] = datetime.now(timezone.utc).isoformat()
            if parsed["percentage"] >= 99.9 and parsed["total_bytes"] > 0:
                entry["status"] = "LOCAL_READY"
                entry["stage"] = "Ready to play"
                entry["speed_bytes_sec"] = 0
                entry["speed_mbs"] = 0.0
                entry["eta_seconds"] = 0
            elif parsed["peers"] > 0 or parsed["downloaded_bytes"] > 0:
                entry["stage"] = (
                    f"Downloading via VPN ({parsed['peers']} peers)"
                    if parsed["peers"] > 0
                    else "Downloading via VPN torrent"
                )
            else:
                entry["stage"] = "Connecting to VPN torrent peers..."
