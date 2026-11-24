"""Worker process: ``python -m app.workers.enhancement_worker``.

One process handles one job at a time. Run more processes (or more machines)
for more throughput; they coordinate through Redis and the database only.

On macOS the worker runs jobs in-process (RQ's ``SimpleWorker``): forking a
process that has already touched Apple's system frameworks is unsafe. On
Linux, where the GPU workers will run, the default forking worker isolates
each job in its own process.
"""

from __future__ import annotations

import logging
import os
import socket
import sys

from redis import Redis
from rq import Queue
from rq.worker import SimpleWorker, SpawnWorker, Worker

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.processing.gameplay_engine import GAMEPLAY_ID, GameplayEngine
from app.processing.registry import all_engines
from app.services.queue import queue_name_for
from app.services.workers import WorkerRecord, detect_gpus, publish, withdraw

from .maintenance import MaintenanceThread, recover_and_resend
from .runtime import build_runtime, set_runtime

logger = logging.getLogger("forge.worker")


def _worker_class(choice: str):
    if choice == "auto":
        choice = "simple" if sys.platform == "darwin" else "fork"
    return {"simple": SimpleWorker, "fork": Worker, "spawn": SpawnWorker}[choice]


def main() -> int:
    settings = get_settings()
    configure_logging(settings.log_level)
    runtime = build_runtime(settings)
    set_runtime(runtime)

    engines = []
    gameplay_inputs = []
    role = os.environ.get("FORGE_WORKER_ROLE", "all")
    if role not in ("all", "gpu", "cpu"):
        raise ValueError("Unknown FORGE_WORKER_ROLE")
    for engine in all_engines(settings):
        if role != "all" and engine.info.requires_gpu != (role == "gpu"):
            continue
        if isinstance(engine, GameplayEngine):
            gameplay_inputs = engine.qualified_inputs()
            if gameplay_inputs:
                engines.append(GAMEPLAY_ID)
        elif engine.availability().available:
            engines.append(engine.info.id)
    if not engines:
        logger.error("no enhancement engine can run on this machine (is FFmpeg installed?)")
        return 1
    try:
        runtime.redis.ping()
    except Exception:  # noqa: BLE001
        logger.error("cannot reach Redis; is it running?")
        return 1

    worker_id = f"{socket.gethostname()}-{os.getpid()}"
    record = WorkerRecord(worker_id=worker_id, engines=engines, gpus=detect_gpus(), gameplay_inputs=gameplay_inputs)
    publish(runtime.redis, record)
    logger.info(
        "worker starting",
        extra={"worker_id": worker_id, "engines": engines, "gpus": [gpu.name for gpu in record.gpus]},
    )

    # Pick up anything a previous worker left behind before taking new work.
    try:
        recover_and_resend(runtime)
    except Exception:  # noqa: BLE001
        logger.exception("startup recovery failed")

    maintenance = MaintenanceThread(runtime, record)
    maintenance.start()

    names = [queue_name_for(settings, GAMEPLAY_ID, source) for source in gameplay_inputs]
    names.extend(queue_name_for(settings, engine_id) for engine_id in engines if engine_id != GAMEPLAY_ID)
    # RQ sets the socket timeout for blocking dequeue before its first
    # connection. Registry/maintenance traffic has already used its own pool.
    delivery = Redis.from_url(settings.redis_url)
    queues = [Queue(name, connection=delivery) for name in names]
    worker = _worker_class(settings.worker_class)(queues, name=worker_id, connection=delivery)
    try:
        # The scheduler delivers delayed retries.
        worker.work(dequeue_strategy="round_robin", with_scheduler=True, logging_level=settings.log_level)
    finally:
        maintenance.stop()
        withdraw(runtime.redis, worker_id)
        logger.info("worker stopped", extra={"worker_id": worker_id})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
