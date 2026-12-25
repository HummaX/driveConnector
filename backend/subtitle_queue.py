"""Batched Colab GPU subtitle queue, GPU fallback ladder, zero-leak teardown, and subtitle track store."""

import asyncio
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import re
import shutil
import tempfile
import time
from typing import Any, Dict, List, Optional, Set, Tuple
import uuid

try:
    from backend.colab_ai_accounts import (
        build_gpu_ladder,
        build_isolated_colab_env,
        get_active_colab_env,
        hydrate_account_profile,
        list_ai_accounts_and_settings,
        mark_account_token_status,
        mark_gpu_ineligible,
        run_colab_cmd,
    )
    from backend.config import settings
    from backend.subtitle_worker import build_internal_drive_stream_url, extract_lossless_speech_flac
except ImportError:  # pragma: no cover
    from colab_ai_accounts import (  # type: ignore
        build_gpu_ladder,
        build_isolated_colab_env,
        get_active_colab_env,
        hydrate_account_profile,
        list_ai_accounts_and_settings,
        mark_account_token_status,
        mark_gpu_ineligible,
        run_colab_cmd,
    )
    from config import settings  # type: ignore
    from subtitle_worker import build_internal_drive_stream_url, extract_lossless_speech_flac  # type: ignore

logger = logging.getLogger("driveconnector.subtitle_queue")

_TRACKS_SETTING_KEY = "lumio_subtitle_tracks_v1"
_JOBS_SETTING_KEY = "lumio_subtitle_jobs_v1"
_CU_USAGE_SETTING_KEY = "lumio_colab_cu_usage_v1"
_COLAB_SCRIPT_PATH = Path(__file__).resolve().parent / "colab_scripts" / "lumio_transcribe.py"
_COLAB_EXEC_IDLE_TIMEOUT = str(os.environ.get("COLAB_EXEC_IDLE_TIMEOUT", "1800") or "1800")
_COLAB_EXEC_MAX_WALL_SECONDS = float(os.environ.get("COLAB_EXEC_MAX_WALL_SECONDS", "2700") or 2700)
_WARM_IDLE_SECONDS = float(os.environ.get("COLAB_WARM_IDLE_SECONDS", "120") or 120)
_WARM_ELIGIBLE_GPUS = {"T4", "L4"}
_GPU_CU_PER_HOUR: Dict[str, float] = {
    "T4": 1.96,
    "L4": 4.82,
    "A100": 11.77,
    "G4": 11.77,
    "H100": 16.50,
}
_MEMORY_TRACKS: List[Dict[str, Any]] = []
_MEMORY_CU_USAGE: List[Dict[str, Any]] = []
_CIRCUIT_COOLDOWN_SECONDS = float(os.environ.get("COLAB_CIRCUIT_COOLDOWN_SECONDS", "600") or 600)
# Process-wide single-session lock: strictly 1 active Colab session at a time (never concurrent `colab new`)
_GLOBAL_COLAB_SESSION_LOCK = asyncio.Lock()

_TS_LINE_RE = re.compile(
    r"(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})"
)


def get_subtitles_storage_dir(source_type: str = "") -> Path:
    base = Path(settings.STORAGE_DIR).resolve() / "subtitles"
    if source_type in ("drive", "vault", "local"):
        base = base / source_type
    base.mkdir(parents=True, exist_ok=True)
    return base


def _ts_parts_to_ms(h_str: Optional[str], m_str: str, s_str: str, ms_str: str) -> int:
    h = int(h_str.rstrip(":")) if h_str else 0
    return ((h * 3600) + (int(m_str) * 60) + int(s_str)) * 1000 + int(ms_str)


