"""Alembic migrations build exactly the schema the models describe."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import inspect, text

from app.db.base import Base
from app.db.session import build_engine

BACKEND = Path(__file__).resolve().parents[1]
TABLES = {"owners", "guest_sessions", "media_assets", "enhancement_jobs", "job_events"}


def _config(url: str) -> Config:
    config = Config(str(BACKEND / "alembic.ini"))
    config.attributes["url"] = url
    config.attributes["skip_logging"] = True
    return config


@pytest.fixture
def database_url(tmp_path: Path) -> str:
    url = os.environ.get("FORGE_TEST_DATABASE_URL")
    if not url:
        return f"sqlite:///{tmp_path / 'migrated.db'}"
    # PostgreSQL: start from an empty schema.
    engine = build_engine(url)
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
    engine.dispose()
    return url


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
