"""Operational endpoints: health and the processing-mode catalogue."""

from __future__ import annotations

import shutil

from fastapi import APIRouter, Response
from redis.exceptions import RedisError
from sqlalchemy import text

from app import __version__
from app.db.session import session_scope
from app.processing.gameplay_engine import GAMEPLAY_ID, GAMEPLAY_INPUTS, UNAVAILABLE
from app.schemas.api import EngineOut, HealthOut, LabStatusOut, QualifiedInputOut, WorkerOut
from app.services.queue import queue_depth
from app.services.storage import StorageError
from app.services.validation import within_input_geometry
from app.services.workers import WorkerRecord, gameplay_inputs, online_workers

from .deps import EnginesDep, FactoryDep, RedisDep, SettingsDep, StorageDep
from .serializers import engine_out

router = APIRouter(tags=["operations"])


@router.get("/health/live")
def live() -> dict[str, str]:
    """Liveness: the process is up. Checks nothing else."""
    return {"status": "ok"}


@router.get("/health", response_model=HealthOut)
def health(
    response: Response, settings: SettingsDep, factory: FactoryDep, redis: RedisDep, storage: StorageDep
) -> HealthOut:
    """Readiness of every dependency, queue depth and online workers.

    ``unavailable`` (HTTP 503) means the API cannot accept work. ``degraded``
    means it can, but nothing will be processed (queue down or no worker).
    """
    checks: dict[str, str] = {}

    try:
        with session_scope(factory) as session:
            session.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception:  # noqa: BLE001 - any failure is "not healthy"
        checks["database"] = "error"

    depth: int | None = None
    workers: list[WorkerRecord] = []
    try:
        redis.ping()
        depth = queue_depth(redis, settings)
        workers = online_workers(redis)
        checks["queue"] = "ok"
    except RedisError:
        checks["queue"] = "error"

    try:
        storage.check()
        checks["storage"] = "ok"
    except StorageError:
        checks["storage"] = "error"

    checks["ffprobe"] = "ok" if shutil.which(settings.ffprobe_path) else "error"

    if checks["database"] == "error" or checks["storage"] == "error" or checks["ffprobe"] == "error":
        status = "unavailable"
        response.status_code = 503
    elif checks["queue"] == "error" or not workers:
        status = "degraded"
    else:
        status = "ok"

    return HealthOut(
        status=status,
        version=__version__,
        checks=checks,
        queue_depth=depth,
        workers_online=len(workers),
        # Capabilities only: no host names, process ids or paths.
        workers=[
            WorkerOut(engines=worker.engines, gpus=[gpu.name for gpu in worker.gpus], platform=worker.platform)
            for worker in workers
        ],
    )


@router.get("/engines", response_model=list[EngineOut])
def list_engines(engines: EnginesDep, redis: RedisDep, settings: SettingsDep) -> list[EngineOut]:
    """Processing modes, what each one really does, and whether it can be used right now."""
    try:
        workers = online_workers(redis)
    except RedisError:
        workers = []
    advertised = {engine_id for worker in workers for engine_id in worker.engines}

    result = []
    for engine in engines.values():
        if engine.info.id == GAMEPLAY_ID:
            inputs = [
                source for source in gameplay_inputs(workers)
                if source in GAMEPLAY_INPUTS and within_input_geometry(source.width, source.height, settings, engine=GAMEPLAY_ID)
            ]
            record = engine_out(engine, available=bool(inputs), reason=UNAVAILABLE)
            record.qualified_inputs = [QualifiedInputOut.model_validate(source) for source in inputs]
            result.append(record)
            continue
        if engine.info.requires_gpu:
            available = engine.info.id in advertised
            reason = engine.availability().reason or "No GPU worker for this mode is online."
        else:
            available, reason = True, None
        result.append(engine_out(engine, available=available, reason=reason))
    return result


@router.get("/lab/status", response_model=LabStatusOut)
def lab_status(redis: RedisDep) -> LabStatusOut:
    """Aggregate the expiring worker advertisements for the public Model Lab."""
    try:
        workers = online_workers(redis)
    except RedisError:
        return LabStatusOut(workers_online=None, engines=None)
    return LabStatusOut(
        workers_online=len(workers),
        engines=sorted({engine for worker in workers for engine in worker.engines}),
    )
