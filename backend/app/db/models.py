"""Relational schema for FORGE / ClipRescue.

Core ownership and job tables are documented in ``docs/DATABASE.md``:

    owners ──< guest_sessions
       │
       ├──< media_assets  (original uploads and processed outputs)
       │
       └──< enhancement_jobs ──< job_events and job_request_aliases
                 │  input_asset_id   → media_assets (kind = original)
                 │  output_asset_id  → media_assets (kind = processed)

Integrity is enforced in the database, not only in application code:

* Every asset and job has a NOT NULL owner.
* A job's asset references are *composite* foreign keys that include the
  owner and the asset kind, so a job can never point at another owner's file
  or use a processed file as its input.
* CHECK constraints tie a job's status to the columns that must accompany it
  (a claim token while running, an output when completed, an error code when
  failed, a finish time exactly when terminal).
* Partial unique indexes back idempotency and duplicate-submission protection.

Video bytes are never stored here. ``storage_key`` is an opaque, randomly
generated reference into private object storage.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, UTCDateTime, utcnow


class OwnerKind(StrEnum):
    GUEST = "guest"
    USER = "user"


class AssetKind(StrEnum):
    ORIGINAL = "original"
    PROCESSED = "processed"


class JobStatus(StrEnum):
    QUEUED = "QUEUED"
    VALIDATING = "VALIDATING"
    PROCESSING = "PROCESSING"
    ENCODING = "ENCODING"
    FINALIZING = "FINALIZING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


#: A worker holds a claim on the job in these states.
RUNNING_STATUSES: frozenset[JobStatus] = frozenset(
    {JobStatus.VALIDATING, JobStatus.PROCESSING, JobStatus.ENCODING, JobStatus.FINALIZING}
)
#: Not finished yet: queued or running.
ACTIVE_STATUSES: frozenset[JobStatus] = RUNNING_STATUSES | {JobStatus.QUEUED}
TERMINAL_STATUSES: frozenset[JobStatus] = frozenset(
    {JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED}
)


class WalletEvent(StrEnum):
    #: A sign-in message was issued for the address. Ownership is not proven yet.
    CONNECTED = "connected"
    #: The signature matched and the balance met the holder minimum.
    VERIFIED = "verified"


class JobEventType(StrEnum):
    CREATED = "created"
    STATUS_CHANGED = "status_changed"
    RETRY_SCHEDULED = "retry_scheduled"
    CANCEL_REQUESTED = "cancel_requested"
    RECOVERED = "recovered"
    DELETED = "deleted"


def _sql_list(values) -> str:
    return ", ".join(f"'{value}'" for value in values)


_RUNNING_SQL = _sql_list(sorted(RUNNING_STATUSES))
_ACTIVE_SQL = _sql_list(sorted(ACTIVE_STATUSES))
_TERMINAL_SQL = _sql_list(sorted(TERMINAL_STATUSES))

_JSON = JSON().with_variant(JSONB(), "postgresql")
# SQLite only auto-increments INTEGER PRIMARY KEY columns.
_BIGINT_PK = BigInteger().with_variant(Integer(), "sqlite")


class Owner(Base):
    """The principal that owns assets and jobs.

    Today every owner is an anonymous guest. A future account system adds
    credentials alongside this table and flips ``kind`` to ``user``; nothing
    that references ``owners.id`` has to change. No personal data is stored.
    """

    __tablename__ = "owners"
    __table_args__ = (CheckConstraint(f"kind IN ({_sql_list(OwnerKind)})", name="kind_valid"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(16), nullable=False, default=OwnerKind.GUEST.value)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)

    sessions: Mapped[list[GuestSession]] = relationship(
        back_populates="owner", cascade="all, delete-orphan", passive_deletes=True
    )


class GuestSession(Base):
    """A browser session that authenticates as an owner.

    The cookie carries a random 256-bit token; only its SHA-256 digest is
    stored, so a database leak does not yield usable session cookies.
    """

    __tablename__ = "guest_sessions"
    __table_args__ = (
        CheckConstraint("length(token_hash) = 64", name="token_hash_is_sha256"),
        CheckConstraint("expires_at > created_at", name="expires_after_creation"),
        Index("ix_guest_sessions_owner_id", "owner_id"),
        Index("ix_guest_sessions_expires_at", "expires_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("owners.id", ondelete="CASCADE"), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    owner: Mapped[Owner] = relationship(back_populates="sessions")


class MediaAsset(Base):
    """One stored video file: an original upload or a processed output."""

    __tablename__ = "media_assets"
    __table_args__ = (
        # Target of the composite foreign keys on enhancement_jobs.
        UniqueConstraint("id", "owner_id", "kind", name="uq_media_assets_id_owner_kind"),
        CheckConstraint(f"kind IN ({_sql_list(AssetKind)})", name="kind_valid"),
        CheckConstraint("storage_backend IN ('local', 's3')", name="storage_backend_valid"),
        CheckConstraint("size_bytes > 0", name="size_positive"),
        CheckConstraint("duration_seconds > 0", name="duration_positive"),
        CheckConstraint("width > 0 AND height > 0", name="dimensions_positive"),
        CheckConstraint("frame_rate IS NULL OR frame_rate > 0", name="frame_rate_positive"),
        CheckConstraint("length(sha256) = 64", name="sha256_length"),
        CheckConstraint(
            "audio_codec IS NOT NULL OR (audio_channels IS NULL AND audio_sample_rate IS NULL)",
            name="audio_fields_consistent",
        ),
        CheckConstraint("expires_at > created_at", name="expires_after_creation"),
        CheckConstraint("purged_at IS NULL OR purged_at >= created_at", name="purged_after_creation"),
        Index("ix_media_assets_owner_created", "owner_id", "created_at"),
        # The retention sweep only ever looks at files that still exist.
        Index(
            "ix_media_assets_pending_expiry",
            "expires_at",
            postgresql_where=text("purged_at IS NULL"),
            sqlite_where=text("purged_at IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("owners.id", ondelete="RESTRICT"), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)

    storage_backend: Mapped[str] = mapped_column(String(16), nullable=False)
    # Opaque and server-generated. Never derived from the client's file name.
    storage_key: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    # Sanitised name shown back to the owner and used for downloads.
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(64), nullable=False, default="video/mp4")
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)

    # Measured with FFprobe, never taken from the client.
    duration_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    width: Mapped[int] = mapped_column(Integer, nullable=False)
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    frame_rate: Mapped[float | None] = mapped_column(Float)
    video_codec: Mapped[str] = mapped_column(String(32), nullable=False)
    audio_codec: Mapped[str | None] = mapped_column(String(32))
    audio_channels: Mapped[int | None] = mapped_column(SmallInteger)
    audio_sample_rate: Mapped[int | None] = mapped_column(Integer)

    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    # When the file must be removed from storage.
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    # Set once the file is gone. The row stays as a tombstone for job history.
    purged_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    @property
    def is_available(self) -> bool:
        return self.purged_at is None and self.expires_at > utcnow()


class EnhancementJob(Base):
    """A request to turn one original asset into one processed asset."""

    __tablename__ = "enhancement_jobs"
    __table_args__ = (
        # Owner + kind are part of the key: the input must be this owner's original...
        ForeignKeyConstraint(
            ["input_asset_id", "owner_id", "input_asset_kind"],
            ["media_assets.id", "media_assets.owner_id", "media_assets.kind"],
            name="fk_enhancement_jobs_input_asset",
            ondelete="RESTRICT",
        ),
        # ...and the output must be this owner's processed file.
        ForeignKeyConstraint(
            ["output_asset_id", "owner_id", "output_asset_kind"],
            ["media_assets.id", "media_assets.owner_id", "media_assets.kind"],
            name="fk_enhancement_jobs_output_asset",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("output_asset_id", name="uq_enhancement_jobs_output_asset_id"),
        UniqueConstraint("owner_id", "idempotency_key", name="uq_enhancement_jobs_owner_idempotency_key"),
        CheckConstraint(f"input_asset_kind = '{AssetKind.ORIGINAL}'", name="input_is_original"),
        CheckConstraint(f"output_asset_kind = '{AssetKind.PROCESSED}'", name="output_is_processed"),
        CheckConstraint(f"status IN ({_sql_list(JobStatus)})", name="status_valid"),
        CheckConstraint(
            "(engine = 'gameplay' AND upscale_factor IN (1, 2)) OR "
            "(engine <> 'gameplay' AND upscale_factor BETWEEN 2 AND 4)",
            name="upscale_factor_range",
        ),
        CheckConstraint(
            "target_height = 0 OR (engine = 'gameplay' AND upscale_factor = 1 AND target_height IN (1440, 2160))",
            name="target_height_valid",
        ),
        CheckConstraint("progress IS NULL OR (progress >= 0 AND progress <= 1)", name="progress_range"),
        CheckConstraint("attempt_count >= 0 AND max_attempts >= 1 AND attempt_count <= max_attempts", name="attempts_range"),
        # Status must agree with the columns that describe it.
        CheckConstraint(f"(status IN ({_TERMINAL_SQL})) = (finished_at IS NOT NULL)", name="finished_iff_terminal"),
        CheckConstraint(
            f"(status = '{JobStatus.COMPLETED}') = (output_asset_id IS NOT NULL)", name="output_iff_completed"
        ),
        CheckConstraint(f"status <> '{JobStatus.FAILED}' OR error_code IS NOT NULL", name="failed_has_error"),
        CheckConstraint(f"status NOT IN ({_RUNNING_SQL}) OR claim_token IS NOT NULL", name="running_has_claim"),
        CheckConstraint(f"status <> '{JobStatus.QUEUED}' OR claim_token IS NULL", name="queued_has_no_claim"),
        Index("ix_enhancement_jobs_owner_created", "owner_id", "created_at"),
        Index("ix_enhancement_jobs_input_asset_id", "input_asset_id"),
        # One unfinished job per (input, settings): a double-click cannot queue the same work twice.
        Index(
            "uq_enhancement_jobs_active_request",
            "input_asset_id",
            "engine",
            "preset",
            "upscale_factor",
            "target_height",
            unique=True,
            postgresql_where=text(f"status IN ({_ACTIVE_SQL})"),
            sqlite_where=text(f"status IN ({_ACTIVE_SQL})"),
        ),
        # Recovery and queue-depth queries only touch unfinished jobs.
        Index(
            "ix_enhancement_jobs_active_heartbeat",
            "status",
            "heartbeat_at",
            postgresql_where=text(f"status IN ({_ACTIVE_SQL})"),
            sqlite_where=text(f"status IN ({_ACTIVE_SQL})"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("owners.id", ondelete="RESTRICT"), nullable=False)

    input_asset_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    input_asset_kind: Mapped[str] = mapped_column(String(16), nullable=False, default=AssetKind.ORIGINAL.value)
    output_asset_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    output_asset_kind: Mapped[str] = mapped_column(String(16), nullable=False, default=AssetKind.PROCESSED.value)

    status: Mapped[str] = mapped_column(String(16), nullable=False, default=JobStatus.QUEUED.value)
    # Measured fraction of the current stage, or NULL when it cannot be measured.
    progress: Mapped[float | None] = mapped_column(Float)

    engine: Mapped[str] = mapped_column(String(32), nullable=False)
    preset: Mapped[str] = mapped_column(String(32), nullable=False)
    upscale_factor: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    target_height: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0, server_default=text("0"))

    # Supplied by the client; replays of the same key return the same job.
    idempotency_key: Mapped[str | None] = mapped_column(String(128))

    # Worker claim. The token fences every update a worker makes.
    attempt_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    claim_token: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    worker_id: Mapped[str | None] = mapped_column(String(128))
    heartbeat_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    cancel_requested_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    # Client-safe failure description. Diagnostics live in job_events.data.
    error_code: Mapped[str | None] = mapped_column(String(64))
    error_message: Mapped[str | None] = mapped_column(Text)
    error_retryable: Mapped[bool | None] = mapped_column(Boolean)

    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    queued_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    # Hidden from the owner's history; rows are removed by the retention sweep.
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    input_asset: Mapped[MediaAsset] = relationship(
        foreign_keys=[input_asset_id], primaryjoin="EnhancementJob.input_asset_id == MediaAsset.id", lazy="joined"
    )
    output_asset: Mapped[MediaAsset | None] = relationship(
        foreign_keys=[output_asset_id], primaryjoin="EnhancementJob.output_asset_id == MediaAsset.id", lazy="joined"
    )
    events: Mapped[list[JobEvent]] = relationship(
        back_populates="job", cascade="all, delete-orphan", passive_deletes=True, order_by="JobEvent.id"
    )

    @property
    def job_status(self) -> JobStatus:
        return JobStatus(self.status)


class JobEvent(Base):
    """Append-only processing history for a job."""

    __tablename__ = "job_events"
    __table_args__ = (
        CheckConstraint(f"event_type IN ({_sql_list(JobEventType)})", name="event_type_valid"),
        CheckConstraint(f"from_status IS NULL OR from_status IN ({_sql_list(JobStatus)})", name="from_status_valid"),
        CheckConstraint(f"to_status IS NULL OR to_status IN ({_sql_list(JobStatus)})", name="to_status_valid"),
        Index("ix_job_events_job_id_id", "job_id", "id"),
    )

    id: Mapped[int] = mapped_column(_BIGINT_PK, primary_key=True, autoincrement=True)
    job_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("enhancement_jobs.id", ondelete="CASCADE"), nullable=False)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    from_status: Mapped[str | None] = mapped_column(String(16))
    to_status: Mapped[str | None] = mapped_column(String(16))
    attempt: Mapped[int | None] = mapped_column(Integer)
    worker_id: Mapped[str | None] = mapped_column(String(128))
    # Internal diagnostics (durations, sizes, FFmpeg stderr tail). Never returned by the API.
    data: Mapped[dict[str, Any] | None] = mapped_column(_JSON)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)

    job: Mapped[EnhancementJob] = relationship(back_populates="events")


class JobRequestAlias(Base):
    """Additional idempotency keys accepted for one already-active request."""

    __tablename__ = "job_request_aliases"
    key_digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    job_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("enhancement_jobs.id", ondelete="CASCADE"), index=True)


class WalletConnection(Base):
    """One wallet connection or verification, for counting holders over time.

    Stores the checksummed address, chain and time only: no IP address, user
    agent or link to a guest session. Rows are deleted after
    ``wallet_event_retention_days``.
    """

    __tablename__ = "wallet_connections"
    __table_args__ = (
        CheckConstraint(f"event IN ({_sql_list(WalletEvent)})", name="event_valid"),
        CheckConstraint("length(address) = 42", name="address_length"),
        Index("ix_wallet_connections_created_at", "created_at"),
        Index("ix_wallet_connections_address", "address"),
    )

    id: Mapped[int] = mapped_column(_BIGINT_PK, primary_key=True, autoincrement=True)
    chain_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    address: Mapped[str] = mapped_column(String(42), nullable=False)
    event: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
