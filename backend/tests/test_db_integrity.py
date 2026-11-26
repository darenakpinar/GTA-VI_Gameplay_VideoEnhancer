"""The database enforces its own rules, whatever the application does.

These tests write rows directly, bypassing the service layer, to prove that
foreign keys, CHECK constraints, unique indexes and conditional updates hold
even if application code has a bug.
"""

from __future__ import annotations

import threading
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from app.db.base import utcnow
from app.db.models import AssetKind, EnhancementJob, GuestSession, JobEvent, JobStatus, MediaAsset, Owner
from app.db.session import session_scope
from app.services import jobs as job_service
from app.services.jobs import TRANSITIONS, JobRequest

from .conftest import Env


def _job(owner_id, asset_id, **overrides) -> EnhancementJob:
    now = utcnow()
    values = dict(
        id=uuid.uuid4(), owner_id=owner_id, input_asset_id=asset_id, status="QUEUED", engine="standard",
        preset="balanced", upscale_factor=2, max_attempts=3, created_at=now, queued_at=now, updated_at=now,
    )  # fmt: skip
    values.update(overrides)
    return EnhancementJob(**values)


def _insert(env: Env, row) -> None:
    with session_scope(env.sessions) as session:
        session.add(row)


def _request(owner_id, asset_id, **overrides) -> JobRequest:
    values = dict(owner_id=owner_id, input_asset_id=asset_id, engine="standard", preset="balanced", upscale_factor=2)
    values.update(overrides)
    return JobRequest(**values)


# --- Foreign keys and ownership ---------------------------------------------


def test_job_cannot_reference_a_missing_asset(env: Env):
    owner = env.new_owner()
    with pytest.raises(IntegrityError):
        _insert(env, _job(owner, uuid.uuid4()))


def test_job_cannot_reference_a_missing_owner(env: Env):
    asset = env.new_asset(env.new_owner())
    with pytest.raises(IntegrityError):
        _insert(env, _job(uuid.uuid4(), asset))


def test_asset_requires_an_existing_owner(env: Env):
    with pytest.raises(IntegrityError):
        env.new_asset(uuid.uuid4())


def test_job_cannot_use_another_owners_asset(env: Env):
    """The composite foreign key includes owner_id, so this is impossible at the database level."""
    alice, mallory = env.new_owner(), env.new_owner()
    alices_video = env.new_asset(alice)
    with pytest.raises(IntegrityError):
        _insert(env, _job(mallory, alices_video))
    # The service layer refuses first, with a "not found" that reveals nothing.
    with pytest.raises(job_service.AssetUnavailable):
        job_service.create_job(env.sessions, _request(mallory, alices_video), max_active_jobs=5)


def test_job_input_must_be_an_original_and_output_a_processed_asset(env: Env):
    owner = env.new_owner()
    original = env.new_asset(owner)
    processed = env.new_asset(owner, AssetKind.PROCESSED)

    with pytest.raises(IntegrityError):  # A processed file as input.
        _insert(env, _job(owner, processed))
    with pytest.raises(IntegrityError):  # Lying about the kind is caught by the CHECK.
        _insert(env, _job(owner, processed, input_asset_kind="processed"))
    with pytest.raises(IntegrityError):  # An original as output.
        _insert(env, _job(owner, original, status="COMPLETED", finished_at=utcnow(), output_asset_id=original))


def test_output_asset_cannot_belong_to_another_owner_or_two_jobs(env: Env):
    alice, bob = env.new_owner(), env.new_owner()
    done = dict(status="COMPLETED", finished_at=utcnow())
    with pytest.raises(IntegrityError):
        _insert(env, _job(alice, env.new_asset(alice), output_asset_id=env.new_asset(bob, AssetKind.PROCESSED), **done))

    output = env.new_asset(alice, AssetKind.PROCESSED)
    _insert(env, _job(alice, env.new_asset(alice), output_asset_id=output, **done))
    with pytest.raises(IntegrityError):  # One output file belongs to exactly one job.
        _insert(env, _job(alice, env.new_asset(alice), output_asset_id=output, **done))


