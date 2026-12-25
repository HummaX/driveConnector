"""Durable job queue and live transfer event broker (Redis with in-process fallback).

* Transfer state is mirrored in a local dict (``transfers_mirror``) and, when Redis is
  configured, in the ``dc:transfers`` hash so API and worker processes share it.
* Jobs are pushed to ``dc:jobs:queue`` and claimed atomically with BLMOVE into
  ``dc:jobs:processing``; interrupted jobs are re-queued on worker start.
* ``iter_sse_events`` yields Server-Sent Events scoped to the requesting user.
"""

import asyncio
from datetime import datetime
import json
import logging
import time
from typing import Any, AsyncIterator, Awaitable, Callable, Dict, List, Optional, Tuple
import uuid

logger = logging.getLogger("driveconnector.queue")

KEY_TRANSFERS = "dc:transfers"
CHANNEL_TRANSFERS = "dc:events:transfers"
KEY_QUEUE = "dc:jobs:queue"
KEY_PROCESSING = "dc:jobs:processing"
KEY_JOB_STATE = "dc:jobs:state"

FINISHED_STATES = {
    "LOCAL_READY",
    "FAILED",
    "STOPPED",
    "CANCELLED",
    "COMPLETED",
    "completed",
    "failed",
    "cancelled",
}


def _dumps(value: Any) -> str:
    return json.dumps(value, default=str, separators=(",", ":"))


def _visible(
    entry: Dict[str, Any],
    username: Optional[str],
    is_admin: bool,
    include_hidden: bool = False,
) -> bool:
    if not include_hidden and bool(entry.get("is_hidden")):
        return False
    owner = entry.get("owner_username") or entry.get("username")
    if username is None or is_admin:
        return True
    return owner == username


