"""Access log with each API request's IP address, kept for a fixed number of days.

Lines go to ``<FORGE_ACCESS_LOG_DIR>/access.log`` as JSON, one file per UTC day
(rotated at midnight). Rotation keeps ``FORGE_ACCESS_LOG_RETENTION_DAYS`` old
files, and :func:`prune_access_logs` (run by worker cleanup) also deletes any
file older than that, so nothing outlives the retention period even when the
API is idle across midnight. The general container log never contains IPs.
"""

from __future__ import annotations

import logging
import time
from logging.handlers import TimedRotatingFileHandler
from pathlib import Path

from app.core.logging import JsonFormatter

LOGGER_NAME = "forge.access"
FILE_NAME = "access.log"


def build_access_logger(directory: Path | None, retention_days: int) -> logging.Logger | None:
    """A non-propagating logger writing to daily files, or None when access logging is off."""
    if directory is None:
        return None
    directory.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger(LOGGER_NAME)
    for handler in list(logger.handlers):
        logger.removeHandler(handler)
        handler.close()
    handler = TimedRotatingFileHandler(
        directory / FILE_NAME, when="midnight", utc=True, backupCount=retention_days, encoding="utf-8"
    )
    handler.setFormatter(JsonFormatter())
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False  # Keep IPs out of the container log.
    return logger


def prune_access_logs(directory: Path | None, retention_days: int, *, now: float | None = None) -> int:
    """Delete access log files last written more than ``retention_days`` ago."""
    if directory is None or not directory.is_dir():
        return 0
    cutoff = (now or time.time()) - retention_days * 86400
    deleted = 0
    for path in directory.glob(FILE_NAME + "*"):
        try:
            if path.is_file() and path.stat().st_mtime < cutoff:
                path.unlink()
                deleted += 1
        except OSError:
            continue
    return deleted
