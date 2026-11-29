"""Count wallet connections and verifications without tying them to a visitor."""

from datetime import datetime, timedelta

from sqlalchemy import delete, distinct, func, select
from sqlalchemy.orm import Session

from app.db.base import utcnow
from app.db.models import WalletConnection, WalletEvent


def record_wallet_event(db: Session, *, chain_id: int, address: str, event: WalletEvent) -> None:
    """Add one row in the request's transaction, so a failed request records nothing."""
    db.add(WalletConnection(chain_id=chain_id, address=address, event=event.value))


def wallet_summary(db: Session, *, since: datetime) -> dict:
    rows = db.execute(
        select(WalletConnection.event, func.count(), func.count(distinct(WalletConnection.address)))
        .where(WalletConnection.created_at >= since)
        .group_by(WalletConnection.event)
    ).all()
    counts = {event: (total, unique) for event, total, unique in rows}
    summary = {}
    for event in WalletEvent:
        total, unique = counts.get(event.value, (0, 0))
        summary[f"wallet.{event.value}"] = total
        summary[f"wallet.{event.value}.unique_addresses"] = unique
    return summary


def delete_old_wallet_events(db: Session, *, keep_for: timedelta, now: datetime | None = None) -> int:
    cutoff = (now or utcnow()) - keep_for
    return db.execute(delete(WalletConnection).where(WalletConnection.created_at < cutoff)).rowcount
