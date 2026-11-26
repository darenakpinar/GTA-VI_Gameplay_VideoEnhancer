"""Enhancement job endpoints."""

from __future__ import annotations

import logging
import re
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Header, Query, Request, Response
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from app.core.errors import ApiError, not_found
from app.db.models import TERMINAL_STATUSES, EnhancementJob, JobStatus
from app.db.session import session_scope
from app.processing.base import QualifiedInput
from app.processing.gameplay_engine import GAMEPLAY_ID
from app.schemas.api import JobCreate, JobOut
from app.services import jobs as job_service
from app.services.queue import QueueUnavailable, discard_message, enqueue_job
from app.services.retention import purge_assets
from app.services.routing import admission_policy

from .deps import DbDep, EnginesDep, FactoryDep, OptionalOwner, RedisDep, RequiredOwner, SettingsDep, StorageDep, limit
from .media import authorize_media, media_response
from .serializers import job_out

logger = logging.getLogger("forge.jobs.api")
router = APIRouter(prefix="/jobs", tags=["jobs"])

_IDEMPOTENCY_KEY = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")


def _serialize(db, job: EnhancementJob, settings, engines) -> JobOut:
    stopped = job_service.stopped_stages(db, [job.id]) if job.job_status in TERMINAL_STATUSES else {}
    return job_out(job, settings, engines, stopped.get(job.id))


def _owned(db, owner_id: uuid.UUID | None, job_id: uuid.UUID) -> EnhancementJob:
    if owner_id is None:
        raise not_found("job")
    try:
        return job_service.get_owned_job(db, owner_id, job_id)
    except job_service.JobNotFound as exc:
        raise not_found("job") from exc


