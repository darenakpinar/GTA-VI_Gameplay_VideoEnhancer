"""Retention: remove expired files first, then the metadata that described them.

Deletion order is what keeps this safe:

1. An expired asset's file is deleted from storage, and only then is the row
   marked ``purged_at``. A crash in between leaves a row that still points at
   a missing file, which the next sweep handles (deleting a missing object is
   a no-op). The reverse order could orphan a private video in storage.
2. Rows are removed later, children before parents, so no foreign key is ever
   violated: jobs (their events cascade), then assets no job references, then
   sessions, then owners that own nothing.

Originals are never purged while a job that reads them is unfinished.
"""

from __future__ import annotations

import logging
import shutil
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from itertools import islice
from pathlib import Path

from sqlalchemy import delete, exists, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.db.base import utcnow
from app.db.models import ACTIVE_STATUSES, EnhancementJob, GuestSession, MediaAsset, Owner
from app.db.session import session_scope
from app.services.storage import LocalStorage, Storage, StorageError
from app.services.wallet_events import delete_old_wallet_events

logger = logging.getLogger("forge.retention")


@dataclass
class CleanupReport:
    files_purged: int = 0
    purge_failures: int = 0
    jobs_deleted: int = 0
    assets_deleted: int = 0
    sessions_deleted: int = 0
    owners_deleted: int = 0
    orphan_objects_deleted: int = 0
    scratch_entries_deleted: int = 0
    wallet_events_deleted: int = 0


def _in_use_by_active_job():
    return exists().where(
        EnhancementJob.input_asset_id == MediaAsset.id,
        EnhancementJob.status.in_([status.value for status in ACTIVE_STATUSES]),
    )


def purge_assets(
    factory: sessionmaker[Session],
    storage: Storage,
    *,
    asset_ids: list[uuid.UUID] | None = None,
    now: datetime | None = None,
    limit: int = 500,
) -> tuple[int, int]:
    """Delete the files of expired assets. Returns ``(purged, failed)``."""
    now = now or utcnow()
    with session_scope(factory) as session:
        query = select(MediaAsset.id, MediaAsset.storage_key).where(
            MediaAsset.purged_at.is_(None),
            MediaAsset.expires_at <= now,
            ~_in_use_by_active_job(),
        )
        if asset_ids is not None:
            query = query.where(MediaAsset.id.in_(asset_ids))
        candidates = session.execute(query.order_by(MediaAsset.expires_at).limit(limit)).all()

    purged = failed = 0
    for asset_id, storage_key in candidates:
        try:
            storage.delete(storage_key)
        except StorageError:
            failed += 1
            logger.warning("could not purge asset; will retry", extra={"asset_id": str(asset_id)})
            continue
        with session_scope(factory) as session:
            session.execute(
                update(MediaAsset)
                .where(MediaAsset.id == asset_id, MediaAsset.purged_at.is_(None))
                .values(purged_at=now)
            )
        purged += 1
    return purged, failed


def delete_expired_metadata(factory: sessionmaker[Session], *, keep_for: timedelta, now: datetime | None = None) -> CleanupReport:
    """Remove rows that only describe files which no longer exist."""
    now = now or utcnow()
    cutoff = now - keep_for
    report = CleanupReport()
    with session_scope(factory) as session:
        input_asset = MediaAsset.__table__.alias("input_asset")
        output_asset = MediaAsset.__table__.alias("output_asset")
        input_gone = exists().where(
            input_asset.c.id == EnhancementJob.input_asset_id, input_asset.c.purged_at.is_not(None)
        )
        output_present = exists().where(
            output_asset.c.id == EnhancementJob.output_asset_id, output_asset.c.purged_at.is_(None)
        )
        finished = EnhancementJob.finished_at.is_not(None)
        old_enough = (EnhancementJob.finished_at < cutoff) | EnhancementJob.deleted_at.is_not(None)
        report.jobs_deleted = session.execute(
            delete(EnhancementJob).where(finished, old_enough, input_gone, ~output_present)
        ).rowcount

        referenced = exists().where(
            (EnhancementJob.input_asset_id == MediaAsset.id) | (EnhancementJob.output_asset_id == MediaAsset.id)
        )
        report.assets_deleted = session.execute(
            delete(MediaAsset).where(MediaAsset.purged_at.is_not(None), ~referenced)
        ).rowcount

        report.sessions_deleted = session.execute(
            delete(GuestSession).where((GuestSession.expires_at <= now) | GuestSession.revoked_at.is_not(None))
        ).rowcount

        owns_something = (
            exists().where(GuestSession.owner_id == Owner.id)
            | exists().where(MediaAsset.owner_id == Owner.id)
            | exists().where(EnhancementJob.owner_id == Owner.id)
        )
        report.owners_deleted = session.execute(delete(Owner).where(~owns_something)).rowcount
    return report


def sweep_orphan_objects(factory: sessionmaker[Session], storage: Storage, *, older_than_seconds: float = 3600) -> int:
    """Delete stored objects that no asset row references.

    An object is written to storage before its row is committed, so a crash
    between the two leaves a file nothing points to. The age threshold keeps
    this from racing an upload or a job that is finishing right now.
    """
    cutoff = time.time() - older_than_seconds
    removed = 0
    candidates = (key for key, modified in storage.iter_keys() if modified <= cutoff)
    while batch := list(islice(candidates, 250)):
        with session_scope(factory) as session:
            known = set(session.scalars(select(MediaAsset.storage_key).where(MediaAsset.storage_key.in_(batch))))
        for key in batch:
            if key in known:
                continue
            try:
                storage.delete(key)
                removed += 1
            except StorageError:
                logger.warning("could not delete orphan object")
    return removed


def sweep_scratch(work_dir: Path, *, older_than_seconds: float = 6 * 3600) -> int:
    """Remove abandoned upload temp files and job work directories."""
    removed = 0
    cutoff = time.time() - older_than_seconds
    for area in ("incoming", "jobs"):
        base = work_dir / area
        if not base.is_dir():
            continue
        for entry in base.iterdir():
            try:
                if entry.stat().st_mtime >= cutoff:
                    continue
                if entry.is_dir():
                    shutil.rmtree(entry, ignore_errors=True)
                else:
                    entry.unlink(missing_ok=True)
                removed += 1
            except OSError:
                continue
    return removed


def run_cleanup(
    factory: sessionmaker[Session],
    storage: Storage,
    *,
    work_dir: Path,
    metadata_retention: timedelta,
    wallet_retention: timedelta | None = None,
    now: datetime | None = None,
) -> CleanupReport:
    purged, failed = purge_assets(factory, storage, now=now)
    report = delete_expired_metadata(factory, keep_for=metadata_retention, now=now)
    report.files_purged, report.purge_failures = purged, failed
    if wallet_retention is not None:
        with session_scope(factory) as session:
            report.wallet_events_deleted = delete_old_wallet_events(session, keep_for=wallet_retention, now=now)
    report.orphan_objects_deleted = sweep_orphan_objects(factory, storage)
    report.scratch_entries_deleted = sweep_scratch(work_dir)
    if isinstance(storage, LocalStorage):
        storage.sweep_partials(older_than_seconds=3600)
    logger.info("cleanup finished", extra={"report": report.__dict__})
    return report
