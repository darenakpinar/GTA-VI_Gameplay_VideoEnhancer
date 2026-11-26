"""Shared handles (settings, database, storage, Redis) for worker-side code.

Built lazily and once per process. Keyed by pid so a forked RQ work-horse
opens its own connections instead of sharing its parent's sockets.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

from redis import Redis
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.db.session import get_session_factory
from app.services.storage import Storage, build_storage


@dataclass
class Runtime:
    settings: Settings
    sessions: sessionmaker[Session]
    storage: Storage
    redis: Redis


_runtime: tuple[int, Runtime] | None = None


def build_runtime(settings: Settings | None = None) -> Runtime:
    settings = settings or get_settings()
    return Runtime(
        settings=settings,
        sessions=get_session_factory(settings),
        storage=build_storage(settings),
        redis=Redis.from_url(settings.redis_url),
    )


def get_runtime() -> Runtime:
    global _runtime
    if _runtime is None or _runtime[0] != os.getpid():
        _runtime = (os.getpid(), build_runtime())
    return _runtime[1]


def set_runtime(runtime: Runtime | None) -> None:
    """Install a specific runtime (tests) or clear the cached one."""
    global _runtime
    _runtime = None if runtime is None else (os.getpid(), runtime)