class TransferJobBroker:
    """Transfer state store, durable job queue, and SSE fan-out."""

    def __init__(
        self,
        redis_url: str = "",
        transfers_mirror: Optional[Dict[str, Dict[str, Any]]] = None,
        local_concurrency: int = 4,
        redis_client: Any = None,
    ):
        self.redis_url = (redis_url or "").strip()
        self.transfers_mirror: Dict[str, Dict[str, Any]] = (
            transfers_mirror if transfers_mirror is not None else {}
        )
        self.local_concurrency = max(1, int(local_concurrency or 1))
        self.redis: Any = redis_client
        self.use_redis: bool = redis_client is not None
        self._subscribers: List["asyncio.Queue[None]"] = []
        self._listener_task: Optional["asyncio.Task[None]"] = None
        self._semaphore: Optional[asyncio.Semaphore] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._bg_tasks: set = set()

    # ------------------------------------------------------------------ lifecycle
    async def connect(self) -> None:
        self._loop = asyncio.get_running_loop()
        if self.redis is None and self.redis_url:
            try:
                import redis.asyncio as aioredis  # type: ignore

                client = aioredis.from_url(self.redis_url, decode_responses=True)
                await client.ping()
                self.redis = client
                self.use_redis = True
                logger.info("Redis queue connected")
            except Exception as exc:  # noqa: BLE001
                logger.info("Redis unavailable (%s); using in-process queue fallback", exc)
                self.redis = None
                self.use_redis = False
        if self.use_redis and self._listener_task is None:
            self._listener_task = asyncio.create_task(self._pubsub_listener())

    async def close(self) -> None:
        if self._listener_task is not None:
            self._listener_task.cancel()
            try:
                await self._listener_task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
            self._listener_task = None
        for task in list(self._bg_tasks):
            task.cancel()
        if self.redis is not None:
            try:
                closer = getattr(self.redis, "aclose", None) or getattr(self.redis, "close", None)
                if closer is not None:
                    res = closer()
                    if asyncio.iscoroutine(res):
                        await res
            except Exception:  # noqa: BLE001
                pass

    async def _pubsub_listener(self) -> None:
        backoff = 1.0
        while True:
            pubsub = None
            try:
                if self.redis is None:
                    await asyncio.sleep(2.0)
                    continue
                pubsub = self.redis.pubsub()
                await pubsub.subscribe(CHANNEL_TRANSFERS)
                backoff = 1.0
                async for message in pubsub.listen():
                    if message and message.get("type") == "message":
                        self._wake_subscribers()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.warning("Redis pub/sub listener interrupted (%s); reconnecting in %.1fs", exc, backoff)
                await asyncio.sleep(backoff)
                backoff = min(15.0, backoff * 2.0)
            finally:
                if pubsub is not None:
                    try:
                        await pubsub.close()
                    except Exception:
                        pass

    def _wake_subscribers(self) -> None:
        for q in list(self._subscribers):
            try:
                q.put_nowait(None)
            except asyncio.QueueFull:
                pass

    # ------------------------------------------------------------------ transfer state
    async def _publish(self, transfer_id: str, owner: Optional[str]) -> None:
        self._wake_subscribers()
        if self.use_redis:
            try:
                await self.redis.publish(
                    CHANNEL_TRANSFERS, _dumps({"transfer_id": transfer_id, "owner_username": owner})
                )
            except Exception as exc:  # noqa: BLE001
                logger.debug("Redis publish failed: %s", exc)

    async def get_transfer(self, transfer_id: str) -> Optional[Dict[str, Any]]:
        if self.use_redis:
            try:
                raw = await self.redis.hget(KEY_TRANSFERS, transfer_id)
                if raw:
                    return json.loads(raw)
            except Exception:  # noqa: BLE001
                pass
        entry = self.transfers_mirror.get(transfer_id)
        return dict(entry) if entry else None

    async def set_transfer(self, transfer_id: str, entry: Dict[str, Any]) -> None:
        self.transfers_mirror[transfer_id] = entry
        if self.use_redis:
            try:
                await self.redis.hset(KEY_TRANSFERS, transfer_id, _dumps(entry))
            except Exception as exc:  # noqa: BLE001
                logger.debug("Redis hset failed: %s", exc)
        await self._publish(transfer_id, entry.get("owner_username"))

    async def patch_transfer(
        self, transfer_id: str, updates: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        current = await self.get_transfer(transfer_id)
        if current is None:
            return None
        current.update(updates)
        current.setdefault("updated_at", datetime.utcnow().isoformat())
        mirror_entry = self.transfers_mirror.get(transfer_id)
        if mirror_entry is not None:
            mirror_entry.update(current)
            await self.set_transfer(transfer_id, mirror_entry)
        else:
            await self.set_transfer(transfer_id, current)
        return current

    async def delete_transfer(self, transfer_id: str) -> None:
        entry = self.transfers_mirror.pop(transfer_id, None)
        owner = (entry or {}).get("owner_username")
        if self.use_redis:
            try:
                await self.redis.hdel(KEY_TRANSFERS, transfer_id)
            except Exception:  # noqa: BLE001
                pass
        await self._publish(transfer_id, owner)

    def schedule_publish(self, transfer_id: str, entry: Dict[str, Any]) -> None:
        """Thread/loop-safe fire-and-forget publish of a transfer snapshot."""
        snapshot = dict(entry)

        def _spawn() -> None:
            task = asyncio.ensure_future(self.set_transfer(transfer_id, snapshot))
            self._bg_tasks.add(task)
            task.add_done_callback(self._bg_tasks.discard)

        try:
            asyncio.get_running_loop()
            _spawn()
        except RuntimeError:
            if self._loop is not None and not self._loop.is_closed():
                self._loop.call_soon_threadsafe(_spawn)

    async def list_transfers(
        self,
        username: Optional[str] = None,
        is_admin: bool = False,
        include_hidden: bool = False,
    ) -> List[Dict[str, Any]]:
        merged: Dict[str, Dict[str, Any]] = {k: dict(v) for k, v in self.transfers_mirror.items()}
        if self.use_redis:
            try:
                raw_all = await self.redis.hgetall(KEY_TRANSFERS)
                for tid, raw in (raw_all or {}).items():
                    try:
                        merged[tid] = json.loads(raw)
                    except Exception:  # noqa: BLE001
                        continue
            except Exception:  # noqa: BLE001
                pass
        items = [t for t in merged.values() if _visible(t, username, is_admin, include_hidden=include_hidden)]
        items.sort(key=lambda t: str(t.get("updated_at") or ""), reverse=True)
        return items

    async def clear_finished(
        self,
        username: str,
        is_admin: bool = False,
        include_hidden: bool = False,
    ) -> Tuple[int, List[Dict[str, Any]]]:
        items = await self.list_transfers(username, is_admin, include_hidden=include_hidden)
        removable = [t for t in items if t.get("status") in FINISHED_STATES]
        for entry in removable:
            tid = entry.get("video_id") or entry.get("id")
            if tid:
                await self.delete_transfer(str(tid))
        remaining = await self.list_transfers(username, is_admin, include_hidden=include_hidden)
        return len(removable), remaining

    # ------------------------------------------------------------------ job queue
    def _get_semaphore(self) -> asyncio.Semaphore:
        if self._semaphore is None:
            self._semaphore = asyncio.Semaphore(self.local_concurrency)
        return self._semaphore

    async def enqueue_job(
        self,
        job_type: str,
        payload: Dict[str, Any],
        max_attempts: int = 3,
        local_runner: Optional[Callable[[], Awaitable[Any]]] = None,
        force_local: bool = False,
    ) -> Dict[str, Any]:
        job = {
            "job_id": uuid.uuid4().hex,
            "job_type": job_type,
            "payload": payload,
            "attempts": 0,
            "max_attempts": max(1, int(max_attempts)),
            "created_at": datetime.utcnow().isoformat(),
        }
        if self.use_redis and not force_local:
            try:
                await self.redis.lpush(KEY_QUEUE, _dumps(job))
                await self.redis.hset(
                    KEY_JOB_STATE, job["job_id"], _dumps({"status": "queued", "job_type": job_type})
                )
                return {"job_id": job["job_id"], "backend": "redis"}
            except Exception as exc:  # noqa: BLE001
                logger.warning("Redis enqueue_job failed (%s); falling back to local runner", exc)
                if local_runner is None:
                    raise
        if local_runner is None:
            raise RuntimeError("No Redis queue configured and no local runner supplied")

        async def _guarded() -> None:
            async with self._get_semaphore():
                try:
                    await local_runner()
                except Exception as exc:  # noqa: BLE001
                    logger.error("Local job %s failed: %s", job_type, exc)

        task = asyncio.ensure_future(_guarded())
        self._bg_tasks.add(task)
        task.add_done_callback(self._bg_tasks.discard)
        return {"job_id": job["job_id"], "backend": "memory"}

    async def claim_next_job(self, timeout: int = 2) -> Optional[Tuple[str, Dict[str, Any]]]:
        if not self.use_redis:
            return None
        raw = await self.redis.blmove(KEY_QUEUE, KEY_PROCESSING, timeout, "RIGHT", "LEFT")
        if not raw:
            return None
        try:
            job = json.loads(raw)
        except Exception:  # noqa: BLE001
            await self.redis.lrem(KEY_PROCESSING, 1, raw)
            return None
        await self.redis.hset(
            KEY_JOB_STATE, job.get("job_id", ""), _dumps({"status": "running", "job_type": job.get("job_type")})
        )
        return raw, job

    async def ack_job(
        self, raw_json: str, job_id: str, status_str: str = "completed", error: Optional[str] = None
    ) -> None:
        if not self.use_redis:
            return
        await self.redis.lrem(KEY_PROCESSING, 1, raw_json)
        await self.redis.hset(
            KEY_JOB_STATE,
            job_id,
            _dumps({"status": status_str, "error": error, "finished_at": time.time()}),
        )

    async def requeue_or_fail_job(self, raw_json: str, job: Dict[str, Any], error: str) -> bool:
        """Return True when the job was re-queued, False when attempts are exhausted."""
        if not self.use_redis:
            return False
        await self.redis.lrem(KEY_PROCESSING, 1, raw_json)
        job = dict(job)
        job["attempts"] = int(job.get("attempts") or 0) + 1
        if job["attempts"] < int(job.get("max_attempts") or 1):
            await self.redis.lpush(KEY_QUEUE, _dumps(job))
            await self.redis.hset(
                KEY_JOB_STATE,
                job["job_id"],
                _dumps({"status": "queued", "attempts": job["attempts"], "error": error}),
            )
            return True
        await self.redis.hset(
            KEY_JOB_STATE,
            job["job_id"],
            _dumps({"status": "failed", "attempts": job["attempts"], "error": error}),
        )
        return False

    async def recover_interrupted_processing_jobs(self) -> int:
        """Re-queue jobs left in the processing list by a crashed worker."""
        if not self.use_redis:
            return 0
        recovered = 0
        raws = await self.redis.lrange(KEY_PROCESSING, 0, -1)
        for raw in raws or []:
            try:
                job = json.loads(raw)
            except Exception:  # noqa: BLE001
                await self.redis.lrem(KEY_PROCESSING, 1, raw)
                continue
            if await self.requeue_or_fail_job(raw, job, "Worker restarted before completion"):
                recovered += 1
        return recovered

    async def get_active_processing_video_ids(self) -> set[str]:
        """Return video_ids currently queued or running in Redis so startup recovery won't clobber them."""
        ids: set[str] = set()
        if not self.use_redis or self.redis is None:
            return ids
        try:
            for key in (KEY_PROCESSING, KEY_QUEUE):
                raws = await self.redis.lrange(key, 0, -1)
                for raw in raws or []:
                    try:
                        j = json.loads(raw)
                        vid = str((j.get("payload") or {}).get("video_id") or "").strip()
                        if vid:
                            ids.add(vid)
                    except Exception:
                        continue
            all_t = await self.redis.hgetall(KEY_TRANSFERS)
            for tid, raw in (all_t or {}).items():
                try:
                    item = json.loads(raw)
                    st = str(item.get("status") or "").upper()
                    if st in ("DOWNLOADING", "UPLOADING", "PROCESSING", "PAUSED"):
                        vid = str(item.get("video_id") or tid or "").strip()
                        if vid:
                            ids.add(vid)
                except Exception:
                    continue
        except Exception as exc:  # noqa: BLE001
            logger.debug("Could not read active Redis transfer IDs: %s", exc)
        return ids

    # ------------------------------------------------------------------ SSE
    async def iter_sse_events(
        self,
        username: Optional[str],
        is_admin: bool,
        extra_refresh_fn: Optional[Callable[[], Awaitable[Any]]] = None,
        once: bool = False,
        heartbeat_seconds: float = 15.0,
        tick_seconds: float = 2.0,
        include_hidden: bool = False,
    ) -> AsyncIterator[str]:
        queue: "asyncio.Queue[None]" = asyncio.Queue(maxsize=32)
        self._subscribers.append(queue)
        try:
            transfers = await self.list_transfers(username, is_admin, include_hidden=include_hidden)
            last_payload = _dumps({"transfers": transfers})
            yield f"event: snapshot\ndata: {last_payload}\n\n"
            if once:
                return
            last_beat = time.monotonic()
            last_refresh = 0.0
            while True:
                woke_by_event = False
                try:
                    await asyncio.wait_for(queue.get(), timeout=tick_seconds)
                    woke_by_event = True
                    await asyncio.sleep(0.15)  # coalesce bursts
                    while not queue.empty():
                        queue.get_nowait()
                except asyncio.TimeoutError:
                    pass
                now = time.monotonic()
                did_refresh = False
                if extra_refresh_fn is not None and (now - last_refresh) >= 3.0:
                    last_refresh = now
                    did_refresh = True
                    try:
                        await extra_refresh_fn()
                    except Exception:  # noqa: BLE001
                        pass
                if woke_by_event or did_refresh or (now - last_beat) >= heartbeat_seconds:
                    transfers = await self.list_transfers(username, is_admin, include_hidden=include_hidden)
                    payload = _dumps({"transfers": transfers})
                    if payload != last_payload:
                        last_payload = payload
                        last_beat = now
                        yield f"event: transfers\ndata: {payload}\n\n"
                    elif (now - last_beat) >= heartbeat_seconds:
                        last_beat = now
                        yield ": heartbeat\n\n"
        finally:
            try:
                self._subscribers.remove(queue)
            except ValueError:
                pass
