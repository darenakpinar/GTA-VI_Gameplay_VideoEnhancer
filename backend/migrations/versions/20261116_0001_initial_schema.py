"""Initial schema: owners, guest_sessions, media_assets, enhancement_jobs, job_events.

Generated from the models with ``alembic revision --autogenerate`` and then made
self-contained (no imports from ``app``), so it keeps describing this revision
even as the models change. See docs/DATABASE.md for the design.

Revision ID: 0001
Revises: -
Create Date: 2026-11-16 23:01:46.009912
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "owners",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('guest', 'user')", name=op.f("ck_owners_kind_valid")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_owners")),
    )
    op.create_table(
        "guest_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("expires_at > created_at", name=op.f("ck_guest_sessions_expires_after_creation")),
        sa.CheckConstraint("length(token_hash) = 64", name=op.f("ck_guest_sessions_token_hash_is_sha256")),
        sa.ForeignKeyConstraint(
            ["owner_id"], ["owners.id"], name=op.f("fk_guest_sessions_owner_id_owners"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_guest_sessions")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_guest_sessions_token_hash")),
    )
    op.create_index("ix_guest_sessions_expires_at", "guest_sessions", ["expires_at"], unique=False)
    op.create_index("ix_guest_sessions_owner_id", "guest_sessions", ["owner_id"], unique=False)

    op.create_table(
        "media_assets",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("storage_backend", sa.String(length=16), nullable=False),
        sa.Column("storage_key", sa.String(length=128), nullable=False),
        sa.Column("display_name", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=64), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("duration_seconds", sa.Float(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("frame_rate", sa.Float(), nullable=True),
        sa.Column("video_codec", sa.String(length=32), nullable=False),
        sa.Column("audio_codec", sa.String(length=32), nullable=True),
        sa.Column("audio_channels", sa.SmallInteger(), nullable=True),
        sa.Column("audio_sample_rate", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("purged_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("kind IN ('original', 'processed')", name=op.f("ck_media_assets_kind_valid")),
        sa.CheckConstraint("storage_backend IN ('local', 's3')", name=op.f("ck_media_assets_storage_backend_valid")),
        sa.CheckConstraint(
            "audio_codec IS NOT NULL OR (audio_channels IS NULL AND audio_sample_rate IS NULL)",
            name=op.f("ck_media_assets_audio_fields_consistent"),
        ),
        sa.CheckConstraint("duration_seconds > 0", name=op.f("ck_media_assets_duration_positive")),
        sa.CheckConstraint("expires_at > created_at", name=op.f("ck_media_assets_expires_after_creation")),
        sa.CheckConstraint("frame_rate IS NULL OR frame_rate > 0", name=op.f("ck_media_assets_frame_rate_positive")),
        sa.CheckConstraint("length(sha256) = 64", name=op.f("ck_media_assets_sha256_length")),
        sa.CheckConstraint(
            "purged_at IS NULL OR purged_at >= created_at", name=op.f("ck_media_assets_purged_after_creation")
        ),
        sa.CheckConstraint("size_bytes > 0", name=op.f("ck_media_assets_size_positive")),
        sa.CheckConstraint("width > 0 AND height > 0", name=op.f("ck_media_assets_dimensions_positive")),
        sa.ForeignKeyConstraint(
            ["owner_id"], ["owners.id"], name=op.f("fk_media_assets_owner_id_owners"), ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_media_assets")),
        sa.UniqueConstraint("id", "owner_id", "kind", name="uq_media_assets_id_owner_kind"),
        sa.UniqueConstraint("storage_key", name=op.f("uq_media_assets_storage_key")),
    )
    op.create_index("ix_media_assets_owner_created", "media_assets", ["owner_id", "created_at"], unique=False)
    op.create_index(
        "ix_media_assets_pending_expiry",
        "media_assets",
        ["expires_at"],
        unique=False,
        postgresql_where=sa.text("purged_at IS NULL"),
        sqlite_where=sa.text("purged_at IS NULL"),
    )

    op.create_table(
        "enhancement_jobs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("input_asset_id", sa.Uuid(), nullable=False),
        sa.Column("input_asset_kind", sa.String(length=16), nullable=False),
        sa.Column("output_asset_id", sa.Uuid(), nullable=True),
        sa.Column("output_asset_kind", sa.String(length=16), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("progress", sa.Float(), nullable=True),
        sa.Column("engine", sa.String(length=32), nullable=False),
        sa.Column("preset", sa.String(length=32), nullable=False),
        sa.Column("upscale_factor", sa.SmallInteger(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=True),
        sa.Column("attempt_count", sa.Integer(), nullable=False),
        sa.Column("max_attempts", sa.Integer(), nullable=False),
        sa.Column("claim_token", sa.Uuid(), nullable=True),
        sa.Column("worker_id", sa.String(length=128), nullable=True),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancel_requested_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("error_code", sa.String(length=64), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("error_retryable", sa.Boolean(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("queued_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "(status = 'COMPLETED') = (output_asset_id IS NOT NULL)",
            name=op.f("ck_enhancement_jobs_output_iff_completed"),
        ),
        sa.CheckConstraint(
            "(status IN ('CANCELLED', 'COMPLETED', 'FAILED')) = (finished_at IS NOT NULL)",
            name=op.f("ck_enhancement_jobs_finished_iff_terminal"),
        ),
        sa.CheckConstraint("input_asset_kind = 'original'", name=op.f("ck_enhancement_jobs_input_is_original")),
        sa.CheckConstraint("output_asset_kind = 'processed'", name=op.f("ck_enhancement_jobs_output_is_processed")),
        sa.CheckConstraint(
            "status <> 'FAILED' OR error_code IS NOT NULL", name=op.f("ck_enhancement_jobs_failed_has_error")
        ),
        sa.CheckConstraint(
            "status <> 'QUEUED' OR claim_token IS NULL", name=op.f("ck_enhancement_jobs_queued_has_no_claim")
        ),
        sa.CheckConstraint(
            "status IN ('QUEUED', 'VALIDATING', 'PROCESSING', 'ENCODING', 'FINALIZING', 'COMPLETED', 'FAILED', 'CANCELLED')",
            name=op.f("ck_enhancement_jobs_status_valid"),
        ),
        sa.CheckConstraint(
            "status NOT IN ('ENCODING', 'FINALIZING', 'PROCESSING', 'VALIDATING') OR claim_token IS NOT NULL",
            name=op.f("ck_enhancement_jobs_running_has_claim"),
        ),
        sa.CheckConstraint(
            "attempt_count >= 0 AND max_attempts >= 1 AND attempt_count <= max_attempts",
            name=op.f("ck_enhancement_jobs_attempts_range"),
        ),
        sa.CheckConstraint(
            "progress IS NULL OR (progress >= 0 AND progress <= 1)", name=op.f("ck_enhancement_jobs_progress_range")
        ),
        sa.CheckConstraint("upscale_factor BETWEEN 2 AND 4", name=op.f("ck_enhancement_jobs_upscale_factor_range")),
        sa.ForeignKeyConstraint(
            ["input_asset_id", "owner_id", "input_asset_kind"],
            ["media_assets.id", "media_assets.owner_id", "media_assets.kind"],
            name="fk_enhancement_jobs_input_asset",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["output_asset_id", "owner_id", "output_asset_kind"],
            ["media_assets.id", "media_assets.owner_id", "media_assets.kind"],
            name="fk_enhancement_jobs_output_asset",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["owner_id"], ["owners.id"], name=op.f("fk_enhancement_jobs_owner_id_owners"), ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_enhancement_jobs")),
        sa.UniqueConstraint("output_asset_id", name="uq_enhancement_jobs_output_asset_id"),
        sa.UniqueConstraint("owner_id", "idempotency_key", name="uq_enhancement_jobs_owner_idempotency_key"),
    )
    op.create_index(
        "ix_enhancement_jobs_active_heartbeat",
        "enhancement_jobs",
        ["status", "heartbeat_at"],
        unique=False,
        postgresql_where=sa.text("status IN ('ENCODING', 'FINALIZING', 'PROCESSING', 'QUEUED', 'VALIDATING')"),
        sqlite_where=sa.text("status IN ('ENCODING', 'FINALIZING', 'PROCESSING', 'QUEUED', 'VALIDATING')"),
    )
    op.create_index("ix_enhancement_jobs_input_asset_id", "enhancement_jobs", ["input_asset_id"], unique=False)
    op.create_index("ix_enhancement_jobs_owner_created", "enhancement_jobs", ["owner_id", "created_at"], unique=False)
    op.create_index(
        "uq_enhancement_jobs_active_request",
        "enhancement_jobs",
        ["input_asset_id", "engine", "preset", "upscale_factor"],
        unique=True,
        postgresql_where=sa.text("status IN ('ENCODING', 'FINALIZING', 'PROCESSING', 'QUEUED', 'VALIDATING')"),
        sqlite_where=sa.text("status IN ('ENCODING', 'FINALIZING', 'PROCESSING', 'QUEUED', 'VALIDATING')"),
    )

    op.create_table(
        "job_events",
        sa.Column("id", sa.BigInteger().with_variant(sa.Integer(), "sqlite"), autoincrement=True, nullable=False),
        sa.Column("job_id", sa.Uuid(), nullable=False),
        sa.Column("event_type", sa.String(length=32), nullable=False),
        sa.Column("from_status", sa.String(length=16), nullable=True),
        sa.Column("to_status", sa.String(length=16), nullable=True),
        sa.Column("attempt", sa.Integer(), nullable=True),
        sa.Column("worker_id", sa.String(length=128), nullable=True),
        sa.Column("data", sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "event_type IN ('created', 'status_changed', 'retry_scheduled', 'cancel_requested', 'recovered', 'deleted')",
            name=op.f("ck_job_events_event_type_valid"),
        ),
        sa.CheckConstraint(
            "from_status IS NULL OR from_status IN ('QUEUED', 'VALIDATING', 'PROCESSING', 'ENCODING', 'FINALIZING', 'COMPLETED', 'FAILED', 'CANCELLED')",
            name=op.f("ck_job_events_from_status_valid"),
        ),
        sa.CheckConstraint(
            "to_status IS NULL OR to_status IN ('QUEUED', 'VALIDATING', 'PROCESSING', 'ENCODING', 'FINALIZING', 'COMPLETED', 'FAILED', 'CANCELLED')",
            name=op.f("ck_job_events_to_status_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["job_id"], ["enhancement_jobs.id"], name=op.f("fk_job_events_job_id_enhancement_jobs"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_job_events")),
    )
    op.create_index("ix_job_events_job_id_id", "job_events", ["job_id", "id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_job_events_job_id_id", table_name="job_events")

    op.drop_table("job_events")
    op.drop_index(
        "uq_enhancement_jobs_active_request",
        table_name="enhancement_jobs",
        postgresql_where=sa.text("status IN ('ENCODING', 'FINALIZING', 'PROCESSING', 'QUEUED', 'VALIDATING')"),
        sqlite_where=sa.text("status IN ('ENCODING', 'FINALIZING', 'PROCESSING', 'QUEUED', 'VALIDATING')"),
    )
    op.drop_index("ix_enhancement_jobs_owner_created", table_name="enhancement_jobs")
    op.drop_index("ix_enhancement_jobs_input_asset_id", table_name="enhancement_jobs")
    op.drop_index(
        "ix_enhancement_jobs_active_heartbeat",
        table_name="enhancement_jobs",
        postgresql_where=sa.text("status IN ('ENCODING', 'FINALIZING', 'PROCESSING', 'QUEUED', 'VALIDATING')"),
        sqlite_where=sa.text("status IN ('ENCODING', 'FINALIZING', 'PROCESSING', 'QUEUED', 'VALIDATING')"),
    )

    op.drop_table("enhancement_jobs")
    op.drop_index(
        "ix_media_assets_pending_expiry",
        table_name="media_assets",
        postgresql_where=sa.text("purged_at IS NULL"),
        sqlite_where=sa.text("purged_at IS NULL"),
    )
    op.drop_index("ix_media_assets_owner_created", table_name="media_assets")

    op.drop_table("media_assets")
    op.drop_index("ix_guest_sessions_owner_id", table_name="guest_sessions")
    op.drop_index("ix_guest_sessions_expires_at", table_name="guest_sessions")

    op.drop_table("guest_sessions")
    op.drop_table("owners")
