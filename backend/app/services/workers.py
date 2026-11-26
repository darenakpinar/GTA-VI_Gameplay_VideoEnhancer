"""Worker registry: who is online and what each worker can run.

Each worker writes a small JSON record to Redis with a short TTL and refreshes
it while alive. A worker that dies simply stops refreshing and disappears.
The record is operational data, deliberately not in PostgreSQL.

The capabilities here (engines, GPU name, VRAM) are what a future dispatcher
uses to route a job to a card it fits on.
"""

from __future__ import annotations

import json
import platform
import shutil
import subprocess
import time
from collections.abc import Iterable
from dataclasses import asdict, dataclass, field

from redis import Redis
from redis.exceptions import RedisError

from app.processing.base import QualifiedInput

KEY_PREFIX = "forge:worker:"
RECORD_TTL_SECONDS = 45


@dataclass
class GpuInfo:
    name: str
    vram_mb: int


@dataclass
class WorkerRecord:
    worker_id: str
    engines: list[str]
    platform: str = field(default_factory=lambda: f"{platform.system()} {platform.machine()}")
    gpus: list[GpuInfo] = field(default_factory=list)
    started_at: float = field(default_factory=time.time)
    heartbeat_at: float = field(default_factory=time.time)
    gameplay_inputs: list[QualifiedInput] = field(default_factory=list)


def gameplay_inputs(workers: Iterable[WorkerRecord]) -> list[QualifiedInput]:
    return sorted({source for worker in workers for source in worker.gameplay_inputs if "gameplay" in worker.engines})


def detect_gpus() -> list[GpuInfo]:
    """NVIDIA GPUs visible to this process. Empty on machines without nvidia-smi (such as a Mac)."""
    if shutil.which("nvidia-smi") is None:
        return []
    try:
        completed = subprocess.run(  # noqa: S603, S607 - fixed argument list
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True, timeout=10, check=False, stdin=subprocess.DEVNULL,
        )  # fmt: skip
    except (OSError, subprocess.TimeoutExpired):
        return []
    if completed.returncode != 0:
        return []
    gpus = []
    for line in completed.stdout.decode("utf-8", "replace").splitlines():
        name, _, memory = line.rpartition(",")
        try:
            gpus.append(GpuInfo(name.strip(), int(float(memory.strip()))))
        except ValueError:
            continue
    return gpus


def publish(redis: Redis, record: WorkerRecord) -> None:
    record.heartbeat_at = time.time()
    redis.set(f"{KEY_PREFIX}{record.worker_id}", json.dumps(asdict(record)), ex=RECORD_TTL_SECONDS)


def withdraw(redis: Redis, worker_id: str) -> None:
    try:
        redis.delete(f"{KEY_PREFIX}{worker_id}")
    except RedisError:
        pass


def online_workers(redis: Redis) -> list[WorkerRecord]:
    records: list[WorkerRecord] = []
    for key in redis.scan_iter(match=f"{KEY_PREFIX}*", count=100):
        raw = redis.get(key)
        if raw is None:
            continue
        try:
            data = json.loads(raw)
            data["gpus"] = [GpuInfo(**gpu) for gpu in data.get("gpus", [])]
            data["gameplay_inputs"] = [QualifiedInput(**source) for source in data.get("gameplay_inputs", [])]
            records.append(WorkerRecord(**data))
        except (TypeError, ValueError):
            continue
    return sorted(records, key=lambda record: record.worker_id)