def test_owner_with_assets_cannot_be_deleted_and_assets_in_use_cannot_be_deleted(env: Env):
    owner = env.new_owner()
    asset = env.new_asset(owner)
    _insert(env, _job(owner, asset))
    with pytest.raises(IntegrityError):
        with session_scope(env.sessions) as session:
            session.execute(delete(MediaAsset).where(MediaAsset.id == asset))
    with pytest.raises(IntegrityError):
        with session_scope(env.sessions) as session:
            session.execute(delete(Owner).where(Owner.id == owner))


def test_deleting_a_job_cascades_to_its_events_only(env: Env):
    owner = env.new_owner()
    asset = env.new_asset(owner)
    job, _ = job_service.create_job(env.sessions, _request(owner, asset), max_active_jobs=5)
    with session_scope(env.sessions) as session:
        assert session.scalars(select(JobEvent).where(JobEvent.job_id == job.id)).all()
        session.execute(delete(EnhancementJob).where(EnhancementJob.id == job.id))
    with session_scope(env.sessions) as session:
        assert session.scalars(select(JobEvent)).all() == []
        assert session.get(MediaAsset, asset) is not None  # The video row is not collateral damage.


def test_deleting_an_owner_cascades_to_sessions(env: Env):
    owner = env.new_owner()
    with session_scope(env.sessions) as session:
        session.execute(delete(Owner).where(Owner.id == owner))
    with session_scope(env.sessions) as session:
        assert session.scalars(select(GuestSession)).all() == []


# --- CHECK constraints ------------------------------------------------------


@pytest.mark.parametrize(
    "overrides",
    [
        {"status": "PAUSED"},  # Not a state.
        {"status": "COMPLETED", "finished_at": utcnow()},  # Completed with no output.
        {"status": "FAILED", "finished_at": utcnow()},  # Failed with no error code.
        {"status": "FAILED", "error_code": "X"},  # Terminal with no finish time.
        {"finished_at": utcnow()},  # Finish time on an unfinished job.
        {"status": "PROCESSING"},  # Running with no worker claim.
        {"claim_token": uuid.uuid4()},  # Queued but claimed.
        {"progress": 1.5},
        {"upscale_factor": 16},
        {"attempt_count": 4, "max_attempts": 3},
        {"max_attempts": 0},
    ],
)
def test_job_check_constraints(env: Env, overrides: dict):
    owner = env.new_owner()
    asset = env.new_asset(owner)
    with pytest.raises(IntegrityError):
        _insert(env, _job(owner, asset, **overrides))


@pytest.mark.parametrize(
    "overrides",
    [
        {"kind": "thumbnail"},
        {"size_bytes": 0},
        {"duration_seconds": 0},
        {"width": 0},
        {"sha256": "abc"},
        {"storage_backend": "ftp"},
        {"expires_at": utcnow() - timedelta(days=1)},  # Expires before it was created.
        {"audio_channels": 2},  # Audio details without an audio codec.
    ],
)
def test_asset_check_constraints(env: Env, overrides: dict):
    with pytest.raises(IntegrityError):
        env.new_asset(env.new_owner(), **overrides)


def test_storage_keys_and_session_tokens_are_unique(env: Env):
    owner = env.new_owner()
    env.new_asset(owner, storage_key="originals/ab/" + "a" * 32 + ".mp4")
    with pytest.raises(IntegrityError):
        env.new_asset(owner, storage_key="originals/ab/" + "a" * 32 + ".mp4")

    now = utcnow()
    session_row = dict(owner_id=owner, token_hash="f" * 64, created_at=now, last_seen_at=now, expires_at=now + timedelta(days=1))
    _insert(env, GuestSession(id=uuid.uuid4(), **session_row))
    with pytest.raises(IntegrityError):
        _insert(env, GuestSession(id=uuid.uuid4(), **session_row))
    with pytest.raises(IntegrityError):  # Not a SHA-256 digest: a raw token can never be stored by mistake.
        _insert(env, GuestSession(id=uuid.uuid4(), **{**session_row, "token_hash": "raw-token"}))


