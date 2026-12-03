"""Request-scoped dependencies: database session, owner identity, shared handles."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import timedelta
from typing import Annotated

from fastapi import Depends, Request
from redis import Redis
from sqlalchemy.orm import Session, sessionmaker

from app.core.client_ip import FORWARDED_HEADER, resolve_client_ip
from app.core.config import Settings
from app.core.errors import ApiError
from app.db.session import session_scope
from app.processing.base import EnhancementEngine
from app.services import ratelimit, sessions
from app.services.storage import Storage


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_session_factory(request: Request) -> sessionmaker[Session]:
    return request.app.state.session_factory


def get_storage(request: Request) -> Storage:
    return request.app.state.storage


def get_redis(request: Request) -> Redis:
    return request.app.state.redis


def get_engines(request: Request) -> dict[str, EnhancementEngine]:
    return request.app.state.engines


def get_db(factory: Annotated[sessionmaker[Session], Depends(get_session_factory)]) -> Iterator[Session]:
    """One transaction per request: committed on success, rolled back on error."""
    with session_scope(factory) as session:
        yield session


def client_ip(request: Request) -> str:
    # Deliberately not X-Forwarded-For: only Cloudflare's CF-Connecting-IP, and only
    # from FORGE_TRUSTED_PROXIES (the tunnel), so rate limits key on the real visitor.
    settings: Settings = request.app.state.settings
    return resolve_client_ip(
        request.client.host if request.client else None,
        request.headers.get(FORWARDED_HEADER),
        settings.trusted_proxy_networks,
    )


def limit(request: Request, scope: str, identity: str, maximum: int) -> None:
    settings: Settings = request.app.state.settings
    try:
        ratelimit.enforce(request.app.state.redis, scope, identity, maximum, settings.rate_limit_window_seconds)
    except ratelimit.RateLimited as exc:
        raise ApiError(
            429,
            "RATE_LIMITED",
            "Too many requests. Please wait a moment and try again.",
            retryable=True,
            headers={"Retry-After": str(exc.retry_after)},
        ) from exc


def optional_owner(request: Request, factory: Annotated[sessionmaker[Session], Depends(get_session_factory)]) -> uuid.UUID | None:
    """The authenticated owner, or None for a visitor with no (valid) session."""
    settings: Settings = request.app.state.settings
    with session_scope(factory) as db:
        return sessions.resolve_owner(db, request.cookies.get(settings.session_cookie_name))


def require_owner(request: Request, owner: Annotated[uuid.UUID | None, Depends(optional_owner)]) -> uuid.UUID:
    """The authenticated owner; starts a guest session for a first-time visitor.

    Only endpoints that create something use this. Read endpoints use
    ``optional_owner`` so anonymous GETs never create database rows.
    """
    if owner is not None:
        return owner
    settings: Settings = request.app.state.settings
    limit(request, "session", client_ip(request), settings.session_rate_limit)
    # Its own transaction: the session must exist even if the request later fails,
    # because the cookie is sent either way.
    with session_scope(request.app.state.session_factory) as session:
        owner_id, token = sessions.create_guest_session(session, timedelta(days=settings.session_ttl_days))
    request.state.new_session_token = token
    return owner_id


SettingsDep = Annotated[Settings, Depends(get_settings)]
DbDep = Annotated[Session, Depends(get_db, scope="function")]
FactoryDep = Annotated[sessionmaker[Session], Depends(get_session_factory)]
StorageDep = Annotated[Storage, Depends(get_storage)]
RedisDep = Annotated[Redis, Depends(get_redis)]
EnginesDep = Annotated[dict[str, EnhancementEngine], Depends(get_engines)]
OptionalOwner = Annotated[uuid.UUID | None, Depends(optional_owner)]
RequiredOwner = Annotated[uuid.UUID, Depends(require_owner)]


def session_token(request: Request) -> str:
    return getattr(request.state, "new_session_token", None) or request.cookies.get(
        request.app.state.settings.session_cookie_name, ""
    )
