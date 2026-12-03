"""FastAPI application factory.

``uvicorn app.main:create_app --factory`` serves the API. Tests call
:func:`create_app` with their own settings and fakes.
"""

from __future__ import annotations

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from redis import Redis
from sqlalchemy.orm import Session, sessionmaker

from app import __version__
from app.api import health, jobs, uploads, wallet
from app.api.middleware import ResponseMiddleware
from app.core.access_log import build_access_logger
from app.core.config import Settings, get_settings
from app.core.errors import install_error_handlers
from app.core.logging import configure_logging
from app.db.session import get_session_factory
from app.processing.registry import all_engines
from app.services.storage import Storage, build_storage


def create_app(
    settings: Settings | None = None,
    *,
    session_factory: sessionmaker[Session] | None = None,
    storage: Storage | None = None,
    redis: Redis | None = None,
) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    production = settings.environment == "production"
    app = FastAPI(
        title="FORGE ClipRescue API",
        version=__version__,
        # Interactive docs are a development aid, not a public surface.
        docs_url=None if production else "/docs",
        redoc_url=None,
        openapi_url=None if production else "/openapi.json",
    )

    app.state.settings = settings
    app.state.session_factory = session_factory or get_session_factory(settings)
    app.state.storage = storage or build_storage(settings)
    app.state.redis = redis or Redis.from_url(settings.redis_url, socket_connect_timeout=2, socket_timeout=5)
    # Catalogue only (labels, stages, presets). Jobs run on workers, each with a fresh engine.
    app.state.engines = {engine.info.id: engine for engine in all_engines(settings)}

    app.add_middleware(
        ResponseMiddleware,
        settings=settings,
        access_logger=build_access_logger(settings.access_log_dir, settings.access_log_retention_days),
    )
    # Outermost, so CORS headers are present on error responses too.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,  # Explicit list; never "*" with credentials.
        allow_credentials=True,
        allow_methods=["GET", "HEAD", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Accept", "Idempotency-Key"],
        expose_headers=["Content-Range", "Accept-Ranges", "Content-Length", "Retry-After", "X-Request-ID"],
        max_age=600,
    )
    install_error_handlers(app)

    api = APIRouter(prefix="/api/v1")
    api.include_router(uploads.router)
    api.include_router(jobs.router)
    api.include_router(wallet.router)
    api.include_router(health.router)
    app.include_router(api)
    return app