def test_event_types_are_constrained(env: Env):
    owner = env.new_owner()
    job, _ = job_service.create_job(env.sessions, _request(owner, env.new_asset(owner)), max_active_jobs=5)
    with pytest.raises(IntegrityError):
        _insert(env, JobEvent(job_id=job.id, event_type="hacked", created_at=utcnow()))
    with pytest.raises(IntegrityError):
        _insert(env, JobEvent(job_id=uuid.uuid4(), event_type="created", created_at=utcnow()))


# --- Duplicates and idempotency ---------------------------------------------


def test_only_one_unfinished_job_per_input_and_settings(env: Env):
    owner = env.new_owner()
    asset = env.new_asset(owner)
    _insert(env, _job(owner, asset))
    with pytest.raises(IntegrityError):  # The partial unique index, not application code.
        _insert(env, _job(owner, asset))
    _insert(env, _job(owner, asset, preset="denoise"))  # Different settings are fine.
    # Once the first job is finished, the same request may run again.
    with session_scope(env.sessions) as session:
        session.execute(
            update(EnhancementJob)
            .where(EnhancementJob.preset == "balanced")
            .values(status="CANCELLED", finished_at=utcnow())
        )
    _insert(env, _job(owner, asset))


def test_idempotency_key_is_unique_per_owner(env: Env):
    alice, bob = env.new_owner(), env.new_owner()
    _insert(env, _job(alice, env.new_asset(alice), idempotency_key="key-12345"))
    with pytest.raises(IntegrityError):
        _insert(env, _job(alice, env.new_asset(alice), idempotency_key="key-12345"))
    _insert(env, _job(bob, env.new_asset(bob), idempotency_key="key-12345"))  # Keys are scoped to the owner.


def test_create_job_is_idempotent(env: Env):
    owner = env.new_owner()
    asset = env.new_asset(owner)
    first, created = job_service.create_job(env.sessions, _request(owner, asset, idempotency_key="k-0000001"), max_active_jobs=5)
    again, created_again = job_service.create_job(env.sessions, _request(owner, asset, idempotency_key="k-0000001"), max_active_jobs=5)
    assert created and not created_again and first.id == again.id
    with pytest.raises(job_service.IdempotencyConflict):
        job_service.create_job(env.sessions, _request(owner, asset, preset="denoise", idempotency_key="k-0000001"), max_active_jobs=5)
    with session_scope(env.sessions) as session:
        assert len(session.scalars(select(EnhancementJob)).all()) == 1
        assert len(session.scalars(select(JobEvent).where(JobEvent.event_type == "created")).all()) == 1


def test_concurrent_identical_requests_create_exactly_one_job(env: Env):
    owner = env.new_owner()
    asset = env.new_asset(owner)
    barrier = threading.Barrier(8)
    results: list[tuple[uuid.UUID, bool]] = []
    errors: list[Exception] = []

    def submit() -> None:
        barrier.wait()
        try:
            job, created = job_service.create_job(env.sessions, _request(owner, asset), max_active_jobs=5)
            results.append((job.id, created))
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)

    threads = [threading.Thread(target=submit) for _ in range(8)]
    [thread.start() for thread in threads]
    [thread.join() for thread in threads]

    assert errors == []
    assert len({job_id for job_id, _ in results}) == 1  # Everyone got the same job...
    assert sum(created for _, created in results) == 1  # ...and exactly one request created it.
    with session_scope(env.sessions) as session:
        assert len(session.scalars(select(EnhancementJob)).all()) == 1


# --- Concurrency: claims, fencing, transitions -------------------------------


