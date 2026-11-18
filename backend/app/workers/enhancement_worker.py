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

from rq import Queue
from rq.worker import SimpleWorker, SpawnWorker, Worker

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.processing.registry import runnable_engine_ids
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

    engines = runnable_engine_ids(settings)
    if not engines:
        logger.error("no enhancement engine can run on this machine (is FFmpeg installed?)")
        return 1
    try:
        runtime.redis.ping()
    except Exception:  # noqa: BLE001
        logger.error("cannot reach Redis; is it running?")
        return 1

    worker_id = f"{socket.gethostname()}-{os.getpid()}"
    record = WorkerRecord(worker_id=worker_id, engines=engines, gpus=detect_gpus())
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

    queue = Queue(settings.queue_name, connection=runtime.redis)
    worker = _worker_class(settings.worker_class)([queue], name=worker_id, connection=runtime.redis)
    try:
        # The scheduler delivers delayed retries.
        worker.work(with_scheduler=True, logging_level=settings.log_level)
    finally:
        maintenance.stop()
        withdraw(runtime.redis, worker_id)
        logger.info("worker stopped", extra={"worker_id": worker_id})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
