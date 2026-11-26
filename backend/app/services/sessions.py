"""Guest credentials and ownership of private jobs and assets.

Wallet verification can rotate the browser credential while retaining the
same owner. Wallet addresses are never used to look up job history.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.security import hash_session_token, looks_like_session_token, new_session_token
from app.db.base import utcnow
from app.db.models import GuestSession, Owner, OwnerKind

# Avoid a write on every request: last_seen_at is only refreshed this often.
_LAST_SEEN_RESOLUTION = timedelta(minutes=15)


def lock_owner(session: Session, owner_id: uuid.UUID) -> None:
    """Serialize short admission transactions for a principal."""
    if session.get_bind().dialect.name == "sqlite":
        # SQLite ignores FOR UPDATE. Acquire its writer lock before reading totals.
        session.execute(update(Owner).where(Owner.id == owner_id).values(kind=Owner.kind))
    else:
        session.execute(select(Owner.id).where(Owner.id == owner_id).with_for_update())


def create_guest_session(session: Session, ttl: timedelta, now: datetime | None = None) -> tuple[uuid.UUID, str]:
    """Create an owner and a session for it. Returns ``(owner_id, raw_token)``.

    The raw token is returned exactly once, to be set as the cookie.
    """
    now = now or utcnow()
    owner = Owner(id=uuid.uuid4(), kind=OwnerKind.GUEST.value, created_at=now)
    token = new_session_token()
    session.add(owner)
    session.flush()
    session.add(
        GuestSession(
            id=uuid.uuid4(),
            owner_id=owner.id,
            token_hash=hash_session_token(token),
            created_at=now,
            last_seen_at=now,
            expires_at=now + ttl,
        )
    )
    session.flush()
    return owner.id, token


def resolve_owner(session: Session, token: str | None, now: datetime | None = None) -> uuid.UUID | None:
    """The owner a cookie token authenticates as, or None if it is missing, unknown, expired or revoked."""
    if not token or not looks_like_session_token(token):
        return None
    now = now or utcnow()
    row = session.execute(
        select(GuestSession.id, GuestSession.owner_id, GuestSession.last_seen_at).where(
            GuestSession.token_hash == hash_session_token(token),
            GuestSession.expires_at > now,
            GuestSession.revoked_at.is_(None),
        )
    ).one_or_none()
    if row is None:
        return None
    if now - row.last_seen_at > _LAST_SEEN_RESOLUTION:
        session.execute(update(GuestSession).where(GuestSession.id == row.id).values(last_seen_at=now))
    return row.owner_id


def rotate_session(db: Session, owner: uuid.UUID, token: str) -> str:
    """Replace the credential atomically, retaining ownership and the original expiry."""
    replacement = new_session_token()
    changed = db.execute(update(GuestSession).where(
        GuestSession.owner_id == owner,
        GuestSession.token_hash == hash_session_token(token),
        GuestSession.revoked_at.is_(None),
        GuestSession.expires_at > utcnow(),
    ).values(token_hash=hash_session_token(replacement)))
    if changed.rowcount != 1:
        raise ApiError(403, "SESSION_CHANGED", "Your browser session changed. Please try again.")
    return replacement