def _queued_job(env: Env) -> uuid.UUID:
    owner = env.new_owner()
    job, _ = job_service.create_job(env.sessions, _request(owner, env.new_asset(owner)), max_active_jobs=5)
    return job.id


def test_only_one_worker_can_claim_a_job(env: Env):
    job_id = _queued_job(env)
    barrier = threading.Barrier(12)
    tokens: list[uuid.UUID | None] = []

    def claim(index: int) -> None:
        barrier.wait()
        with session_scope(env.sessions) as session:
            tokens.append(job_service.claim_job(session, job_id, f"worker-{index}"))

    threads = [threading.Thread(target=claim, args=(index,)) for index in range(12)]
    [thread.start() for thread in threads]
    [thread.join() for thread in threads]

    winners = [token for token in tokens if token is not None]
    assert len(tokens) == 12 and len(winners) == 1
    with session_scope(env.sessions) as session:
        job = session.get(EnhancementJob, job_id)
        assert job.status == "VALIDATING" and job.claim_token == winners[0] and job.attempt_count == 1
        claims = session.scalars(select(JobEvent).where(JobEvent.to_status == "VALIDATING")).all()
        assert len(claims) == 1  # One claim recorded, not twelve.


def test_stale_worker_cannot_update_or_finalize(env: Env):
    """Fencing: after a job is taken over, the old worker's token is useless."""
    job_id = _queued_job(env)
    with session_scope(env.sessions) as session:
        old = job_service.claim_job(session, job_id, "worker-a")
    # Worker A goes silent; recovery requeues the job; worker B claims it.
    with session_scope(env.sessions) as session:
        job_service.transition(session, job_id, JobStatus.QUEUED, claim_token=old)
    with session_scope(env.sessions) as session:
        new = job_service.claim_job(session, job_id, "worker-b")
    assert new is not None and new != old

    owner_id = _owner_of(env, job_id)
    for attempt in (
        lambda s: job_service.heartbeat(s, job_id, old, 0.5),
        lambda s: job_service.transition(s, job_id, JobStatus.PROCESSING, claim_token=old),
        lambda s: job_service.fail_job(s, job_id, code="X", message="x", claim_token=old),
        lambda s: job_service.complete_job(s, job_id, old, _processed_asset(owner_id)),
    ):
        with pytest.raises(job_service.ClaimLost):
            with session_scope(env.sessions) as session:
                attempt(session)

    with session_scope(env.sessions) as session:
        job = session.get(EnhancementJob, job_id)
        assert job.status == "VALIDATING" and job.claim_token == new and job.output_asset_id is None
        # Worker A's rejected "complete" rolled back its asset row too.
        assert session.scalars(select(MediaAsset).where(MediaAsset.kind == "processed")).all() == []


def test_two_workers_cannot_both_finalize(env: Env):
    job_id = _queued_job(env)
    owner_id = _owner_of(env, job_id)
    with session_scope(env.sessions) as session:
        token = job_service.claim_job(session, job_id, "worker-a")
        job_service.transition(session, job_id, JobStatus.PROCESSING, claim_token=token)
        job_service.transition(session, job_id, JobStatus.FINALIZING, claim_token=token)

    barrier = threading.Barrier(6)
    outcomes: list[str] = []

    def finalize() -> None:
        barrier.wait()
        try:
            with session_scope(env.sessions) as session:
                job_service.complete_job(session, job_id, token, _processed_asset(owner_id))
            outcomes.append("completed")
        except (job_service.ClaimLost, job_service.IllegalTransition):
            outcomes.append("rejected")

    threads = [threading.Thread(target=finalize) for _ in range(6)]
    [thread.start() for thread in threads]
    [thread.join() for thread in threads]

    assert sorted(outcomes) == ["completed"] + ["rejected"] * 5
    with session_scope(env.sessions) as session:
        assert len(session.scalars(select(MediaAsset).where(MediaAsset.kind == "processed")).all()) == 1
        assert session.get(EnhancementJob, job_id).status == "COMPLETED"


