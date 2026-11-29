"""On-demand aggregate adoption metrics over retained operational records."""

from datetime import timedelta

from sqlalchemy import distinct, func, select
from sqlalchemy.orm import Session

from app.db.base import utcnow
from app.db.models import AssetKind, EnhancementJob, MediaAsset
from app.services.wallet_events import wallet_summary


def weekly_usage(session: Session) -> dict:
    cutoff = utcnow() - timedelta(days=7)
    uploads = session.execute(
        select(func.count(), func.count(distinct(MediaAsset.owner_id))).where(
            MediaAsset.kind == AssetKind.ORIGINAL.value, MediaAsset.created_at >= cutoff
        )
    ).one()
    jobs = session.execute(
        select(EnhancementJob.engine, EnhancementJob.status, func.count())
        .where(EnhancementJob.created_at >= cutoff)
        .group_by(EnhancementJob.engine, EnhancementJob.status)
        .order_by(EnhancementJob.engine, EnhancementJob.status)
    )
    return {
        "schema_version": 1, "since": cutoff.isoformat(),
        "upload.completed": uploads[0], "uploading_owners": uploads[1],
        "enhancement.submitted": [
            {"engine": engine, "current_status": status, "count": count} for engine, status, count in jobs
        ],
        **wallet_summary(session, since=cutoff),
    }
