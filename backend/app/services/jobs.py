"""Job lifecycle: creation, the state machine, worker claims and recovery.

Every state change goes through :func:`transition`, which

1. checks the move against :data:`TRANSITIONS`, and
2. applies it with a *conditional* ``UPDATE ... WHERE status = <seen> [AND
   claim_token = <mine>]``.

If the row changed underneath us the update matches nothing and the caller
gets :class:`ClaimLost` or :class:`ConcurrentUpdate` instead of silently
overwriting someone else's work. That is what stops two workers from claiming
or finalising the same job, on PostgreSQL and SQLite alike, without holding
row locks across a long-running FFmpeg process.

Functions here take a session and never commit. The caller owns the
transaction (see ``session_scope``), so a state change and its history event
are always written together or not at all.
"""

from __future__ import annotations

import hashlib
import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.db.base import utcnow
from app.db.models import (
    ACTIVE_STATUSES,
    RUNNING_STATUSES,
    TERMINAL_STATUSES,
    AssetKind,
    EnhancementJob,
    JobEvent,
    JobEventType,
    JobRequestAlias,
    JobStatus,
    MediaAsset,
)
from app.db.session import session_scope
from app.services.sessions import lock_owner

logger = logging.getLogger("forge.jobs")

S = JobStatus

#: Every legal move. Anything not listed is rejected.
TRANSITIONS: dict[JobStatus, frozenset[JobStatus]] = {
    S.QUEUED: frozenset({S.VALIDATING, S.CANCELLED, S.FAILED}),
    # A running job may go back to QUEUED when a transient failure is retried.
    S.VALIDATING: frozenset({S.PROCESSING, S.QUEUED, S.FAILED, S.CANCELLED}),
    # Engines that filter and encode in one pass skip ENCODING.
    S.PROCESSING: frozenset({S.ENCODING, S.FINALIZING, S.QUEUED, S.FAILED, S.CANCELLED}),
    S.ENCODING: frozenset({S.FINALIZING, S.QUEUED, S.FAILED, S.CANCELLED}),
    S.FINALIZING: frozenset({S.COMPLETED, S.QUEUED, S.FAILED, S.CANCELLED}),
    S.COMPLETED: frozenset(),
    S.FAILED: frozenset(),
    S.CANCELLED: frozenset(),
}


class JobError(Exception):
    """Base class for lifecycle errors."""


class JobNotFound(JobError):
    pass


class IllegalTransition(JobError):
    def __init__(self, current: JobStatus, target: JobStatus) -> None:
        super().__init__(f"illegal job transition {current} -> {target}")
        self.current = current
        self.target = target


class ConcurrentUpdate(JobError):
    """The job changed between reading it and updating it."""


class ClaimLost(JobError):
    """This worker no longer holds the job (reclaimed, cancelled or finished elsewhere)."""


class CancelPending(JobError):
    """Cancellation committed before the worker could publish or retry."""


class AssetUnavailable(JobError):
    """The upload does not exist for this owner, or its file has expired."""


class IdempotencyConflict(JobError):
    """The idempotency key was already used for a different request."""


class TooManyActiveJobs(JobError):
    def __init__(self, limit: int) -> None:
        super().__init__(f"owner already has {limit} unfinished jobs")
        self.limit = limit


class JobStillActive(JobError):
    pass


def add_event(
    session: Session,
    job_id: uuid.UUID,
    event_type: JobEventType,
    *,
    from_status: JobStatus | None = None,
    to_status: JobStatus | None = None,
    attempt: int | None = None,
    worker_id: str | None = None,
    data: dict[str, Any] | None = None,
    now: datetime | None = None,
) -> None:
    session.add(
        JobEvent(
            job_id=job_id,
            event_type=event_type.value,
            from_status=from_status.value if from_status else None,
            to_status=to_status.value if to_status else None,
            attempt=attempt,
            worker_id=worker_id,
            data=data,
            created_at=now or utcnow(),
        )
    )
    logger.info(
        "job %s",
        event_type.value,
        extra={
            "job_id": str(job_id),
            "from_status": from_status.value if from_status else None,
            "to_status": to_status.value if to_status else None,
            "attempt": attempt,
            "worker_id": worker_id,
            **({"data": data} if data else {}),
        },
    )