def test_cancel_racing_a_claim_never_loses_the_cancel(env: Env):
    for _ in range(10):
        job_id = _queued_job(env)
        owner_id = _owner_of(env, job_id)
        barrier = threading.Barrier(2)
        claimed: list[uuid.UUID | None] = []

        def claim() -> None:
            barrier.wait()
            with session_scope(env.sessions) as session:
                claimed.append(job_service.claim_job(session, job_id, "worker"))

        def cancel() -> None:
            barrier.wait()
            with session_scope(env.sessions) as session:
                job_service.request_cancel(session, owner_id, job_id)

        threads = [threading.Thread(target=claim), threading.Thread(target=cancel)]
        [thread.start() for thread in threads]
        [thread.join() for thread in threads]

        with session_scope(env.sessions) as session:
            job = session.get(EnhancementJob, job_id)
            # Either the cancel won outright, or the worker won and has been told to stop.
            assert job.status == "CANCELLED" or (job.status == "VALIDATING" and job.cancel_requested_at is not None)
            if job.status == "CANCELLED":
                assert claimed == [None]


def test_state_machine_rejects_illegal_transitions(env: Env):
    job_id = _queued_job(env)
    for target in (JobStatus.PROCESSING, JobStatus.ENCODING, JobStatus.FINALIZING, JobStatus.COMPLETED):
        with pytest.raises(job_service.IllegalTransition):
            with session_scope(env.sessions) as session:
                job_service.transition(session, job_id, target)

    with session_scope(env.sessions) as session:
        job_service.transition(session, job_id, JobStatus.CANCELLED)
    for target in JobStatus:  # Terminal means terminal.
        with pytest.raises(job_service.IllegalTransition):
            with session_scope(env.sessions) as session:
                job_service.transition(session, job_id, target)

    with pytest.raises(job_service.JobNotFound):
        with session_scope(env.sessions) as session:
            job_service.transition(session, uuid.uuid4(), JobStatus.CANCELLED)


def test_transition_table_is_complete_and_terminal_states_are_final():
    assert set(TRANSITIONS) == set(JobStatus)
    for terminal in (JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED):
        assert TRANSITIONS[terminal] == frozenset()
    assert JobStatus.COMPLETED in TRANSITIONS[JobStatus.FINALIZING]
    # COMPLETED is only reachable from FINALIZING, where the output has been verified.
    assert [source for source, targets in TRANSITIONS.items() if JobStatus.COMPLETED in targets] == [JobStatus.FINALIZING]


def test_state_change_and_event_are_one_transaction(env: Env):
    job_id = _queued_job(env)
    with pytest.raises(RuntimeError):
        with session_scope(env.sessions) as session:
            job_service.transition(session, job_id, JobStatus.CANCELLED)
            raise RuntimeError("crash before commit")
    with session_scope(env.sessions) as session:
        assert session.get(EnhancementJob, job_id).status == "QUEUED"  # Rolled back together...
        assert session.scalars(select(JobEvent).where(JobEvent.to_status == "CANCELLED")).all() == []  # ...with its event.


def test_owner_scoped_reads(env: Env):
    job_id = _queued_job(env)
    owner_id = _owner_of(env, job_id)
    stranger = env.new_owner()
    with session_scope(env.sessions) as session:
        assert job_service.get_owned_job(session, owner_id, job_id).id == job_id
        assert job_service.list_owned_jobs(session, stranger) == []
        for forbidden in (
            lambda: job_service.get_owned_job(session, stranger, job_id),
            lambda: job_service.request_cancel(session, stranger, job_id),
            lambda: job_service.delete_job(session, stranger, job_id),
        ):
            with pytest.raises(job_service.JobNotFound):
                forbidden()
        assert session.get(EnhancementJob, job_id).status == "QUEUED"


