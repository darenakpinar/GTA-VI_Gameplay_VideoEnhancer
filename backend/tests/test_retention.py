"""Retention, cleanup and recovery of interrupted jobs."""

from __future__ import annotations

import os
import time
import uuid
from datetime import timedelta

from sqlalchemy import select, update

from app.db.base import utcnow
from app.db.models import EnhancementJob, GuestSession, JobEvent, JobStatus, MediaAsset, Owner
from app.db.session import session_scope
from app.services import jobs as job_service
from app.services.queue import message_id, message_is_pending
from app.services.retention import (
    delete_expired_metadata,
    purge_assets,
    run_cleanup,
    sweep_orphan_objects,
    sweep_scratch,
)
from app.services.storage import StorageError, new_storage_key
from app.workers.maintenance import recover_and_resend

from .conftest import Env, create_job, upload


def _completed_job(env: Env, client, clips) -> dict:
    uploaded = upload(client, clips["valid"]).json()
    job = create_job(client, uploaded["id"]).json()
    env.work()
    return client.get(f"/api/v1/jobs/{job['id']}").json()


def _expire_everything(env: Env) -> None:
    """Move every asset's retention date into the past (just after it was created)."""
    with session_scope(env.sessions) as session:
        for asset in session.scalars(select(MediaAsset)):
            asset.expires_at = asset.created_at + timedelta(milliseconds=1)


def test_assets_have_a_retention_date(env: Env, client, clips):
    job = _completed_job(env, client, clips)
    with session_scope(env.sessions) as session:
        for asset in session.scalars(select(MediaAsset)):
            lifetime = asset.expires_at - asset.created_at
            assert lifetime == timedelta(hours=env.settings.asset_retention_hours)
    assert job["output"]["expiresAt"] and job["input"]["expiresAt"]


def test_expired_files_are_deleted_and_downloads_stop(env: Env, client, clips):
    job = _completed_job(env, client, clips)
    assert len(list(env.storage.iter_keys())) == 2
    assert purge_assets(env.sessions, env.storage) == (0, 0)  # Nothing has expired yet.

    _expire_everything(env)
    assert purge_assets(env.sessions, env.storage) == (2, 0)
    assert list(env.storage.iter_keys()) == []

    # History stays, clearly marked as no longer downloadable.
    after = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert after["status"] == "COMPLETED"
    assert after["output"]["available"] is False and after["output"]["downloadUrl"] is None
    assert after["input"]["available"] is False and after["input"]["contentUrl"] is None
    gone = client.get(f"/api/v1/jobs/{job['id']}/download")
    assert gone.status_code == 410 and gone.json()["code"] == "FILE_EXPIRED"
    assert client.get(f"/api/v1/uploads/{job['uploadId']}/content").status_code == 410
    # An expired upload cannot be used for a new job.
    assert create_job(client, job["uploadId"], preset="denoise").status_code == 404

    assert purge_assets(env.sessions, env.storage) == (0, 0)  # Idempotent.


def test_original_is_not_purged_while_a_job_still_needs_it(env: Env, client, clips):
    uploaded = upload(client, clips["valid"]).json()
    create_job(client, uploaded["id"])  # Queued, not yet processed.
    _expire_everything(env)

    assert purge_assets(env.sessions, env.storage) == (0, 0)
    assert len(list(env.storage.iter_keys())) == 1
    env.work()  # The job can still read its input.
    (job,) = client.get("/api/v1/jobs").json()
    assert job["status"] == "COMPLETED"


def test_storage_failure_during_purge_is_retried_later(env: Env, client, clips, monkeypatch):
    _completed_job(env, client, clips)
    _expire_everything(env)

    real_delete = env.storage.delete

    def failing(_key):
        raise StorageError("offline")

    monkeypatch.setattr(env.storage, "delete", failing)
    assert purge_assets(env.sessions, env.storage) == (0, 2)
    with session_scope(env.sessions) as session:  # Rows are not marked purged while the files still exist.
        assert all(asset.purged_at is None for asset in session.scalars(select(MediaAsset)))

    monkeypatch.setattr(env.storage, "delete", real_delete)
    assert purge_assets(env.sessions, env.storage) == (2, 0)


def test_metadata_is_removed_after_its_retention_in_dependency_order(env: Env, client, clips):
    _completed_job(env, client, clips)
    _expire_everything(env)
    purge_assets(env.sessions, env.storage)

    # Within the metadata retention window: files are gone, history is kept.
    report = delete_expired_metadata(env.sessions, keep_for=timedelta(days=30))
    assert (report.jobs_deleted, report.assets_deleted, report.owners_deleted) == (0, 0, 0)

    # Past it: job (and its events), then assets, then the session and the now-empty owner.
    with session_scope(env.sessions) as session:
        session.execute(update(GuestSession).values(revoked_at=utcnow()))
    report = delete_expired_metadata(env.sessions, keep_for=timedelta(seconds=0), now=utcnow() + timedelta(seconds=5))
    assert (report.jobs_deleted, report.assets_deleted, report.sessions_deleted, report.owners_deleted) == (1, 2, 1, 1)
    with session_scope(env.sessions) as session:
        for model in (EnhancementJob, JobEvent, MediaAsset, GuestSession, Owner):
            assert session.scalars(select(model)).first() is None


def test_metadata_cleanup_never_touches_live_data(env: Env, client, clips):
    _completed_job(env, client, clips)
    report = delete_expired_metadata(env.sessions, keep_for=timedelta(seconds=0), now=utcnow() + timedelta(days=365))
    # Files have not been purged, so nothing that describes them may go. (The session has expired by then.)
    assert (report.jobs_deleted, report.assets_deleted, report.owners_deleted) == (0, 0, 0)


