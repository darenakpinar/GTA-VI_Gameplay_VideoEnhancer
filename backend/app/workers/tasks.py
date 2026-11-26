"""The function RQ calls. The queue message is just a job id."""

from __future__ import annotations

import os
import socket
import uuid

from rq import get_current_job

from .runner import JobRunner
from .runtime import get_runtime


def current_worker_id() -> str:
    message = get_current_job()
    worker_name = getattr(message, "worker_name", None) if message is not None else None
    return worker_name or f"{socket.gethostname()}-{os.getpid()}"


def run_enhancement_job(job_id: str) -> str:
    """Process one job. Returns the outcome (see ``JobRunner.run``).

    Handled failures are recorded on the job row and do not raise, so RQ sees
    a successful delivery. Retries are decided by the runner, not by RQ.
    Delivering the same message twice is harmless: the second delivery fails
    to claim the job and returns "skipped".
    """
    message = get_current_job()
    # The RQ ID already carries the generation, including pre-upgrade deliveries.
    expected_attempt = int(message.id.rsplit("-", 1)[1]) if message else None
    return JobRunner(get_runtime(), current_worker_id()).run(uuid.UUID(job_id), expected_attempt=expected_attempt)
