"""The Redis/RQ queue, kept behind three functions.

The queue carries a job id and nothing else. All job state lives in the
database, so losing Redis loses no data: ``resend_waiting_jobs`` rebuilds the
queue from the QUEUED rows.

Standard and AI restoration use distinct queues. Gameplay queues are keyed by source
size and scale so workers only receive profiles they have qualified.
"""

from __future__ import annotations

import logging
import uuid
from datetime import timedelta

from redis import Redis
from redis.exceptions import RedisError
from rq import Queue
from rq.exceptions import DuplicateJobError, NoSuchJobError
from rq.job import Job
from rq.job import JobStatus as RQStatus

from app.core.config import Settings
from app.processing.base import QualifiedInput
from app.processing.gameplay_engine import GAMEPLAY_ID, GAMEPLAY_INPUTS

logger = logging.getLogger("forge.queue")

TASK = "app.workers.tasks.run_enhancement_job"
_PENDING = {RQStatus.QUEUED, RQStatus.STARTED, RQStatus.SCHEDULED, RQStatus.DEFERRED}


class QueueUnavailable(Exception):
    pass


def queue_name_for(settings: Settings, engine_id: str, source: QualifiedInput | None = None) -> str:
    if engine_id == GAMEPLAY_ID:
        if source not in GAMEPLAY_INPUTS:
            raise ValueError("A gameplay queue requires a supported input profile")
        target = f"{source.target_height}p" if source.target_height else f"{source.upscale_factor}x"
        return f"{settings.queue_name}-gameplay-{source.width}x{source.height}-{target}"
    return settings.queue_name if engine_id == "standard" else f"{settings.queue_name}-{engine_id}"


def message_id(job_id: uuid.UUID, attempt_count: int) -> str:
    """One queue message per attempt, so a retry is never confused with a duplicate delivery."""
    return f"{job_id.hex}-{attempt_count}"


def enqueue_job(
    redis: Redis,
    settings: Settings,
    job_id: uuid.UUID,
    *,
    engine_id: str,
    attempt_count: int,
    delay_seconds: int = 0,
    source: QualifiedInput | None = None,
) -> bool:
    """Send a job to the workers. Returns False if this attempt was already queued."""
    queue = Queue(queue_name_for(settings, engine_id, source), connection=redis)
    options = {
        "job_id": message_id(job_id, attempt_count),
        "unique": True,
        # RQ's own timeout is a backstop; the worker enforces job_timeout_seconds itself.
        "job_timeout": settings.job_timeout_seconds + 120,
        "result_ttl": 0,
        "failure_ttl": 3600,
    }
    try:
        if delay_seconds > 0:
            queue.enqueue_in(timedelta(seconds=delay_seconds), TASK, str(job_id), **options)
        else:
            queue.enqueue(TASK, str(job_id), **options)
    except DuplicateJobError:
        return False
    except RedisError as exc:
        raise QueueUnavailable("queue is unreachable") from exc
    logger.info("job dispatched", extra={"job_id": str(job_id), "generation": attempt_count, "queue": queue.name})
    return True


def discard_message(redis: Redis, job_id: uuid.UUID, attempt_count: int) -> None:
    """Best-effort removal of a queued message (used when a queued job is cancelled)."""
    try:
        Job.fetch(message_id(job_id, attempt_count), connection=redis).delete()
    except (NoSuchJobError, RedisError):
        pass


def message_is_pending(redis: Redis, job_id: uuid.UUID, attempt_count: int) -> bool:
    try:
        message = Job.fetch(message_id(job_id, attempt_count), connection=redis)
    except NoSuchJobError:
        return False
    if message.get_status(refresh=False) in _PENDING:
        return True
    # A failed or stopped message would block ``unique`` re-enqueueing; clear it.
    message.delete()
    return False


def queue_depth(redis: Redis, settings: Settings) -> int:
    names = [settings.queue_name, queue_name_for(settings, "ai"), *(queue_name_for(settings, GAMEPLAY_ID, source) for source in GAMEPLAY_INPUTS)]
    return sum(Queue(name, connection=redis).count for name in names)