def test_orphan_objects_and_scratch_files_are_swept(env: Env, client, clips):
    _completed_job(env, client, clips)
    known = {key for key, _ in env.storage.iter_keys()}

    # An object with no database row, as left by a crash between "store" and "commit".
    orphan = new_storage_key("processed")
    env.storage.put_file(orphan, _copy(clips["silent"], env.settings.work_dir / "orphan.mp4"))
    stale = env.settings.work_dir / "incoming" / "abandoned.part"
    stale.write_bytes(b"x")
    stale_job = env.settings.work_dir / "jobs" / "deadbeef"
    stale_job.mkdir(parents=True)
    (stale_job / "output.mp4").write_bytes(b"x")

    # Too recent to be sure it is not an upload in progress: left alone.
    assert sweep_orphan_objects(env.sessions, env.storage, older_than_seconds=3600) == 0
    assert sweep_scratch(env.settings.work_dir, older_than_seconds=3600) == 0

    old = time.time() - 7200
    os.utime(env.settings.storage_root / orphan, (old, old))
    os.utime(stale, (old, old))
    os.utime(stale_job, (old, old))
    assert sweep_orphan_objects(env.sessions, env.storage, older_than_seconds=3600) == 1
    assert sweep_scratch(env.settings.work_dir, older_than_seconds=3600) == 2
    assert {key for key, _ in env.storage.iter_keys()} == known  # Tracked files are untouched.
    assert not stale.exists() and not stale_job.exists()


def test_run_cleanup_reports_what_it_did(env: Env, client, clips):
    _completed_job(env, client, clips)
    _expire_everything(env)
    report = run_cleanup(env.sessions, env.storage, work_dir=env.settings.work_dir, metadata_retention=timedelta(days=30))
    assert report.files_purged == 2 and report.purge_failures == 0 and report.jobs_deleted == 0


# --- Recovery of interrupted jobs -------------------------------------------


def _stalled_job(env: Env, client, clips, *, attempts_used: int = 1) -> uuid.UUID:
    """A job whose worker claimed it and then disappeared."""
    uploaded = upload(client, clips["valid"]).json()
    job_id = uuid.UUID(create_job(client, uploaded["id"]).json()["id"])
    env.redis.flushall()  # The original queue message is gone with the worker.
    with session_scope(env.sessions) as session:
        job_service.claim_job(session, job_id, "dead-worker")
        long_ago = utcnow() - timedelta(seconds=env.settings.stale_job_seconds + 30)
        session.execute(
            update(EnhancementJob)
            .where(EnhancementJob.id == job_id)
            .values(heartbeat_at=long_ago, attempt_count=attempts_used)
        )
    return job_id


def test_job_abandoned_by_a_dead_worker_is_requeued_and_completes(env: Env, client, clips):
    job_id = _stalled_job(env, client, clips)
    assert recover_and_resend(env.runtime) == {"recovered": 1, "resent": 1}
    assert message_is_pending(env.redis, job_id, 1)

    env.work()
    job = client.get(f"/api/v1/jobs/{job_id}").json()
    assert job["status"] == "COMPLETED" and job["retryCount"] == 1
    with session_scope(env.sessions) as session:
        assert session.scalars(select(JobEvent).where(JobEvent.event_type == "recovered")).one().to_status == "QUEUED"


def test_abandoned_job_with_no_attempts_left_fails(env: Env, client, clips):
    job_id = _stalled_job(env, client, clips, attempts_used=env.settings.job_max_attempts)
    assert recover_and_resend(env.runtime) == {"recovered": 1, "resent": 0}
    job = client.get(f"/api/v1/jobs/{job_id}").json()
    assert job["status"] == "FAILED" and job["error"]["code"] == "WORKER_LOST" and job["error"]["retryable"]


def test_abandoned_job_that_was_being_cancelled_ends_cancelled(env: Env, client, clips):
    job_id = _stalled_job(env, client, clips)
    assert client.post(f"/api/v1/jobs/{job_id}/cancel").json()["cancelRequested"] is True
    recover_and_resend(env.runtime)
    assert client.get(f"/api/v1/jobs/{job_id}").json()["status"] == "CANCELLED"


def test_healthy_running_job_is_left_alone(env: Env, client, clips):
    uploaded = upload(client, clips["valid"]).json()
    job_id = uuid.UUID(create_job(client, uploaded["id"]).json()["id"])
    with session_scope(env.sessions) as session:
        job_service.claim_job(session, job_id, "busy-worker")  # Fresh heartbeat.
    assert recover_and_resend(env.runtime)["recovered"] == 0
    assert client.get(f"/api/v1/jobs/{job_id}").json()["status"] == "VALIDATING"


def test_queued_job_whose_message_was_lost_is_sent_again(env: Env, client, clips):
    uploaded = upload(client, clips["valid"]).json()
    job_id = uuid.UUID(create_job(client, uploaded["id"]).json()["id"])
    env.redis.flushall()  # Redis lost its data; the database still knows the job is queued.
    assert not env.redis.exists(f"rq:job:{message_id(job_id, 0)}")

    assert recover_and_resend(env.runtime)["resent"] == 0  # Too fresh: its message may still be in flight.
    with session_scope(env.sessions) as session:
        session.execute(update(EnhancementJob).values(queued_at=utcnow() - timedelta(minutes=5)))
    assert recover_and_resend(env.runtime)["resent"] == 1
    assert recover_and_resend(env.runtime)["resent"] == 0  # Not sent twice.

    env.work()
    assert client.get(f"/api/v1/jobs/{job_id}").json()["status"] == JobStatus.COMPLETED.value


def _copy(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(source.read_bytes())
    return destination
