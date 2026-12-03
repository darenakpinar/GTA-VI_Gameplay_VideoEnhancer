"""Background upkeep run by every worker: recovery, re-sending, retention.

All of it is safe to run from several workers at once, because each step is a
conditional update or an idempotent delete.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import timedelta

from redis.exceptions import RedisError
from sqlalchemy import select

from app.core.access_log import prune_access_logs
from app.db.models import EnhancementJob, JobStatus, MediaAsset
from app.db.session import session_scope
from app.processing.conform import source_profile
from app.services import jobs
from app.services.queue import QueueUnavailable, enqueue_job, message_is_pending
from app.services.retention import run_cleanup
from app.services.workers import WorkerRecord, publish

from .runtime import Runtime

logger = logging.getLogger("forge.maintenance")

RECOVERY_INTERVAL_SECONDS = 15
CLEANUP_INTERVAL_SECONDS = 600
#: A QUEUED job younger than this is assumed to have a message on its way.
RESEND_GRACE = timedelta(seconds=20)


def recover_and_resend(runtime: Runtime) -> dict[str, int]:
    """Resolve jobs whose worker died, and re-send QUEUED jobs with no queue message."""
    settings = runtime.settings
    with session_scope(runtime.sessions) as session:
        recovered = jobs.recover_stale_jobs(session, timedelta(seconds=settings.stale_job_seconds))
        waiting = jobs.waiting_jobs(session, RESEND_GRACE)
        requeued = {item.job_id: item.attempt_count for item in recovered if item.outcome is JobStatus.QUEUED}
        attempts = {**dict(waiting), **requeued}
        routing = session.execute(
            select(EnhancementJob.id, EnhancementJob.engine, EnhancementJob.upscale_factor, EnhancementJob.target_height, MediaAsset.width, MediaAsset.height)
            .join(MediaAsset, EnhancementJob.input_asset_id == MediaAsset.id)
            .where(EnhancementJob.id.in_(attempts), EnhancementJob.status == JobStatus.QUEUED.value)
        ).all()

    resent = 0
    for job_id, engine_id, scale, target_height, width, height in routing:
        attempt_count = attempts[job_id]
        try:
            if message_is_pending(runtime.redis, job_id, attempt_count):
                continue
            if enqueue_job(
                runtime.redis, settings, job_id, engine_id=engine_id, attempt_count=attempt_count,
                source=source_profile(width, height, engine=engine_id, factor=scale, target=target_height),
            ):
                resent += 1
        except (QueueUnavailable, RedisError):
            break  # Redis is down; try again on the next pass.
    if recovered or resent:
        logger.info("recovery pass", extra={"recovered": len(recovered), "resent": resent})
    return {"recovered": len(recovered), "resent": resent}


def cleanup(runtime: Runtime) -> None:
    run_cleanup(
        runtime.sessions,
        runtime.storage,
        work_dir=runtime.settings.work_dir,
        metadata_retention=timedelta(days=runtime.settings.metadata_retention_days),
        wallet_retention=timedelta(days=runtime.settings.wallet_event_retention_days),
    )
    deleted = prune_access_logs(runtime.settings.access_log_dir, runtime.settings.access_log_retention_days)
    if deleted:
        logger.info("access logs pruned", extra={"files_deleted": deleted})


class MaintenanceThread(threading.Thread):
    """Keeps the worker's registry record fresh and runs the periodic upkeep."""

    def __init__(self, runtime: Runtime, record: WorkerRecord) -> None:
        super().__init__(name="forge-maintenance", daemon=True)
        self.runtime = runtime
        self.record = record
        self._halt = threading.Event()

    def stop(self) -> None:
        self._halt.set()

    def run(self) -> None:
        last_recovery = last_cleanup = 0.0
        while not self._halt.is_set():
            now = time.monotonic()
            try:
                publish(self.runtime.redis, self.record)
            except RedisError:
                logger.warning("could not publish worker heartbeat")
            if now - last_recovery >= RECOVERY_INTERVAL_SECONDS:
                last_recovery = now
                self._guarded(recover_and_resend)
            if now - last_cleanup >= CLEANUP_INTERVAL_SECONDS:
                last_cleanup = now
                self._guarded(cleanup)
            self._halt.wait(10)

    def _guarded(self, step) -> None:
        try:
            step(self.runtime)
        except Exception:  # noqa: BLE001 - upkeep must never take the worker down
            logger.exception("maintenance step failed", extra={"step": step.__name__})