def _owner_of(env: Env, job_id: uuid.UUID) -> uuid.UUID:
    with session_scope(env.sessions) as session:
        return session.get(EnhancementJob, job_id).owner_id


def _processed_asset(owner_id: uuid.UUID) -> MediaAsset:
    now = utcnow()
    token = uuid.uuid4().hex
    return MediaAsset(
        id=uuid.uuid4(), owner_id=owner_id, kind="processed", storage_backend="local",
        storage_key=f"processed/{token[:2]}/{token}.mp4", display_name="out.mp4", size_bytes=10, sha256="1" * 64,
        duration_seconds=2.0, width=640, height=360, video_codec="h264", created_at=now,
        expires_at=now + timedelta(hours=1),
    )  # fmt: skip


def test_duplicate_delivery_cannot_claim_a_later_generation_or_skip_backoff(env: Env):
    job_id = _queued_job(env)
    now = utcnow()
    with session_scope(env.sessions) as session:
        token = job_service.claim_job(session, job_id, "a", now, expected_attempt=0)
        assert token
        job_service.release_for_retry(session, job_id, token, now=now, delay_seconds=60)
        assert job_service.claim_job(session, job_id, "b", now, expected_attempt=1) is None
        later = now + timedelta(minutes=1)
        assert job_service.claim_job(session, job_id, "b", later, expected_attempt=0) is None
        assert job_service.claim_job(session, job_id, "b", later, expected_attempt=1)


def test_distinct_concurrent_submissions_share_owner_limit(env: Env):
    from concurrent.futures import ThreadPoolExecutor

    owner = env.new_owner()
    assets = [env.new_asset(owner) for _ in range(4)]
    barrier = threading.Barrier(len(assets))

    def submit(asset):
        barrier.wait()
        try:
            return job_service.create_job(env.sessions, _request(owner, asset), max_active_jobs=1)[1]
        except job_service.TooManyActiveJobs:
            return False

    with ThreadPoolExecutor(max_workers=len(assets)) as pool:
        assert sum(pool.map(submit, assets)) == 1


def test_acknowledged_cancel_prevents_retry_or_publication(env: Env):
    job_id = _queued_job(env)
    owner = _owner_of(env, job_id)
    with session_scope(env.sessions) as session:
        token = job_service.claim_job(session, job_id, "worker")
        job_service.transition(session, job_id, JobStatus.PROCESSING, claim_token=token)
        job_service.transition(session, job_id, JobStatus.FINALIZING, claim_token=token)
        job_service.request_cancel(session, owner, job_id)
    with pytest.raises(job_service.CancelPending), session_scope(env.sessions) as session:
        job_service.release_for_retry(session, job_id, token)
    with pytest.raises(job_service.CancelPending), session_scope(env.sessions) as session:
        job_service.complete_job(session, job_id, token, _processed_asset(owner))
    with session_scope(env.sessions) as session:
        job_service.transition(session, job_id, JobStatus.CANCELLED, claim_token=token)
        assert session.get(EnhancementJob, job_id).output_asset_id is None


def test_expired_lease_rejects_heartbeat_and_publication_before_recovery(env: Env):
    job_id = _queued_job(env)
    owner = _owner_of(env, job_id)
    now = utcnow()
    with session_scope(env.sessions) as session:
        token = job_service.claim_job(session, job_id, "stalled", now)
        job_service.transition(session, job_id, JobStatus.PROCESSING, claim_token=token, now=now)
        job_service.transition(session, job_id, JobStatus.FINALIZING, claim_token=token, now=now)
    late = now + timedelta(seconds=61)
    with pytest.raises(job_service.ClaimLost), session_scope(env.sessions) as session:
        job_service.heartbeat(session, job_id, token, 1.0, now=late, lease_seconds=60)
    with pytest.raises(job_service.ClaimLost), session_scope(env.sessions) as session:
        job_service.complete_job(session, job_id, token, _processed_asset(owner), now=late, lease_seconds=60)