def transition(
    session: Session,
    job_id: uuid.UUID,
    target: JobStatus,
    *,
    claim_token: uuid.UUID | None = None,
    values: dict[str, Any] | None = None,
    extra_where: tuple[Any, ...] = (),
    event_type: JobEventType = JobEventType.STATUS_CHANGED,
    event_data: dict[str, Any] | None = None,
    now: datetime | None = None,
    lease_seconds: int | None = None,
) -> JobStatus:
    """Move a job to ``target`` and record it. Returns the previous status.

    Pass ``claim_token`` for every change made by a worker: the update then
    only applies while that worker still holds the job.
    """
    now = now or utcnow()
    row = session.execute(
        select(
            EnhancementJob.status,
            EnhancementJob.claim_token,
            EnhancementJob.attempt_count,
            EnhancementJob.worker_id,
        ).where(EnhancementJob.id == job_id)
    ).one_or_none()
    if row is None:
        raise JobNotFound(str(job_id))
    current = JobStatus(row.status)

    if claim_token is not None and row.claim_token != claim_token:
        raise ClaimLost(f"job {job_id} is no longer claimed by this worker")
    if target not in TRANSITIONS[current]:
        raise IllegalTransition(current, target)

    new_values: dict[str, Any] = {"status": target.value, "progress": None, "updated_at": now}
    if target in TERMINAL_STATUSES:
        new_values.update(finished_at=now, claim_token=None, heartbeat_at=None)
    elif target is S.QUEUED:
        new_values.update(claim_token=None, worker_id=None, heartbeat_at=None, queued_at=now)
    else:
        new_values["heartbeat_at"] = now
    new_values.update(values or {})

    conditions = [EnhancementJob.id == job_id, EnhancementJob.status == current.value, *extra_where]
    if claim_token is not None:
        conditions.append(EnhancementJob.claim_token == claim_token)

    if lease_seconds is not None:
        conditions.append(EnhancementJob.heartbeat_at >= now - timedelta(seconds=lease_seconds))
    check_cancel = claim_token is not None and target in (S.COMPLETED, S.QUEUED, S.FAILED)
    if check_cancel:
        conditions.append(EnhancementJob.cancel_requested_at.is_(None))

    result = session.execute(
        update(EnhancementJob).where(*conditions).values(**new_values).execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        if check_cancel and session.scalar(select(EnhancementJob.cancel_requested_at).where(
            EnhancementJob.id == job_id, EnhancementJob.claim_token == claim_token
        )) is not None:
            raise CancelPending(str(job_id))
        if claim_token is not None:
            raise ClaimLost(f"job {job_id} changed while this worker held it")
        raise ConcurrentUpdate(f"job {job_id} changed concurrently")

    add_event(
        session,
        job_id,
        event_type,
        from_status=current,
        to_status=target,
        attempt=row.attempt_count,
        worker_id=row.worker_id,
        data=event_data,
        now=now,
    )
    return current


# --- Creation ---------------------------------------------------------------


@dataclass(frozen=True)
class JobRequest:
    owner_id: uuid.UUID
    input_asset_id: uuid.UUID
    engine: str
    preset: str
    upscale_factor: int
    idempotency_key: str | None = None
    max_attempts: int = 3
    request_id: str | None = None
    target_height: int = 0


def _same_request(job: EnhancementJob, request: JobRequest) -> bool:
    return (
        job.input_asset_id == request.input_asset_id
        and job.engine == request.engine
        and job.preset == request.preset
        and job.upscale_factor == request.upscale_factor
        and job.target_height == request.target_height
    )


def _find_existing(session: Session, request: JobRequest) -> EnhancementJob | None:
    """A job this request should resolve to instead of creating a new one."""
    if request.idempotency_key:
        replay = session.scalars(
            select(EnhancementJob).where(
                EnhancementJob.owner_id == request.owner_id,
                EnhancementJob.idempotency_key == request.idempotency_key,
            )
        ).first()
        digest = hashlib.sha256(request.owner_id.bytes + request.idempotency_key.encode()).hexdigest()
        if replay is None:
            replay = session.scalar(select(EnhancementJob).join(
                JobRequestAlias, JobRequestAlias.job_id == EnhancementJob.id
            ).where(JobRequestAlias.key_digest == digest, EnhancementJob.owner_id == request.owner_id))
        if replay is not None:
            if replay.deleted_at is not None:
                raise JobNotFound(str(replay.id))
            if not _same_request(replay, request):
                raise IdempotencyConflict(request.idempotency_key)
            return replay
    # Same input and settings, still unfinished: hand back the job in flight.
    active = session.scalars(
        select(EnhancementJob).where(
            EnhancementJob.owner_id == request.owner_id,
            EnhancementJob.input_asset_id == request.input_asset_id,
            EnhancementJob.engine == request.engine,
            EnhancementJob.preset == request.preset,
            EnhancementJob.upscale_factor == request.upscale_factor,
            EnhancementJob.target_height == request.target_height,
            EnhancementJob.status.in_([status.value for status in ACTIVE_STATUSES]),
        )
    ).first()
    if active is not None and request.idempotency_key:
        session.add(JobRequestAlias(key_digest=digest, job_id=active.id))
    return active


def create_job(
    factory: sessionmaker[Session],
    request: JobRequest,
    *,
    max_active_jobs: int,
    now: datetime | None = None,
    validate_asset: Callable[[MediaAsset], None] | None = None,
) -> tuple[EnhancementJob, bool]:
    """Create a QUEUED job, or return the existing one this request maps to.

    Returns ``(job, created)``. Safe under concurrent identical requests: the
    unique indexes reject the loser's insert, and the loser then returns the
    winner's row.
    """
    try:
        with session_scope(factory) as session:
            lock_owner(session, request.owner_id)
            now = now or utcnow()
            if request.engine == "gameplay" and request.target_height == 1440:
                # Keep 720p → 1440p identical to the existing multiplier path for retries and deduplication.
                dimensions = session.execute(select(MediaAsset.width, MediaAsset.height).where(
                    MediaAsset.id == request.input_asset_id, MediaAsset.owner_id == request.owner_id
                )).one_or_none()
                if dimensions == (1280, 720):
                    request = replace(request, upscale_factor=2, target_height=0)
            existing = _find_existing(session, request)
            if existing is not None:
                return existing, False

            asset = session.scalars(
                select(MediaAsset).where(
                    MediaAsset.id == request.input_asset_id,
                    MediaAsset.owner_id == request.owner_id,
                    MediaAsset.kind == AssetKind.ORIGINAL.value,
                )
            ).first()
            if asset is None or asset.purged_at is not None or asset.expires_at <= now:
                raise AssetUnavailable(str(request.input_asset_id))
            if validate_asset is not None:
                validate_asset(asset)

            active = session.scalar(
                select(func.count())
                .select_from(EnhancementJob)
                .where(
                    EnhancementJob.owner_id == request.owner_id,
                    EnhancementJob.status.in_([status.value for status in ACTIVE_STATUSES]),
                )
            )
            if active is not None and active >= max_active_jobs:
                raise TooManyActiveJobs(max_active_jobs)

            job = EnhancementJob(
                id=uuid.uuid4(),
                owner_id=request.owner_id,
                input_asset_id=request.input_asset_id,
                status=S.QUEUED.value,
                engine=request.engine,
                preset=request.preset,
                upscale_factor=request.upscale_factor,
                target_height=request.target_height,
                idempotency_key=request.idempotency_key,
                max_attempts=request.max_attempts,
                created_at=now,
                queued_at=now,
                updated_at=now,
            )
            session.add(job)
            session.flush()
            add_event(session, job.id, JobEventType.CREATED, to_status=S.QUEUED, attempt=0, now=now,
                      data={"request_id": request.request_id} if request.request_id else None)
            session.refresh(job)
            return job, True
    except IntegrityError:
        # Lost a race with an identical request. Resolve to the row that won.
        with session_scope(factory) as session:
            existing = _find_existing(session, request)
            if existing is None:
                raise
            return existing, False


# --- Reads ------------------------------------------------------------------


def get_owned_job(session: Session, owner_id: uuid.UUID, job_id: uuid.UUID) -> EnhancementJob:
    """Fetch a job only if it belongs to ``owner_id``."""
    job = session.scalars(
        select(EnhancementJob)
        .where(
            EnhancementJob.id == job_id,
            EnhancementJob.owner_id == owner_id,
            EnhancementJob.deleted_at.is_(None),
        )
        .execution_options(populate_existing=True)
    ).first()
    if job is None:
        raise JobNotFound(str(job_id))
    return job


def list_owned_jobs(
    session: Session, owner_id: uuid.UUID, limit: int = 100, *, after: uuid.UUID | None = None
) -> list[EnhancementJob]:
    query = select(EnhancementJob).where(EnhancementJob.owner_id == owner_id, EnhancementJob.deleted_at.is_(None))
    if after is not None:
        timestamp = session.scalar(select(EnhancementJob.created_at).where(
            EnhancementJob.id == after, EnhancementJob.owner_id == owner_id
        ))
        if timestamp is None:
            raise JobNotFound(str(after))
        query = query.where(
            (EnhancementJob.created_at < timestamp)
            | ((EnhancementJob.created_at == timestamp) & (EnhancementJob.id > after))
        )
    return list(session.scalars(query.order_by(EnhancementJob.created_at.desc(), EnhancementJob.id).limit(limit)))


def stopped_stages(session: Session, job_ids: list[uuid.UUID]) -> dict[uuid.UUID, JobStatus]:
    """For failed or cancelled jobs: the status they were in when they stopped."""
    if not job_ids:
        return {}
    rows = session.execute(
        select(JobEvent.job_id, JobEvent.from_status)
        .where(
            JobEvent.job_id.in_(job_ids),
            JobEvent.to_status.in_([S.FAILED.value, S.CANCELLED.value]),
            JobEvent.from_status.is_not(None),
        )
        .order_by(JobEvent.id)
    )
    return {row.job_id: JobStatus(row.from_status) for row in rows}


# --- Worker operations ------------------------------------------------------


def claim_job(
    session: Session, job_id: uuid.UUID, worker_id: str, now: datetime | None = None, *, expected_attempt: int | None = None
) -> uuid.UUID | None:
    """Atomically take a QUEUED job. Returns the claim token, or None if it was not available.

    Exactly one of any number of concurrent callers gets a token: the
    ``WHERE status = 'QUEUED'`` predicate is evaluated by the database under
    the row's write lock.
    """
    now = now or utcnow()
    token = uuid.uuid4()
    conditions = [
        EnhancementJob.id == job_id,
        EnhancementJob.status == S.QUEUED.value,
        EnhancementJob.cancel_requested_at.is_(None),
        EnhancementJob.queued_at <= now,
        EnhancementJob.attempt_count < EnhancementJob.max_attempts,
    ]
    if expected_attempt is not None:
        conditions.append(EnhancementJob.attempt_count == expected_attempt)
    result = session.execute(
        update(EnhancementJob)
        .where(*conditions)
        .values(
            status=S.VALIDATING.value,
            claim_token=token,
            worker_id=worker_id,
            heartbeat_at=now,
            started_at=func.coalesce(EnhancementJob.started_at, now),
            attempt_count=EnhancementJob.attempt_count + 1,
            progress=None,
            updated_at=now,
        )
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        return None
    attempt = session.scalar(select(EnhancementJob.attempt_count).where(EnhancementJob.id == job_id))
    add_event(
        session,
        job_id,
        JobEventType.STATUS_CHANGED,
        from_status=S.QUEUED,
        to_status=S.VALIDATING,
        attempt=attempt,
        worker_id=worker_id,
        now=now,
    )
    return token


def heartbeat(
    session: Session,
    job_id: uuid.UUID,
    claim_token: uuid.UUID,
    progress: float | None,
    now: datetime | None = None,
    lease_seconds: int | None = None,
) -> bool:
    """Record liveness and measured progress. Returns True if cancellation was requested."""
    now = now or utcnow()
    conditions = [
        EnhancementJob.id == job_id,
        EnhancementJob.claim_token == claim_token,
        EnhancementJob.status.in_([status.value for status in RUNNING_STATUSES]),
    ]
    if lease_seconds is not None:
        conditions.append(EnhancementJob.heartbeat_at >= now - timedelta(seconds=lease_seconds))
    result = session.execute(
        update(EnhancementJob)
        .where(*conditions)
        .values(progress=progress, heartbeat_at=now, updated_at=now)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        raise ClaimLost(f"job {job_id} is no longer claimed by this worker")
    requested = session.scalar(select(EnhancementJob.cancel_requested_at).where(EnhancementJob.id == job_id))
    return requested is not None


def complete_job(
    session: Session,
    job_id: uuid.UUID,
    claim_token: uuid.UUID,
    output_asset: MediaAsset,
    event_data: dict[str, Any] | None = None,
    now: datetime | None = None,
    lease_seconds: int | None = None,
) -> None:
    """Attach the verified output and mark the job COMPLETED, in one transaction.

    If the claim was lost the whole transaction, including the asset row, is
    rolled back by the caller's ``session_scope``.
    """
    session.add(output_asset)
    session.flush()
    transition(
        session,
        job_id,
        S.COMPLETED,
        claim_token=claim_token,
        lease_seconds=lease_seconds,
        values={"output_asset_id": output_asset.id, "progress": 1.0},
        event_data=event_data,
        now=now,
    )


def fail_job(
    session: Session,
    job_id: uuid.UUID,
    *,
    code: str,
    message: str,
    retryable: bool = False,
    claim_token: uuid.UUID | None = None,
    event_data: dict[str, Any] | None = None,
    now: datetime | None = None,
    lease_seconds: int | None = None,
) -> None:
    transition(
        session,
        job_id,
        S.FAILED,
        claim_token=claim_token,
        lease_seconds=lease_seconds,
        values={"error_code": code, "error_message": message, "error_retryable": retryable},
        event_data={"error_code": code, **(event_data or {})},
        now=now,
    )


def release_for_retry(
    session: Session,
    job_id: uuid.UUID,
    claim_token: uuid.UUID,
    event_data: dict[str, Any] | None = None,
    now: datetime | None = None,
    *, delay_seconds: int = 0,
    lease_seconds: int | None = None,
) -> int:
    """Put a running job back in the queue after a transient failure. Returns attempts used."""
    now = now or utcnow()
    transition(
        session,
        job_id,
        S.QUEUED,
        claim_token=claim_token,
        lease_seconds=lease_seconds,
        event_type=JobEventType.RETRY_SCHEDULED,
        event_data=event_data,
        values={"queued_at": now + timedelta(seconds=delay_seconds)},
        now=now,
    )
    return session.scalar(select(EnhancementJob.attempt_count).where(EnhancementJob.id == job_id)) or 0


# --- Owner operations -------------------------------------------------------


def request_cancel(
    session: Session, owner_id: uuid.UUID, job_id: uuid.UUID, now: datetime | None = None
) -> EnhancementJob:
    """Cancel a queued job immediately; ask a running job's worker to stop.

    Idempotent: cancelling a finished or already-cancelling job changes nothing.
    """
    now = now or utcnow()
    result = session.execute(
        update(EnhancementJob)
        .where(
            EnhancementJob.id == job_id,
            EnhancementJob.owner_id == owner_id,
            EnhancementJob.deleted_at.is_(None),
            EnhancementJob.status.in_([s.value for s in ACTIVE_STATUSES]),
            EnhancementJob.cancel_requested_at.is_(None),
        )
        .values(cancel_requested_at=now, updated_at=now)
        .execution_options(synchronize_session=False)
    )
    job = get_owned_job(session, owner_id, job_id)
    if job.job_status is S.QUEUED:
        transition(session, job_id, S.CANCELLED, now=now, event_data={"by": "owner"})
        return get_owned_job(session, owner_id, job_id)
    if result.rowcount == 1:
        add_event(session, job_id, JobEventType.CANCEL_REQUESTED, from_status=job.job_status, attempt=job.attempt_count, now=now)
    return job


def delete_job(session: Session, owner_id: uuid.UUID, job_id: uuid.UUID, now: datetime | None = None) -> list[uuid.UUID]:
    """Remove a finished job from the owner's history.

    The job is hidden at once and its files are scheduled for immediate
    removal: the output always, the original only if no other visible job
    still uses it. Returns the ids of the assets to purge.
    """
    now = now or utcnow()
    lock_owner(session, owner_id)
    job = get_owned_job(session, owner_id, job_id)
    if job.job_status not in TERMINAL_STATUSES:
        raise JobStillActive(str(job_id))

    session.execute(
        update(EnhancementJob)
        .where(EnhancementJob.id == job_id)
        .values(deleted_at=now, updated_at=now)
        .execution_options(synchronize_session=False)
    )
    add_event(session, job_id, JobEventType.DELETED, from_status=job.job_status, now=now)

    to_expire: list[uuid.UUID] = []
    if job.output_asset_id is not None:
        to_expire.append(job.output_asset_id)
    still_used = session.scalar(
        select(func.count())
        .select_from(EnhancementJob)
        .where(
            EnhancementJob.input_asset_id == job.input_asset_id,
            EnhancementJob.id != job_id,
            EnhancementJob.deleted_at.is_(None),
        )
    )
    if not still_used:
        to_expire.append(job.input_asset_id)

    if to_expire:
        session.execute(
            update(MediaAsset)
            .where(MediaAsset.id.in_(to_expire), MediaAsset.purged_at.is_(None), MediaAsset.expires_at > now)
            .values(expires_at=now)
            .execution_options(synchronize_session=False)
        )
    return to_expire


# --- Recovery ---------------------------------------------------------------


@dataclass(frozen=True)
class Recovered:
    job_id: uuid.UUID
    outcome: JobStatus  # QUEUED (retry), FAILED or CANCELLED
    attempt_count: int


def recover_stale_jobs(session: Session, stale_after: timedelta, now: datetime | None = None) -> list[Recovered]:
    """Resolve running jobs whose worker stopped reporting.

    A crashed or partitioned worker leaves its job in a running state. Each
    such job is requeued while attempts remain, otherwise failed. The update
    is conditional on the heartbeat we observed, so a worker that is merely
    slow and reports in the meantime keeps its job.
    """
    now = now or utcnow()
    cutoff = now - stale_after
    rows = session.execute(
        select(
            EnhancementJob.id,
            EnhancementJob.claim_token,
            EnhancementJob.heartbeat_at,
            EnhancementJob.attempt_count,
            EnhancementJob.max_attempts,
            EnhancementJob.cancel_requested_at,
        ).where(
            EnhancementJob.status.in_([status.value for status in RUNNING_STATUSES]),
            EnhancementJob.heartbeat_at < cutoff,
        )
    ).all()

    recovered: list[Recovered] = []
    for row in rows:
        guard = (EnhancementJob.heartbeat_at == row.heartbeat_at,)
        data = {"reason": "worker heartbeat lost"}
        try:
            if row.cancel_requested_at is not None:
                outcome = S.CANCELLED
                transition(
                    session, row.id, outcome, claim_token=row.claim_token, extra_where=guard,
                    event_type=JobEventType.RECOVERED, event_data=data, now=now,
                )
            elif row.attempt_count < row.max_attempts:
                outcome = S.QUEUED
                transition(
                    session, row.id, outcome, claim_token=row.claim_token, extra_where=guard,
                    event_type=JobEventType.RECOVERED, event_data=data, now=now,
                )
            else:
                outcome = S.FAILED
                transition(
                    session, row.id, outcome, claim_token=row.claim_token, extra_where=guard,
                    values={
                        "error_code": "WORKER_LOST",
                        "error_message": "Processing stopped unexpectedly and could not be resumed. Please try again.",
                        "error_retryable": True,
                    },
                    event_type=JobEventType.RECOVERED, event_data=data, now=now,
                )
        except (ClaimLost, CancelPending, IllegalTransition):
            continue  # The worker reported, or the job moved on, after we looked.
        recovered.append(Recovered(row.id, outcome, row.attempt_count))
    return recovered


def waiting_jobs(session: Session, older_than: timedelta, now: datetime | None = None) -> list[tuple[uuid.UUID, int]]:
    """QUEUED jobs that have waited a while: ``(job_id, attempt_count)``.

    Used to re-send jobs whose queue message was lost (for example if Redis
    was unavailable right after the job row was committed).
    """
    now = now or utcnow()
    rows = session.execute(
        select(EnhancementJob.id, EnhancementJob.attempt_count).where(
            EnhancementJob.status == S.QUEUED.value,
            EnhancementJob.queued_at < now - older_than,
        )
    )
    return [(row.id, row.attempt_count) for row in rows]