def parse_subtitles_to_cues(raw_text: str) -> List[Dict[str, Any]]:
    """Parse WebVTT or SRT text into normalized [{ start_ms, end_ms, text }] cues."""
    lines = (raw_text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    cues: List[Dict[str, Any]] = []
    i = 0
    n = len(lines)
    while i < n:
        m = _TS_LINE_RE.search(lines[i])
        if not m:
            i += 1
            continue
        start_ms = _ts_parts_to_ms(m.group(1), m.group(2), m.group(3), m.group(4))
        end_ms = _ts_parts_to_ms(m.group(5), m.group(6), m.group(7), m.group(8))
        i += 1
        text_lines: List[str] = []
        while i < n and lines[i].strip() != "":
            # Strip basic VTT tags like <i>, <c>, etc.
            cleaned = re.sub(r"<[^>]+>", "", lines[i]).strip()
            if cleaned:
                text_lines.append(cleaned)
            i += 1
        txt = "\n".join(text_lines).strip()
        if txt:
            cues.append({"start_ms": start_ms, "end_ms": max(start_ms + 200, end_ms), "text": txt})
    return cues


_CU_LOCK = asyncio.Lock()
_TRACKS_LOCK = asyncio.Lock()


def _public_job_view(job: Dict[str, Any]) -> Dict[str, Any]:
    """Return a sanitized copy of a subtitle job safe for API responses (strips server paths & internal IDs)."""
    return {
        k: v
        for k, v in job.items()
        if k not in ("local_path", "drive_account_id")
    }


async def record_cu_usage(repo: Any, entry: Dict[str, Any]) -> None:
    """Persist per-job Colab GPU runtime & estimated Compute Unit usage to MongoDB."""
    async with _CU_LOCK:
        rows: List[Dict[str, Any]] = []
        if repo is not None:
            try:
                doc = await repo.get_setting(_CU_USAGE_SETTING_KEY)
                if isinstance(doc, dict) and isinstance(doc.get("runs"), list):
                    rows = [dict(r) for r in doc["runs"] if isinstance(r, dict)]
            except Exception:
                rows = [dict(r) for r in _MEMORY_CU_USAGE]
        else:
            rows = [dict(r) for r in _MEMORY_CU_USAGE]

        rows.insert(0, dict(entry))
        rows = rows[:100]
        _MEMORY_CU_USAGE.clear()
        _MEMORY_CU_USAGE.extend(rows)
        if repo is not None:
            try:
                await repo.save_setting(_CU_USAGE_SETTING_KEY, {"runs": rows})
            except Exception as exc:
                logger.debug("Could not persist CU usage log: %s", exc)


async def get_cu_usage_summary(repo: Any) -> Dict[str, Any]:
    """Aggregate Colab Compute Unit usage by GPU, account, and recent transcription jobs."""
    rows: List[Dict[str, Any]] = []
    if repo is not None:
        try:
            doc = await repo.get_setting(_CU_USAGE_SETTING_KEY)
            if isinstance(doc, dict) and isinstance(doc.get("runs"), list):
                rows = [dict(r) for r in doc["runs"] if isinstance(r, dict)]
        except Exception:
            rows = [dict(r) for r in _MEMORY_CU_USAGE]
    else:
        rows = [dict(r) for r in _MEMORY_CU_USAGE]

    total_runtime = 0.0
    total_cu = 0.0
    by_gpu: Dict[str, Dict[str, Any]] = {}
    by_account: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        rt = float(r.get("runtime_seconds") or 0.0)
        cu = float(r.get("cu_estimated") or 0.0)
        gpu = str(r.get("gpu_tier") or "T4").upper()
        acct = str(r.get("account_email") or r.get("account_id") or "default")
        total_runtime += rt
        total_cu += cu
        g = by_gpu.setdefault(gpu, {"gpu_tier": gpu, "jobs": 0, "runtime_seconds": 0.0, "cu_estimated": 0.0})
        g["jobs"] += 1
        g["runtime_seconds"] = round(g["runtime_seconds"] + rt, 1)
        g["cu_estimated"] = round(g["cu_estimated"] + cu, 4)
        a = by_account.setdefault(acct, {"account": acct, "jobs": 0, "runtime_seconds": 0.0, "cu_estimated": 0.0})
        a["jobs"] += 1
        a["runtime_seconds"] = round(a["runtime_seconds"] + rt, 1)
        a["cu_estimated"] = round(a["cu_estimated"] + cu, 4)

    return {
        "total_jobs": len(rows),
        "total_runtime_seconds": round(total_runtime, 1),
        "total_cu_estimated": round(total_cu, 3),
        "gpu_rates_per_hour": dict(_GPU_CU_PER_HOUR),
        "by_gpu": sorted(by_gpu.values(), key=lambda x: x["cu_estimated"], reverse=True),
        "by_account": sorted(by_account.values(), key=lambda x: x["cu_estimated"], reverse=True),
        "recent_runs": rows[:30],
    }


async def load_subtitle_tracks(repo: Any) -> List[Dict[str, Any]]:
    if repo is not None:
        try:
            doc = await repo.get_setting(_TRACKS_SETTING_KEY)
            if isinstance(doc, dict) and isinstance(doc.get("tracks"), list):
                return [dict(t) for t in doc["tracks"] if isinstance(t, dict)]
        except Exception as exc:
            logger.debug("Could not load subtitle tracks from DB: %s", exc)
    return [dict(t) for t in _MEMORY_TRACKS]


async def save_subtitle_tracks(repo: Any, tracks: List[Dict[str, Any]]) -> None:
    clean = [dict(t) for t in tracks]
    _MEMORY_TRACKS.clear()
    _MEMORY_TRACKS.extend(clean)
    if repo is not None:
        try:
            await repo.save_setting(_TRACKS_SETTING_KEY, {"tracks": clean})
        except Exception as exc:
            logger.warning("Could not persist subtitle tracks to MongoDB: %s", exc)


async def list_tracks_for_source(
    repo: Any,
    *,
    source_type: str,
    source_id: str,
    owner_username: Optional[str] = None,
    is_admin: bool = False,
) -> List[Dict[str, Any]]:
    all_tracks = await load_subtitle_tracks(repo)
    out = []
    for t in all_tracks:
        if t.get("source_type") != source_type or t.get("source_id") != source_id:
            continue
        track_owner = str(t.get("owner_username") or "").strip()
        if not is_admin and owner_username and (not track_owner or track_owner != owner_username):
            continue
        out.append(t)
    out.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
    return out


async def get_subtitle_track_by_id(repo: Any, track_id: str) -> Optional[Dict[str, Any]]:
    for t in await load_subtitle_tracks(repo):
        if t.get("track_id") == track_id:
            return t
    return None


async def delete_subtitle_track(repo: Any, track_id: str) -> bool:
    async with _TRACKS_LOCK:
        tracks = await load_subtitle_tracks(repo)
        target = next((t for t in tracks if t.get("track_id") == track_id), None)
        if not target:
            return False
        for key in ("srt_path", "vtt_path"):
            p = target.get(key)
            if p:
                try:
                    Path(p).unlink(missing_ok=True)
                except OSError:
                    pass
        remaining = [t for t in tracks if t.get("track_id") != track_id]
        await save_subtitle_tracks(repo, remaining)
        return True


async def upsert_subtitle_track(repo: Any, track_doc: Dict[str, Any]) -> None:
    """Atomically replace any existing track for the same (source, language, task, owner) and persist."""
    async with _TRACKS_LOCK:
        tracks = await load_subtitle_tracks(repo)
        kept: List[Dict[str, Any]] = []
        for old in tracks:
            if (
                old.get("source_type") == track_doc["source_type"]
                and old.get("source_id") == track_doc["source_id"]
                and old.get("language") == track_doc["language"]
                and old.get("task") == track_doc["task"]
                and old.get("owner_username") == track_doc["owner_username"]
            ):
                for key in ("srt_path", "vtt_path"):
                    p = old.get(key)
                    if p:
                        try:
                            Path(p).unlink(missing_ok=True)
                        except OSError:
                            pass
                continue
            kept.append(old)
        kept.append(track_doc)
        await save_subtitle_tracks(repo, kept)


def _clean_cli_error_tail(lines: List[str]) -> str:
    """Strip Rich/ANSI box-drawing noise and Colab boilerplate footers for clean UI messages."""
    cleaned_parts: List[str] = []
    skip_phrases = (
        "manually install dependencies",
        "open examples",
        "if your import is failing",
        "common dependencies, click",
        "button below",
        "------",
    )
    for raw in lines[-35:]:
        # Remove ANSI escape sequences and Rich box-drawing characters
        s = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", raw or "")
        s = re.sub(r"[╭╮╰╯│─━┃┏┓┗┛┣┫┳┻╋]+", " ", s)
        s = re.sub(r"\s+", " ", s).strip()
        if not s or s.isdigit():
            continue
        if s.startswith("LUMIO_EVENT:"):
            continue
        low = s.lower()
        if any(p in low for p in skip_phrases):
            continue
        cleaned_parts.append(s)
    joined = " | ".join(cleaned_parts[-4:])
    return joined[:260] if joined else "Colab execution returned a non-zero exit code."


def _is_entitlement_error(text: str) -> bool:
    low = (text or "").lower()
    return any(
        k in low
        for k in (
            "not available on your",
            "subscription",
            "upgrade",
            "not entitled",
            "pro+",
            "not permitted",
            "invalid gpu",
            "unsupported gpu",
            "plan does not include",
        )
    )


def _is_capacity_or_503_error(text: str) -> bool:
    low = (text or "").lower()
    return any(
        k in low
        for k in (
            "503",
            "capacity",
            "unavailable",
            "cannot connect to gpu",
            "no backend",
            "timed out",
            "timeout",
            "busy",
            "try again",
            "resource exhausted",
            "limit reached",
            "temporarily",
        )
    )


def _is_auth_or_cu_exhausted_error(text: str) -> bool:
    low = (text or "").lower()
    return any(
        k in low
        for k in (
            "invalid_grant",
            "unauthorized",
            "401",
            "not logged in",
            "expired",
            "compute unit",
            "0 compute",
            "out of compute",
            "quota exceeded",
            "usage limit",
        )
    )


def _is_circuit_breaker_error(text: str) -> bool:
    """Detect HTTP 503 capacity or 403/block errors that must trip the 10-min anti-ban circuit breaker."""
    low = (text or "").lower()
    return _is_capacity_or_503_error(low) or any(
        k in low
        for k in (
            "403",
            "forbidden",
            "blocked",
            "abuse",
            "captcha",
            "rate limit",
            "too many requests",
            "429",
            "suspended",
            "denied",
        )
    )


async def sweep_orphaned_colab_sessions(repo: Any) -> int:
    """Startup crash-recovery sweep: stop any leftover `lumio_sub_*` Colab VMs across all profiles."""
    if not shutil.which("colab"):
        return 0
    info = await list_ai_accounts_and_settings(repo)
    stopped = 0
    for acct in info.get("accounts") or []:
        aid = str(acct.get("account_id") or "")
        if not aid:
            continue
        try:
            pdir = await hydrate_account_profile(repo, aid)
            env, cfg = build_isolated_colab_env(pdir)
            rc, out, _ = await run_colab_cmd(["sessions"], env=env, config_path=cfg, timeout=20.0)
            if rc != 0 or not out:
                continue
            session_names = set(re.findall(r"(lumio_sub_[A-Za-z0-9_-]+)", out))
            for sname in session_names:
                try:
                    await run_colab_cmd(["stop", "-s", sname], env=env, config_path=cfg, timeout=25.0)
                    stopped += 1
                    logger.info("Stopped orphaned Colab session %s on account %s", sname, aid)
                except Exception as exc:
                    logger.warning("Failed stopping orphaned Colab session %s: %s", sname, exc)
        except Exception as exc:
            logger.debug("Orphan sweep skipped for %s: %s", aid, exc)
    return stopped


class SubtitleQueueManager:
    """Single-session batched Colab GPU queue with automatic GPU fallback ladder & guaranteed teardown."""

    def __init__(self) -> None:
        self._queue: List[Dict[str, Any]] = []
        self._jobs: Dict[str, Dict[str, Any]] = {}
        self._cancel_events: Dict[str, asyncio.Event] = {}
        self._worker_task: Optional[asyncio.Task[None]] = None
        self._active_account_ids: Set[str] = set()
        self._lock = asyncio.Lock()
        self._wake_event = asyncio.Event()
        self._circuit_open_until: float = 0.0
        self._circuit_reason: str = ""

    def get_circuit_breaker_status(self) -> Dict[str, Any]:
        remaining = max(0, int(round(self._circuit_open_until - time.monotonic())))
        return {
            "open": remaining > 0,
            "remaining_seconds": remaining,
            "reason": self._circuit_reason if remaining > 0 else "",
        }

    def _trip_circuit_breaker(self, reason: str) -> None:
        self._circuit_open_until = time.monotonic() + _CIRCUIT_COOLDOWN_SECONDS
        self._circuit_reason = str(reason or "Colab 503/403 block")[:200]
        logger.warning(
            "Colab anti-ban circuit breaker TRIPPED for %ds: %s",
            int(_CIRCUIT_COOLDOWN_SECONDS),
            self._circuit_reason,
        )

    def reset_circuit_breaker(self) -> None:
        self._circuit_open_until = 0.0
        self._circuit_reason = ""

    def _assert_circuit_closed(self) -> None:
        st = self.get_circuit_breaker_status()
        if st["open"]:
            mins, secs = divmod(st["remaining_seconds"], 60)
            raise RuntimeError(
                f"Colab GPU provisioning paused for {mins}m {secs}s (anti-ban cooldown after 503/403). Try again shortly."
            )

    def active_account_ids(self) -> Set[str]:
        return set(self._active_account_ids)

    def get_job(self, job_id: str) -> Optional[Dict[str, Any]]:
        j = self._jobs.get(job_id)
        return dict(j) if j else None

    def list_jobs_for_source(
        self,
        source_type: str,
        source_id: str,
        *,
        owner_username: Optional[str] = None,
        is_admin: bool = False,
    ) -> List[Dict[str, Any]]:
        rows = []
        for j in self._jobs.values():
            if j.get("source_type") != source_type or j.get("source_id") != source_id:
                continue
            j_owner = str(j.get("owner_username") or "").strip()
            if not is_admin and owner_username and (not j_owner or j_owner != owner_username):
                continue
            rows.append(_public_job_view(j))
        rows.sort(key=lambda r: float(r.get("created_ts") or 0.0), reverse=True)
        return rows

    def _prune_finished_jobs(self) -> None:
        if len(self._jobs) <= 100:
            return
        finished = [
            (jid, float(j.get("created_ts") or 0.0))
            for jid, j in self._jobs.items()
            if j.get("status") in ("LOCAL_READY", "FAILED", "CANCELLED")
        ]
        finished.sort(key=lambda pair: pair[1])
        excess = len(self._jobs) - 100
        for jid, _ in finished[:excess]:
            self._jobs.pop(jid, None)
            self._cancel_events.pop(jid, None)

    def _publish_sse(self, app: Any, job: Dict[str, Any]) -> None:
        job["updated_at"] = datetime.now(timezone.utc).isoformat()
        snap = {
            "id": job["job_id"],
            "video_id": job["job_id"],
            "job_id": job["job_id"],
            "owner_username": job["owner_username"],
            "title": f"Subtitles: {job['title']}",
            "source": "SUBTITLE_AI",
            "source_type": job["source_type"],
            "source_id": job["source_id"],
            "is_hidden": job["source_type"] == "vault",
            "status": job["status"],
            "stage": job["stage"],
            "percentage": float(job.get("percentage") or 0.0),
            "gpu_tier": job.get("gpu_tier") or "",
            "engine": job.get("engine") or "",
            "track_id": job.get("track_id") or "",
            "updated_at": job["updated_at"],
        }
        transfers = getattr(getattr(app, "state", None), "transfers", None)
        if isinstance(transfers, dict):
            transfers[job["job_id"]] = snap
        broker = getattr(getattr(app, "state", None), "transfer_broker", None)
        if broker is not None:
            if hasattr(broker, "schedule_publish"):
                try:
                    broker.schedule_publish(job["job_id"], snap)
                except Exception:
                    pass
            elif hasattr(broker, "set_transfer"):
                try:
                    asyncio.create_task(broker.set_transfer(job["job_id"], snap))
                except Exception:
                    pass

    async def _persist_jobs(self, repo: Any) -> None:
        if repo is None:
            return
        try:
            recent = sorted(self._jobs.values(), key=lambda j: float(j.get("created_ts") or 0.0), reverse=True)[:40]
            await repo.save_setting(_JOBS_SETTING_KEY, {"jobs": recent})
        except Exception:
            pass

    async def enqueue_job(
        self,
        *,
        app: Any,
        repo: Any,
        username: str,
        source_type: str,
        source_id: str,
        account_id: str = "",
        local_path: str = "",
        title: str = "Video",
        language: str = "en",
        task: str = "transcribe",
        engine: str = "auto",
    ) -> Dict[str, Any]:
        # Enforce anti-ban circuit breaker before accepting new provisioning work
        self._assert_circuit_closed()
        # Validate that at least one Google AI account is connected before queueing
        await get_active_colab_env(repo)

        job_id = f"sub-{uuid.uuid4().hex[:12]}"
        job: Dict[str, Any] = {
            "job_id": job_id,
            "owner_username": username,
            "source_type": source_type,
            "source_id": source_id,
            "drive_account_id": account_id,
            "local_path": local_path,
            "title": title,
            "language": (language or "en").strip().lower(),
            "task": "translate" if str(task).lower() == "translate" else "transcribe",
            "engine_pref": (engine or "auto").strip().lower(),
            "status": "QUEUED",
            "stage": "Queued for Colab GPU...",
            "percentage": 0.0,
            "gpu_tier": "",
            "engine": "",
            "track_id": "",
            "error": "",
            "created_ts": time.time(),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        async with self._lock:
            self._jobs[job_id] = job
            self._cancel_events[job_id] = asyncio.Event()
            self._queue.append(job)
            self._wake_event.set()
            self._publish_sse(app, job)
            await self._persist_jobs(repo)
            if self._worker_task is None or self._worker_task.done():
                self._worker_task = asyncio.create_task(self._run_batch_loop(app, repo))
        return _public_job_view(job)

    def cancel_job(self, app: Any, job_id: str, username: str, is_admin: bool = False) -> Dict[str, Any]:
        job = self._jobs.get(job_id)
        if not job:
            raise KeyError("Subtitle job not found.")
        if not is_admin and job.get("owner_username") != username:
            raise PermissionError("Not authorized to cancel this subtitle job.")
        ev = self._cancel_events.get(job_id)
        if ev is not None:
            ev.set()
        job["status"] = "CANCELLED"
        job["stage"] = "Cancelled"
        self._publish_sse(app, job)
        return _public_job_view(job)

    async def _provision_session_with_fallback(
        self,
        *,
        app: Any,
        repo: Any,
        first_job: Dict[str, Any],
        session_name: str,
    ) -> Tuple[Dict[str, Any], str]:
        """Provision ONE Colab GPU VM using strict max 1-step fallback and 503/403 circuit breaker."""
        self._assert_circuit_closed()
        colab_ctx = await get_active_colab_env(repo)
        gpu_pref = colab_ctx["gpu_preference"]
        candidates = colab_ctx["candidates"]
        last_err = "Unable to provision any Google Colab GPU runtime."
        saw_block_or_503 = False

        for cand in candidates:
            aid = cand["account_id"]
            env = cand["env"]
            cfg_path = cand["config_path"]
            # Anti-ban: strictly max 2 attempts (preferred GPU -> at most 1 fallback step to T4)
            ladder = build_gpu_ladder(gpu_pref, cand.get("ineligible_gpus"))[:2]

            for tier in ladder:
                if self._cancel_events.get(first_job["job_id"], asyncio.Event()).is_set():
                    raise asyncio.CancelledError("Cancelled while provisioning GPU")

                first_job["status"] = "DOWNLOADING"
                first_job["stage"] = f"Provisioning Colab {tier} GPU..."
                first_job["percentage"] = 5.0
                self._publish_sse(app, first_job)

                # NEVER pass --high-mem; COLAB_CLI_ASSIGN_RETRIES=0 enforced inside run_colab_cmd
                timed_out = False
                try:
                    rc, out, err = await run_colab_cmd(
                        ["new", "-s", session_name, "--gpu", tier],
                        env=env,
                        config_path=cfg_path,
                        timeout=75.0,
                    )
                except Exception as exc:
                    rc, out, err = 1, "", str(exc)
                    timed_out = "timed out" in err.lower()

                if timed_out:
                    # Best-effort stop in case Colab assigned the VM right as our CLI timed out
                    try:
                        await run_colab_cmd(["stop", "-s", session_name], env=env, config_path=cfg_path, timeout=20.0)
                    except Exception:
                        pass

                combined = f"{out}\n{err}".strip()
                if rc == 0:
                    logger.info("Provisioned Colab session %s on %s (account %s)", session_name, tier, aid)
                    return cand, tier

                last_err = combined or f"colab new --gpu {tier} failed (exit {rc})"
                if _is_auth_or_cu_exhausted_error(combined):
                    if "unauthorized" in combined.lower() or "invalid_grant" in combined.lower():
                        await mark_account_token_status(repo, aid, "reauth_required")
                    logger.warning("Account %s unavailable (%s); trying next fallback account", aid, last_err[:140])
                    break

                if _is_entitlement_error(combined):
                    await mark_gpu_ineligible(repo, aid, tier)
                    logger.info("Account %s not entitled to %s; using 1-step fallback", aid, tier)
                    continue

                if _is_circuit_breaker_error(combined):
                    saw_block_or_503 = True
                    logger.warning("Colab %s returned 503/403 (%s); trying final fallback step", tier, last_err[:120])
                    continue

                logger.warning("Colab %s failed (%s); trying final fallback step", tier, last_err[:140])

        if saw_block_or_503:
            self._trip_circuit_breaker(last_err)
            raise RuntimeError(
                f"Colab capacity/block error (503/403) after fallback; provisioning paused for {int(_CIRCUIT_COOLDOWN_SECONDS // 60)}m to protect account."
            )

        raise RuntimeError(f"Colab GPU provisioning failed: {last_err[:240]}")

    async def _run_remote_exec_streaming(
        self,
        *,
        app: Any,
        job: Dict[str, Any],
        session_name: str,
        env: Dict[str, str],
        cfg_path: Path,
        cancel_ev: asyncio.Event,
    ) -> None:
        colab_bin = shutil.which("colab")
        if not colab_bin:
            raise RuntimeError("google-colab-cli ('colab') not installed.")

        cmd = [
            colab_bin,
            "--config",
            str(cfg_path),
            "exec",
            "-s",
            session_name,
            "--timeout",
            _COLAB_EXEC_IDLE_TIMEOUT,
            "-f",
            str(_COLAB_SCRIPT_PATH),
        ]
        exec_env = dict(env)
        exec_env["COLAB_CLI_ASSIGN_RETRIES"] = "0"
        exec_env["NO_COLOR"] = "1"
        exec_env["TERM"] = "dumb"
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            env=exec_env,
        )
        tail_lines: List[str] = []
        started_mono = time.monotonic()

        try:
            assert proc.stdout is not None
            while True:
                if cancel_ev.is_set():
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    raise asyncio.CancelledError("Subtitle job cancelled by user.")
                if (time.monotonic() - started_mono) > _COLAB_EXEC_MAX_WALL_SECONDS:
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    raise RuntimeError("Colab transcription exceeded maximum runtime limit (45m).")
                try:
                    raw_line = await asyncio.wait_for(proc.stdout.readline(), timeout=1.0)
                except asyncio.TimeoutError:
                    if proc.returncode is not None:
                        break
                    continue
                if not raw_line:
                    break
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                tail_lines.append(line)
                if len(tail_lines) > 40:
                    tail_lines.pop(0)
                if line.startswith("LUMIO_EVENT:"):
                    try:
                        ev_data = json.loads(line[len("LUMIO_EVENT:") :])
                        if ev_data.get("gpu"):
                            job["gpu_tier"] = str(ev_data["gpu"])
                        if ev_data.get("engine"):
                            job["engine"] = str(ev_data["engine"])
                        if ev_data.get("stage"):
                            job["stage"] = str(ev_data["stage"])
                        if ev_data.get("percentage") is not None:
                            # Map remote 0..100 into overall 20..92
                            job["percentage"] = round(20.0 + float(ev_data["percentage"]) * 0.72, 1)
                        self._publish_sse(app, job)
                    except Exception:
                        pass

            rc = await proc.wait()
            if rc != 0:
                raise RuntimeError("Colab transcription failed: " + _clean_cli_error_tail(tail_lines))
        finally:
            if proc.returncode is None:
                try:
                    proc.kill()
                except Exception:
                    pass
                try:
                    await proc.wait()
                except Exception:
                    pass

    async def _run_batch_loop(self, app: Any, repo: Any) -> None:
        while True:
            async with self._lock:
                # Drop any pre-cancelled jobs before provisioning a GPU VM
                while self._queue and self._cancel_events.get(self._queue[0]["job_id"], asyncio.Event()).is_set():
                    self._queue.pop(0)
                if not self._queue:
                    return
                first_job = self._queue[0]

            # Global single-session lock: strictly 1 active Colab VM across the entire backend
            async with _GLOBAL_COLAB_SESSION_LOCK:
                await self._run_locked_session_batch(app, repo, first_job)

    async def _extract_audio_for_job(self, job: Dict[str, Any], cancel_ev: asyncio.Event) -> Tuple[Path, float]:
        if job["source_type"] == "drive":
            src_input = build_internal_drive_stream_url(
                account_id=job["drive_account_id"] or "primary",
                file_id=job["source_id"],
                username=job["owner_username"],
            )
        else:
            src_input = job["local_path"]
            if not src_input or not os.path.isfile(src_input):
                raise RuntimeError("Source video file is not available on server disk.")
        return await extract_lossless_speech_flac(src_input, job["job_id"], cancel_event=cancel_ev)

    async def _run_locked_session_batch(self, app: Any, repo: Any, first_job: Dict[str, Any]) -> None:
            batch_id = uuid.uuid4().hex[:10]
            session_name = f"lumio_sub_{batch_id}"
            active_cand: Optional[Dict[str, Any]] = None
            assigned_gpu = ""
            # Start VPS ffmpeg audio extraction IN PARALLEL with `colab new` to save ~15-25s!
            first_job_id = first_job["job_id"]
            first_cancel_ev = self._cancel_events.get(first_job_id, asyncio.Event())
            pre_extract_task: Optional[asyncio.Task[Tuple[Path, float]]] = asyncio.create_task(
                self._extract_audio_for_job(first_job, first_cancel_ev)
            )
            pre_extracted_consumed = False

            try:
                try:
                    active_cand, assigned_gpu = await self._provision_session_with_fallback(
                        app=app,
                        repo=repo,
                        first_job=first_job,
                        session_name=session_name,
                    )
                except asyncio.CancelledError:
                    if first_cancel_ev.is_set():
                        async with self._lock:
                            self._queue = [j for j in self._queue if j.get("job_id") != first_job_id]
                            self._cancel_events.pop(first_job_id, None)
                        return
                    raise
                self._active_account_ids.add(active_cand["account_id"])
                env = active_cand["env"]
                cfg_path = active_cand["config_path"]

                # Process queued jobs in this warm session; keep T4/L4 warm for up to 2 min idle (0s for H100/G4/A100)
                while True:
                    job: Optional[Dict[str, Any]] = None
                    async with self._lock:
                        while self._queue and self._cancel_events.get(self._queue[0]["job_id"], asyncio.Event()).is_set():
                            self._queue.pop(0)
                        if self._queue:
                            job = self._queue.pop(0)
                        else:
                            self._wake_event.clear()

                    if job is None:
                        if assigned_gpu in _WARM_ELIGIBLE_GPUS and _WARM_IDLE_SECONDS > 0:
                            logger.info(
                                "Keeping warm Colab %s session %s alive for up to %ds for quick follow-up jobs",
                                assigned_gpu,
                                session_name,
                                int(_WARM_IDLE_SECONDS),
                            )
                            try:
                                await asyncio.wait_for(self._wake_event.wait(), timeout=_WARM_IDLE_SECONDS)
                                continue
                            except asyncio.TimeoutError:
                                break
                        break

                    cancel_ev = self._cancel_events.get(job["job_id"], asyncio.Event())
                    if cancel_ev.is_set():
                        continue

                    flac_path: Optional[Path] = None
                    job_json_local: Optional[Path] = None
                    dl_tmp_dir: Optional[Path] = None
                    remote_audio = f"/content/lumio_audio_{job['job_id']}.flac"
                    remote_stem = f"/content/lumio_out_{job['job_id']}"
                    job_gpu_started_mono = time.monotonic()
                    job_duration_sec = 0.0
                    job_cue_count = 0
                    job_final_engine = ""
                    job_final_status = "FAILED"

                    try:
                        job["status"] = "DOWNLOADING"
                        job["gpu_tier"] = assigned_gpu
                        job["stage"] = f"Extracting audio on VPS ({assigned_gpu} ready)..."
                        job["percentage"] = 10.0
                        self._publish_sse(app, job)

                        if pre_extract_task is not None and not pre_extracted_consumed and job["job_id"] == first_job_id:
                            pre_extracted_consumed = True
                            flac_path, duration_sec = await pre_extract_task
                        else:
                            flac_path, duration_sec = await self._extract_audio_for_job(job, cancel_ev)
                        job_duration_sec = float(duration_sec or 0.0)

                        job["stage"] = f"Uploading lossless FLAC to Colab {assigned_gpu}..."
                        job["percentage"] = 18.0
                        self._publish_sse(app, job)

                        job_cfg = {
                            "audio_path": remote_audio,
                            "output_stem": remote_stem,
                            "language": job["language"],
                            "task": job["task"],
                            "engine": job["engine_pref"],
                        }
                        fd, jpath = tempfile.mkstemp(prefix="lumio_job_", suffix=".json")
                        os.close(fd)
                        job_json_local = Path(jpath)
                        job_json_local.write_text(json.dumps(job_cfg), encoding="utf-8")

                        rc_up1, _, err_up1 = await run_colab_cmd(
                            ["upload", "-s", session_name, str(flac_path), remote_audio],
                            env=env,
                            config_path=cfg_path,
                            timeout=180.0,
                        )
                        if rc_up1 != 0:
                            raise RuntimeError(f"Colab audio upload failed: {err_up1[:200]}")

                        rc_up2, _, err_up2 = await run_colab_cmd(
                            ["upload", "-s", session_name, str(job_json_local), "/content/lumio_job.json"],
                            env=env,
                            config_path=cfg_path,
                            timeout=45.0,
                        )
                        if rc_up2 != 0:
                            raise RuntimeError(f"Colab job config upload failed: {err_up2[:200]}")

                        job["status"] = "PROCESSING"
                        self._publish_sse(app, job)

                        await self._run_remote_exec_streaming(
                            app=app,
                            job=job,
                            session_name=session_name,
                            env=env,
                            cfg_path=cfg_path,
                            cancel_ev=cancel_ev,
                        )

                        job["stage"] = "Downloading generated SRT & VTT tracks..."
                        job["percentage"] = 94.0
                        self._publish_sse(app, job)

                        dl_tmp_dir = Path(tempfile.mkdtemp(prefix="lumio_sub_dl_"))
                        local_srt_tmp = dl_tmp_dir / "out.srt"
                        local_vtt_tmp = dl_tmp_dir / "out.vtt"
                        local_meta_tmp = dl_tmp_dir / "out.meta.json"

                        for r_ext, l_target in (
                            (".srt", local_srt_tmp),
                            (".vtt", local_vtt_tmp),
                            (".meta.json", local_meta_tmp),
                        ):
                            rc_dl, _, err_dl = await run_colab_cmd(
                                ["download", "-s", session_name, f"{remote_stem}{r_ext}", str(l_target)],
                                env=env,
                                config_path=cfg_path,
                                timeout=60.0,
                            )
                            if rc_dl != 0 and r_ext != ".meta.json":
                                raise RuntimeError(f"Colab download {r_ext} failed: {err_dl[:200]}")

                        # Clean remote Colab temp files immediately after download
                        for rem in (remote_audio, "/content/lumio_job.json", f"{remote_stem}.srt", f"{remote_stem}.vtt", f"{remote_stem}.meta.json"):
                            await run_colab_cmd(["rm", "-s", session_name, rem], env=env, config_path=cfg_path, timeout=20.0)

                        meta = {}
                        if local_meta_tmp.is_file():
                            try:
                                meta = json.loads(local_meta_tmp.read_text(encoding="utf-8"))
                            except Exception:
                                meta = {}

                        track_id = f"tr_{uuid.uuid4().hex[:12]}"
                        dest_dir = get_subtitles_storage_dir(job["source_type"])
                        final_srt = dest_dir / f"{track_id}.srt"
                        final_vtt = dest_dir / f"{track_id}.vtt"
                        shutil.copy2(local_srt_tmp, final_srt)
                        shutil.copy2(local_vtt_tmp, final_vtt)

                        actual_gpu = str(meta.get("gpu_tier") or assigned_gpu or "GPU")
                        actual_engine = str(meta.get("engine") or "Cohere Transcribe 2.0")
                        actual_lang = str(meta.get("language") or job["language"] or "en")
                        cue_count = int(meta.get("cue_count") or len(parse_subtitles_to_cues(final_vtt.read_text(encoding="utf-8"))))

                        lang_names = {
                            "en": "English",
                            "es": "Spanish",
                            "fr": "French",
                            "de": "German",
                            "ja": "Japanese",
                            "ko": "Korean",
                            "zh": "Chinese",
                            "ar": "Arabic",
                            "ur": "Urdu",
                            "hi": "Hindi",
                            "pt": "Portuguese",
                            "ru": "Russian",
                            "it": "Italian",
                        }
                        friendly_lang = lang_names.get(actual_lang.lower(), actual_lang.upper())
                        track_label = (
                            f"{friendly_lang} (Translated)" if job["task"] == "translate" else friendly_lang
                        )
                        track_doc = {
                            "track_id": track_id,
                            "owner_username": job["owner_username"],
                            "source_type": job["source_type"],
                            "source_id": job["source_id"],
                            "drive_account_id": job.get("drive_account_id") or "",
                            "title": job["title"],
                            "language": actual_lang,
                            "task": job["task"],
                            "label": track_label,
                            "gpu_tier": actual_gpu,
                            "engine": actual_engine,
                            "fallback_reason": str(meta.get("fallback_reason") or ""),
                            "compute_type": str(meta.get("compute_type") or ""),
                            "cue_count": cue_count,
                            "duration_seconds": round(duration_sec, 1),
                            "srt_path": str(final_srt),
                            "vtt_path": str(final_vtt),
                            "created_at": datetime.now(timezone.utc).isoformat(),
                        }

                        await upsert_subtitle_track(repo, track_doc)

                        job["status"] = "LOCAL_READY"
                        job["gpu_tier"] = actual_gpu
                        job["engine"] = actual_engine
                        job["track_id"] = track_id
                        job["percentage"] = 100.0
                        job["stage"] = f"Transcribed on {actual_gpu} via {actual_engine} ({cue_count} cues)"
                        job_cue_count = cue_count
                        job_final_engine = actual_engine
                        job_final_status = "COMPLETED"
                        self._publish_sse(app, job)
                        await self._persist_jobs(repo)

                    except asyncio.CancelledError:
                        job["status"] = "CANCELLED"
                        job["stage"] = "Cancelled"
                        job_final_status = "CANCELLED"
                        self._publish_sse(app, job)
                    except Exception as exc:
                        logger.warning("Subtitle job %s failed: %s", job["job_id"], exc)
                        job["status"] = "FAILED"
                        job["error"] = str(exc)
                        job["stage"] = f"Failed: {str(exc)[:180]}"
                        job_final_status = "FAILED"
                        self._publish_sse(app, job)
                        await self._persist_jobs(repo)
                    finally:
                        elapsed_gpu_sec = max(1.0, round(time.monotonic() - job_gpu_started_mono, 1))
                        gpu_used = str(job.get("gpu_tier") or assigned_gpu or "T4").upper()
                        cu_rate = float(_GPU_CU_PER_HOUR.get(gpu_used, 2.0))
                        cu_est = round((elapsed_gpu_sec / 3600.0) * cu_rate, 4)
                        await record_cu_usage(
                            repo,
                            {
                                "job_id": job["job_id"],
                                "timestamp": datetime.now(timezone.utc).isoformat(),
                                "video_title": job.get("title") or job.get("source_id") or "Video",
                                "source_type": job.get("source_type") or "local",
                                "owner_username": job.get("owner_username") or "",
                                "account_id": active_cand.get("account_id", "") if active_cand else "",
                                "account_email": active_cand.get("email", "") if active_cand else "",
                                "gpu_tier": gpu_used,
                                "engine": job_final_engine or job.get("engine") or "Cohere Transcribe 2.0",
                                "video_duration_seconds": round(job_duration_sec, 1),
                                "runtime_seconds": elapsed_gpu_sec,
                                "cu_estimated": cu_est,
                                "cue_count": job_cue_count,
                                "status": job_final_status,
                            },
                        )
                        if flac_path is not None:
                            flac_path.unlink(missing_ok=True)
                        if job_json_local is not None:
                            job_json_local.unlink(missing_ok=True)
                        if dl_tmp_dir is not None and dl_tmp_dir.exists():
                            shutil.rmtree(dl_tmp_dir, ignore_errors=True)
                        self._cancel_events.pop(job["job_id"], None)
                        self._prune_finished_jobs()

            except Exception as batch_exc:
                logger.warning("Colab GPU batch provisioning failed: %s", batch_exc)
                async with self._lock:
                    while self._queue:
                        j = self._queue.pop(0)
                        j["status"] = "FAILED"
                        j["error"] = str(batch_exc)
                        j["stage"] = f"Failed: {str(batch_exc)[:180]}"
                        self._publish_sse(app, j)
                await self._persist_jobs(repo)
            finally:
                # Clean up pre-extracted audio if provisioning failed or first job was skipped
                if pre_extract_task is not None and not pre_extracted_consumed:
                    if not pre_extract_task.done():
                        pre_extract_task.cancel()
                    try:
                        leftover_flac, _ = await pre_extract_task
                        leftover_flac.unlink(missing_ok=True)
                    except BaseException:
                        pass
                # GUARANTEED zero-leak teardown: immediately stop the Colab GPU VM (0s on H100/G4/A100, or after 2m idle on T4/L4)
                if active_cand is not None:
                    self._active_account_ids.discard(active_cand["account_id"])
                    try:
                        await run_colab_cmd(
                            ["stop", "-s", session_name],
                            env=active_cand["env"],
                            config_path=active_cand["config_path"],
                            timeout=30.0,
                        )
                        logger.info("Terminated Colab GPU session %s immediately after batch completion", session_name)
                    except Exception as stop_exc:
                        logger.warning("Colab stop notice for %s: %s", session_name, stop_exc)


subtitle_queue_manager = SubtitleQueueManager()