@router.post("", response_model=JobOut, status_code=201)
def create_job(
    request: Request,
    response: Response,
    body: JobCreate,
    owner_id: RequiredOwner,
    settings: SettingsDep,
    engines: EnginesDep,
    redis: RedisDep,
    factory: FactoryDep,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> JobOut:
    """Queue an enhancement job for an upload.

    Returns 201 for a new job. Returns 200 with the existing job when the
    request repeats an ``Idempotency-Key``, or when the same upload is already
    being processed with the same settings.
    """
    limit(request, "job", str(owner_id), settings.job_rate_limit)

    if idempotency_key is not None and not _IDEMPOTENCY_KEY.fullmatch(idempotency_key):
        raise ApiError(422, "INVALID_REQUEST", "Idempotency-Key must be 8-128 characters: letters, digits, . _ : -")

    info, validate_asset = admission_policy(body, engines, redis, settings)

    try:
        job, created = job_service.create_job(
            factory,
            job_service.JobRequest(
                owner_id=owner_id,
                input_asset_id=body.upload_id,
                engine=info.id,
                request_id=request.state.request_id,
                preset=body.preset,
                upscale_factor=body.requested_scale,
                target_height=body.target_height or 0,
                idempotency_key=idempotency_key,
                max_attempts=settings.job_max_attempts,
            ),
            max_active_jobs=settings.max_active_jobs_per_owner,
            validate_asset=validate_asset,
        )
    except job_service.JobNotFound as exc:
        raise not_found("job") from exc
    except job_service.AssetUnavailable as exc:
        raise not_found("upload") from exc
    except job_service.IdempotencyConflict as exc:
        raise ApiError(
            409, "IDEMPOTENCY_CONFLICT", "This Idempotency-Key was already used for a different request."
        ) from exc
    except job_service.TooManyActiveJobs as exc:
        raise ApiError(
            429,
            "TOO_MANY_ACTIVE_JOBS",
            f"You already have {exc.limit} videos in progress. Wait for one to finish, or cancel it.",
            retryable=True,
        ) from exc

    if created:
        try:
            source = (
                QualifiedInput(job.input_asset.width, job.input_asset.height, job.upscale_factor, job.target_height)
                if info.id == GAMEPLAY_ID else None
            )
            enqueue_job(redis, settings, job.id, engine_id=info.id, attempt_count=0, source=source)
        except QueueUnavailable:
            # Publication may have succeeded. The queued row is durable and
            # maintenance republishes missing deliveries after Redis recovers.
            logger.warning("dispatch acknowledgement unavailable", extra={"job_id": str(job.id)})
    else:
        response.status_code = 200

    with session_scope(factory) as session:
        return _serialize(session, job_service.get_owned_job(session, owner_id, job.id), settings, engines)


@router.get("", response_model=list[JobOut])
def list_jobs(
    owner_id: OptionalOwner, db: DbDep, settings: SettingsDep, engines: EnginesDep,
    after: uuid.UUID | None = None, limit: Annotated[int, Query(ge=1, le=100)] = 100,
) -> list[JobOut]:
    """The caller's jobs, newest first."""
    if owner_id is None:
        return []
    try:
        owned = job_service.list_owned_jobs(db, owner_id, limit, after=after)
    except job_service.JobNotFound as exc:
        raise not_found("job") from exc
    stopped = job_service.stopped_stages(db, [job.id for job in owned if job.job_status in TERMINAL_STATUSES])
    return [job_out(job, settings, engines, stopped.get(job.id)) for job in owned]


@router.get("/{job_id}", response_model=JobOut)
def get_job(job_id: uuid.UUID, owner_id: OptionalOwner, db: DbDep, settings: SettingsDep, engines: EnginesDep) -> JobOut:
    return _serialize(db, _owned(db, owner_id, job_id), settings, engines)


@router.post("/{job_id}/cancel", response_model=JobOut)
def cancel_job(
    job_id: uuid.UUID, owner_id: OptionalOwner, factory: FactoryDep, settings: SettingsDep, engines: EnginesDep, redis: RedisDep
) -> JobOut:
    """Cancel a job.

    A queued job is cancelled immediately. A running job is flagged, and its
    worker stops within about a second; until then the job reports
    ``cancelRequested: true``. Cancelling a finished job is a no-op.
    """
    if owner_id is None:
        raise not_found("job")
    try:
        with session_scope(factory) as db:
            job = job_service.request_cancel(db, owner_id, job_id)
            result = _serialize(db, job, settings, engines)
    except job_service.JobNotFound as exc:
        raise not_found("job") from exc
    if job.job_status is JobStatus.CANCELLED:
        discard_message(redis, job_id, job.attempt_count)
    return result


@router.delete("/{job_id}", status_code=204)
async def delete_job(
    job_id: uuid.UUID, owner_id: OptionalOwner, factory: FactoryDep, storage: StorageDep
) -> Response:
    """Remove a finished job from history and delete its files now."""
    if owner_id is None:
        raise not_found("job")
    try:
        with session_scope(factory) as session:
            asset_ids = job_service.delete_job(session, owner_id, job_id)
    except job_service.JobNotFound as exc:
        raise not_found("job") from exc
    except job_service.JobStillActive as exc:
        raise ApiError(409, "JOB_STILL_ACTIVE", "Cancel this job before removing it.") from exc
    if asset_ids:
        # Best effort now; the retention sweep guarantees it later.
        await run_in_threadpool(purge_assets, factory, storage, asset_ids=asset_ids)
    return Response(status_code=204)


@router.api_route("/{job_id}/download", methods=["GET", "HEAD"])
def download_result(
    request: Request,
    job_id: uuid.UUID,
    owner_id: OptionalOwner,
    db: DbDep,
    settings: SettingsDep,
    storage: StorageDep,
    exp: Annotated[int | None, Query()] = None,
    sig: Annotated[str | None, Query(max_length=128)] = None,
    disposition: Annotated[Literal["inline", "attachment"], Query()] = "attachment",
) -> Response:
    """Stream the enhanced video. Only exists for jobs that completed and passed verification."""
    job = db.scalars(select(EnhancementJob).where(EnhancementJob.id == job_id)).first()
    if job is None:
        raise not_found("job")

    asset = job.output_asset
    if asset is None:
        # No output to sign for, so only the owner's session can see this job at all.
        if owner_id is None or job.owner_id != owner_id or job.deleted_at is not None:
            raise not_found("job")
        raise ApiError(409, "JOB_NOT_COMPLETED", "This job has not produced a video.")

    if not authorize_media(settings=settings, asset=asset, owner_id=owner_id, expires=exp, signature=sig):
        raise not_found("job")
    if job.deleted_at is not None or not asset.is_available:
        raise ApiError(410, "FILE_EXPIRED", "This video has been deleted.")
    return media_response(request, storage, asset, disposition=disposition)
