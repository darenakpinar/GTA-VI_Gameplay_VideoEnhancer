"""Check measured asset bytes while the caller holds the owner admission lock."""

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models import MediaAsset


def fits_storage_quota(session: Session, owner_id: uuid.UUID, incoming_bytes: int, maximum: int) -> bool:
    stored = session.scalar(select(func.coalesce(func.sum(MediaAsset.size_bytes), 0)).where(
        MediaAsset.owner_id == owner_id, MediaAsset.purged_at.is_(None)
    ))
    return (stored or 0) + incoming_bytes <= maximum
