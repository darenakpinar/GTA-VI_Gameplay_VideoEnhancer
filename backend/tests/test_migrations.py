"""Alembic migrations build exactly the schema the models describe."""

from __future__ import annotations

import uuid
from datetime import timedelta
from pathlib import Path

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import Uuid, bindparam, inspect, select, text
from sqlalchemy.orm import Session

from app.db.base import Base, utcnow
from app.db.models import EnhancementJob, JobEvent, MediaAsset, Owner
from app.db.session import build_engine

BACKEND = Path(__file__).resolve().parents[1]
TABLES = {
    "owners", "guest_sessions", "media_assets", "enhancement_jobs", "job_events", "job_request_aliases",
    "wallet_connections",
}


def _config(url: str) -> Config:
    config = Config(str(BACKEND / "alembic.ini"))
    config.attributes["url"] = url
    config.attributes["skip_logging"] = True
    return config


def test_upgrade_creates_the_schema_and_matches_the_models(database_url: str):
    command.upgrade(_config(database_url), "head")

    engine = build_engine(database_url)
    try:
        inspector = inspect(engine)
        assert TABLES <= set(inspector.get_table_names())

        # No drift: autogenerate finds nothing to add, remove or change.
        with engine.connect() as connection:
            context = MigrationContext.configure(connection, opts={"compare_type": True})
            assert compare_metadata(context, Base.metadata) == []

        # Spot-check the constraints the design depends on.
        job_fks = {fk["name"]: fk for fk in inspector.get_foreign_keys("enhancement_jobs")}
        assert job_fks["fk_enhancement_jobs_input_asset"]["constrained_columns"] == ["input_asset_id", "owner_id", "input_asset_kind"]
        assert job_fks["fk_enhancement_jobs_input_asset"]["referred_columns"] == ["id", "owner_id", "kind"]
        assert job_fks["fk_enhancement_jobs_output_asset"]["referred_table"] == "media_assets"
        checks = {check["name"] for check in inspector.get_check_constraints("enhancement_jobs")}
        assert {
            "ck_enhancement_jobs_status_valid",
            "ck_enhancement_jobs_output_iff_completed",
            "ck_enhancement_jobs_finished_iff_terminal",
            "ck_enhancement_jobs_running_has_claim",
        } <= checks
        indexes = {index["name"]: index for index in inspector.get_indexes("enhancement_jobs")}
        assert indexes["uq_enhancement_jobs_active_request"]["unique"]
        events_fk = inspector.get_foreign_keys("job_events")[0]
        assert events_fk["options"].get("ondelete") == "CASCADE"
    finally:
        engine.dispose()


def test_downgrade_removes_everything(database_url: str):
    config = _config(database_url)
    command.upgrade(config, "head")
    command.downgrade(config, "base")
    engine = build_engine(database_url)
    try:
        assert set(inspect(engine).get_table_names()) & TABLES == set()
    finally:
        engine.dispose()
    command.upgrade(config, "head")  # And it can be applied again.


def test_gameplay_upgrade_preserves_existing_jobs_and_events(database_url: str):
    config = _config(database_url)
    command.upgrade(config, "0001")
    engine = build_engine(database_url)
    now = utcnow()
    try:
        with Session(engine, expire_on_commit=False) as session, session.begin():
            owner = Owner()
            session.add(owner)
            session.flush()
            asset = MediaAsset(
                owner_id=owner.id, kind="original", storage_backend="local", storage_key="original/example.mp4",
                display_name="clip.mp4", size_bytes=1, sha256="0" * 64, duration_seconds=1,
                width=1280, height=720, frame_rate=30, video_codec="h264", expires_at=now + timedelta(hours=1),
            )
            session.add(asset)
            session.flush()
            job_id = uuid.uuid4()
            session.execute(
                text("""INSERT INTO enhancement_jobs
                    (id, owner_id, input_asset_id, input_asset_kind, output_asset_kind, status, engine, preset,
                     upscale_factor, attempt_count, max_attempts, created_at, queued_at, updated_at)
                    VALUES (:id, :owner, :asset, 'original', 'processed', 'QUEUED', 'standard', 'balanced', 2, 0, 3,
                            :now, :now, :now)
                """).bindparams(*(bindparam(key, type_=Uuid()) for key in ("id", "owner", "asset"))),
                {"id": job_id, "owner": owner.id, "asset": asset.id, "now": now},
            )
            session.add(JobEvent(job_id=job_id, event_type="created", to_status="QUEUED"))

        command.upgrade(config, "head")
        with Session(engine) as session, session.begin():
            job = session.get(EnhancementJob, job_id)
            assert (job.upscale_factor, job.target_height) == (2, 0)
            assert session.scalar(select(JobEvent).where(JobEvent.job_id == job_id)).to_status == "QUEUED"
            session.add(EnhancementJob(
                owner_id=owner.id, input_asset_id=asset.id, engine="gameplay", preset="balanced", upscale_factor=1,
            ))
    finally:
        engine.dispose()


def test_migration_history_is_linear_with_one_head():
    script = ScriptDirectory.from_config(_config("sqlite://"))
    assert len(script.get_heads()) == 1
    revisions = list(script.walk_revisions())
    assert revisions[-1].down_revision is None
    assert revisions[-1].revision == "0001"


def test_migration_does_not_import_application_models():
    """A migration must keep meaning the same thing after the models change."""
    for path in (BACKEND / "migrations" / "versions").glob("*.py"):
        source = path.read_text()
        assert "from app" not in source and "import app" not in source, path.name


def test_attempt_view_maps_retained_claims_and_retries(database_url):
    from sqlalchemy.orm import sessionmaker

    from app.services import jobs

    command.upgrade(_config(database_url), "head")
    engine = build_engine(database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    try:
        with factory.begin() as session:
            owner = Owner()
            session.add(owner)
            session.flush()
            asset = MediaAsset(owner_id=owner.id, kind="original", storage_backend="local", storage_key="original/test.mp4",
                               display_name="test.mp4", size_bytes=1, sha256="0" * 64, duration_seconds=1,
                               width=320, height=180, video_codec="h264", expires_at=utcnow() + timedelta(days=1))
            session.add(asset)
        job, _ = jobs.create_job(factory, jobs.JobRequest(owner.id, asset.id, "standard", "balanced", 2), max_active_jobs=1)
        with factory.begin() as session:
            token = jobs.claim_job(session, job.id, "worker-a")
            jobs.release_for_retry(session, job.id, token)
            jobs.claim_job(session, job.id, "worker-b")
            attempts = session.execute(text("SELECT worker_id, outcome, attempt, finished_at FROM processing_attempts ORDER BY attempt")).all()
            assert [(a.worker_id, a.outcome, a.attempt) for a in attempts] == [("worker-a", "RETRY", 1), ("worker-b", "RUNNING", 2)]
            assert attempts[0].finished_at and attempts[1].finished_at is None
    finally:
        engine.dispose()
