"""Standalone Redis job worker: ``python -m backend.redis_worker``.

Claims transfer jobs atomically (BLMOVE), publishes live progress for SSE, and
re-queues jobs left in-flight by a crash or restart.
"""

import asyncio
import logging
import signal
from typing import Optional

from backend.config import settings
from backend.database import close_db, get_repository, init_db
from backend.redis_queue import TransferJobBroker
from backend.transfer_jobs import JOB_RUNNERS

logger = logging.getLogger("driveconnector.worker")


async def _worker_loop(name: str, broker: TransferJobBroker, stop: asyncio.Event) -> None:
    repo = get_repository()
    while not stop.is_set():
        try:
            claimed = await broker.claim_next_job(timeout=2)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            logger.warning("%s: queue claim failed: %s", name, exc)
            await asyncio.sleep(2)
            continue
        if not claimed:
            continue
        raw, job = claimed
        runner = JOB_RUNNERS.get(job.get("job_type", ""))
        if runner is None:
            await broker.ack_job(raw, job.get("job_id", ""), "failed", "Unknown job type")
            continue
        try:
            await runner(repo, settings, broker, job.get("payload") or {})
            await broker.ack_job(raw, job["job_id"], "completed")
        except asyncio.CancelledError:
            # Leave the job in the processing list: it is recovered on next start.
            raise
        except Exception as exc:  # noqa: BLE001
            attempts = int(job.get("attempts") or 0) + 1
            delay = min(15.0, 2.0 ** min(attempts, 4))
            logger.warning("%s: job %s failed (%s); backing off %.1fs before requeue", name, job.get("job_id"), exc, delay)
            try:
                await asyncio.wait_for(stop.wait(), timeout=delay)
            except asyncio.TimeoutError:
                pass
            requeued = await broker.requeue_or_fail_job(raw, job, str(exc))
            logger.warning("%s: job %s requeued=%s", name, job.get("job_id"), requeued)


async def run_worker(stop: Optional[asyncio.Event] = None) -> None:
    stop = stop or asyncio.Event()
    await init_db()
    broker = TransferJobBroker(redis_url=settings.REDIS_URL)
    await broker.connect()
    if not broker.use_redis:
        raise SystemExit("REDIS_URL is not configured or Redis is unreachable; worker cannot start.")
    recovered = await broker.recover_interrupted_processing_jobs()
    if recovered:
        logger.info("Recovered %d interrupted jobs", recovered)

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop.set)
        except (NotImplementedError, RuntimeError):
            pass

    workers = [
        asyncio.create_task(_worker_loop(f"worker-{i + 1}", broker, stop))
        for i in range(max(1, settings.REDIS_WORKER_CONCURRENCY))
    ]
    logger.info("Redis worker started with %d concurrent slots", len(workers))
    await stop.wait()
    for task in workers:
        task.cancel()
    await asyncio.gather(*workers, return_exceptions=True)
    await broker.close()
    await close_db()


def main() -> None:
    logging.basicConfig(level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO))
    asyncio.run(run_worker())


if __name__ == "__main__":
    main()
