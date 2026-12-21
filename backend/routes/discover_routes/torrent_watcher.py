"""Background asyncio watcher task for active qBittorrent / torrent daemon downloads."""

import asyncio
from datetime import datetime, timezone
import os
import shutil
from typing import Any, Dict, List, Optional, Tuple

try:
    from backend.torrent_client import (
        delete_torrent,
        get_torrent_files,
        get_torrents,
        normalize_torrent_transfer,
        prioritize_torrent_files,
        resolve_downloaded_video_file,
        select_target_file_index,
    )
except ImportError:
    from torrent_client import (
        delete_torrent,
        get_torrent_files,
        get_torrents,
        normalize_torrent_transfer,
        prioritize_torrent_files,
        resolve_downloaded_video_file,
        select_target_file_index,
    )

from .helpers import _dep, _get_download_tasks
from .torrent_paths import (
    _active_torrent_siblings,
    _build_discover_dest_path,
    _cleanup_torrent_save_dir,
    _finalize_downloaded_video,
    _format_eta_words,
)


def _spawn_torrent_watcher(
    tasks_or_request: Any,
    repo: Any,
    app_settings: Any,
    transfers: Dict[str, Dict[str, Any]],
    torrent_url: str,
    video_id: str,
    infohash: str,
    file_idx: int,
    poster_url: Optional[str] = None,
) -> asyncio.Task:
    tasks = tasks_or_request if isinstance(tasks_or_request, dict) else _get_download_tasks(tasks_or_request)

    async def _watch_torrent_download() -> None:
        job_dir = app_settings.videos_dir / video_id
        try:
            stalled_missing = 0
            last_wanted_indices: Tuple[int, ...] = ()
            while True:
                if transfers.get(video_id, {}).get("status") == "CANCELLED":
                    return
                torrents_fn = _dep("get_torrents", get_torrents)
                qbit_reachable = True
                if torrents_fn is get_torrents:
                    from backend.torrent_client import get_torrents_with_status as _gtws
                    qbit_reachable, raw_items = await _gtws(torrent_url, hashes=infohash)
                else:
                    raw_items = await torrents_fn(torrent_url, hashes=infohash)
                if not qbit_reachable:
                    # qBittorrent is temporarily unreachable/restarting — wait without marking FAILED
                    await asyncio.sleep(3.0)
                    continue
                infos = [
                    it
                    for it in raw_items
                    if str(it.get("hash") or "").strip().lower() == infohash.strip().lower()
                ]
                if not infos:
                    stalled_missing += 1
                    if stalled_missing > 8:
                        raise RuntimeError("Download source disappeared before completion.")
                    await asyncio.sleep(1.0)
                    continue
                stalled_missing = 0
                raw_info = infos[0]
                norm = normalize_torrent_transfer(raw_info)
                siblings = _active_torrent_siblings(transfers, infohash)
                wanted_indices = tuple(
                    sorted({int(tr.get("file_idx") or 0) for tr in siblings})
                ) or (int(file_idx),)
                if wanted_indices != last_wanted_indices and not norm["is_complete"] and not norm["is_error"]:
                    prio_fn = _dep("prioritize_torrent_files", prioritize_torrent_files)
                    if await prio_fn(torrent_url, infohash, list(wanted_indices)):
                        last_wanted_indices = wanted_indices

                files: Optional[List[Dict[str, Any]]] = None
                file_complete = False
                eff_downloaded = norm["downloaded_bytes"]
                cur_tr = transfers.get(video_id)
                if cur_tr is None:
                    return
                eff_total = norm["total_bytes"] or int(cur_tr.get("total_bytes") or 0)
                eff_pct = norm["percentage"]

                files_fn = _dep("get_torrent_files", get_torrent_files)
                if len(siblings) > 1 or norm["is_complete"]:
                    files = await files_fn(torrent_url, infohash)
                    if files:
                        target_idx = select_target_file_index(files, file_idx)
                        target_file = next(
                            (
                                fobj
                                for pos, fobj in enumerate(files)
                                if int(fobj.get("index") if fobj.get("index") is not None else pos) == target_idx
                            ),
                            None,
                        )
                        if target_file is not None:
                            f_size = max(0, int(target_file.get("size") or 0))
                            raw_fprog = target_file.get("progress")
                            if f_size > 0 and raw_fprog is not None:
                                f_prog = max(0.0, min(1.0, float(raw_fprog)))
                                eff_total = f_size
                                eff_downloaded = int(f_size * f_prog)
                                eff_pct = round(f_prog * 100.0, 1)
                                file_complete = f_prog >= 1.0

                cur_tr = transfers.get(video_id)
                if cur_tr is None:
                    return
                cur_tr.update({
                    "downloaded_bytes": eff_downloaded,
                    "total_bytes": eff_total,
                    "speed_bytes_sec": norm["speed_bytes_sec"],
                    "speed_mbs": norm["speed_mbs"],
                    "eta_seconds": norm["eta_seconds"],
                    "percentage": eff_pct,
                    "peers": norm["peers"],
                    "seeds": norm["seeds"],
                    "leechers": norm["leechers"],
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                })
                if raw_info.get("save_path"):
                    cur_tr["save_path"] = str(raw_info.get("save_path"))

                if norm["is_error"]:
                    raise RuntimeError("Download failed unexpectedly.")
                if norm["is_paused"]:
                    cur_tr["status"] = "PAUSED"
                    cur_tr["stage"] = "Paused"
                    await asyncio.sleep(2.0)
                    continue
                if file_complete or norm["is_complete"]:
                    files = files or await files_fn(torrent_url, infohash)
                    other_active = _active_torrent_siblings(transfers, infohash, exclude_video_id=video_id)
                    eff_save_path = str(
                        raw_info.get("save_path") or transfers.get(video_id, {}).get("save_path") or ""
                    ).strip()
                    found = await asyncio.to_thread(
                        resolve_downloaded_video_file,
                        app_settings.videos_dir,
                        video_id,
                        files,
                        file_idx,
                        save_path=eff_save_path or None,
                    )
                    if found is None or not found.is_file() or found.stat().st_size == 0:
                        if file_complete and not norm["is_complete"]:
                            await asyncio.sleep(1.0)
                            continue
                        raise RuntimeError("Download finished, but no playable video file was found.")
                    ext = found.suffix.lower() or ".mkv"
                    cur_doc = None
                    try:
                        cur_doc = await repo.get_by_id(video_id)
                    except Exception:
                        cur_doc = None
                    cur_title = (
                        (cur_doc.get("title") if isinstance(cur_doc, dict) else None)
                        or transfers.get(video_id, {}).get("title")
                    )
                    final_dest = _build_discover_dest_path(
                        app_settings.videos_dir,
                        video_id,
                        cur_title,
                        ext,
                        filename_hint=found.name,
                        source_path=found,
                    )
                    if other_active:
                        if found.resolve() != final_dest.resolve() and not final_dest.exists():
                            try:
                                await asyncio.to_thread(os.link, str(found), str(final_dest))
                            except OSError:
                                await asyncio.to_thread(shutil.copy2, str(found), str(final_dest))
                    else:
                        await _dep("delete_torrent", delete_torrent)(torrent_url, infohash, delete_files=False)
                        if found.resolve() != final_dest.resolve():
                            await asyncio.to_thread(os.replace, str(found), str(final_dest))
                        if job_dir.is_dir():
                            await asyncio.to_thread(shutil.rmtree, str(job_dir), True)
                        await asyncio.to_thread(
                            _cleanup_torrent_save_dir,
                            app_settings.videos_dir,
                            eff_save_path,
                            job_dir,
                        )
                    await _finalize_downloaded_video(
                        repo, app_settings, transfers, video_id, final_dest, poster_url=poster_url
                    )
                    return

                if video_id not in transfers:
                    return
                transfers[video_id]["status"] = "DOWNLOADING"
                if norm["speed_bytes_sec"] > 0:
                    transfers[video_id]["stage"] = (
                        f"Ready in {_format_eta_words(norm['eta_seconds'])}"
                        if norm["eta_seconds"] > 0
                        else "Downloading..."
                    )
                elif norm["peers"] > 0:
                    transfers[video_id]["stage"] = "Connecting to sources..."
                else:
                    transfers[video_id]["stage"] = "Finding sources..."
                await asyncio.sleep(1.5)
        except asyncio.CancelledError:
            return
        except Exception as exc:
            await repo.update_video(video_id, {"status": "FAILED"})
            if video_id in transfers and transfers[video_id].get("status") != "CANCELLED":
                transfers[video_id].update({
                    "status": "FAILED",
                    "stage": "Download failed",
                    "speed_bytes_sec": 0,
                    "speed_mbs": 0.0,
                    "eta_seconds": 0,
                    "error": str(exc),
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                })
        finally:
            cur_task = asyncio.current_task()
            if cur_task is not None and tasks.get(video_id) is cur_task:
                tasks.pop(video_id, None)

    task = asyncio.create_task(_watch_torrent_download())
    tasks[video_id] = task
    return task
