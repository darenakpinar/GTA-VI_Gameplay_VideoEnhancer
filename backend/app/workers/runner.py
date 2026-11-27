"""Runs one enhancement job from claim to a terminal state.

The runner is the only code that connects an engine to the rest of the
system. It is written so that every way a job can end is explicit:

    completed   output verified, stored, and attached in one transaction
    failed      permanent error, or a transient one with no attempts left
    retry       transient error; the job went back to QUEUED and was re-sent
    cancelled   the owner asked for it and the engine stopped
    skipped     the job was not claimable (duplicate delivery, already cancelled)
    lost        another worker took the job over; this one touched nothing

Inputs come from storage and outputs go back to storage, so the runner works
the same whether the API is on this machine or not.
"""

from __future__ import annotations

import hashlib
import logging
import shutil
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path

from rq.timeouts import JobTimeoutException
from sqlalchemy.exc import DBAPIError

from app.core.security import output_display_name
from app.db.base import utcnow
from app.db.models import AssetKind, EnhancementJob, JobStatus, MediaAsset
from app.db.session import session_scope
from app.processing import conform
from app.processing.base import (
    EngineContext,
    EngineOutput,
    EnhancementEngine,
    JobCancelled,
    ProcessingError,
    QualifiedInput,
)
from app.processing.ffmpeg_engine import FFmpegStandardEngine
from app.processing.gameplay_engine import GAMEPLAY_ID, GameplayEngine
from app.processing.probe import ProbeError, probe_video
from app.processing.registry import UnknownEngine, create_engine
from app.services import jobs
from app.services.queue import QueueUnavailable, enqueue_job
from app.services.quota import fits_storage_quota
from app.services.sessions import lock_owner
from app.services.storage import ObjectNotFound, StorageError, key_demuxer, key_extension, new_storage_key
from app.services.validation import ValidationFailure, validate_media

from .runtime import Runtime

logger = logging.getLogger("forge.worker")


@dataclass(frozen=True)
class _Snapshot:
    """What the runner needs to know about a job, read once at claim time."""

    owner_id: uuid.UUID
    engine: str
    preset: str
    upscale_factor: int
    #: The export height the owner asked for (0: a multiplier). Not normalised like ``source_profile``.
    target_height: int
    attempt_count: int
    max_attempts: int
    input_key: str
    input_sha256: str
    input_name: str
    source_profile: QualifiedInput
    created_at_ts: float
    queued_at_ts: float
    retention_remaining: timedelta


class _Heartbeat(threading.Thread):
    """Reports liveness and progress, and notices cancellation or a lost claim.

    A thread rather than a callback from the engine, so the job keeps
    heartbeating through steps that report nothing (output verification,
    uploading the result).
    """

    def watch(self, engine: EnhancementEngine) -> None:
        """Send cancellation to ``engine`` from now on (the job switched engines)."""
        self._engine = engine
        if self.cancel_requested or self.lost:
            engine.cancel()

    def __init__(self, runtime: Runtime, job_id: uuid.UUID, token: uuid.UUID, engine: EnhancementEngine) -> None:
        super().__init__(name="job-heartbeat", daemon=True)
        self._runtime = runtime
        self._job_id = job_id
        self._token = token
        self._engine = engine
        self._halt = threading.Event()  # not `_stop`: Thread uses that name
        self.lock = threading.Lock()
        self._paused = False
        self.progress: float | None = None
        self.cancel_requested = False
        self.lost = False

    def run(self) -> None:
        interval = self._runtime.settings.heartbeat_interval_seconds
        while not self._halt.wait(interval):
            self.beat()

    def beat(self) -> None:
        with self.lock:
            if self._paused or self._halt.is_set():
                return
            try:
                with session_scope(self._runtime.sessions) as session:
                    cancel = jobs.heartbeat(
                        session, self._job_id, self._token, self.progress,
                        lease_seconds=self._runtime.settings.stale_job_seconds,
                    )
            except jobs.ClaimLost:
                self.lost = True
                self._engine.cancel()
                self._halt.set()
                return
            except Exception:  # noqa: BLE001 - a missed beat must not kill the job
                logger.warning("heartbeat failed", extra={"job_id": str(self._job_id)}, exc_info=True)
                return
            if cancel and not self.cancel_requested:
                self.cancel_requested = True
                self._engine.cancel()

    def stop(self) -> None:
        self._halt.set()
        # Wait for an in-flight beat so it cannot overwrite a state change made after this returns.
        with self.lock:
            self._paused = True


class JobRunner:
    def __init__(self, runtime: Runtime, worker_id: str) -> None:
        self.rt = runtime
        self.worker_id = worker_id

    # --- public -------------------------------------------------------------

    def run(self, job_id: uuid.UUID, *, expected_attempt: int | None = None) -> str:
        rt, settings = self.rt, self.rt.settings
        gameplay = None
        with session_scope(rt.sessions) as session:
            candidate = session.get(EnhancementJob, job_id)
            if candidate is None or candidate.job_status is not JobStatus.QUEUED:
                return "skipped"
            source = conform.source_profile(
                candidate.input_asset.width, candidate.input_asset.height,
                engine=candidate.engine, factor=candidate.upscale_factor, target=candidate.target_height,
            )  # fmt: skip
            if candidate.engine == GAMEPLAY_ID:
                gameplay = GameplayEngine(settings.gameplay_worker_path)
        if gameplay is not None and not gameplay.select_ready_profile(source):
            # Keep the job queued without using an attempt. Maintenance resends
            # the delivery if capacity is freed or another eligible worker joins.
            return "waiting"

        with session_scope(rt.sessions) as session:
            token = jobs.claim_job(session, job_id, self.worker_id, expected_attempt=expected_attempt)
            if token is None:
                logger.info("job not claimable; skipping", extra={"job_id": str(job_id)})
                return "skipped"
            job = session.get(EnhancementJob, job_id, populate_existing=True)
            assert job is not None
            snapshot = _Snapshot(
                owner_id=job.owner_id,
                engine=job.engine,
                preset=job.preset,
                upscale_factor=job.upscale_factor,
                target_height=job.target_height,
                attempt_count=job.attempt_count,
                max_attempts=job.max_attempts,
                input_key=job.input_asset.storage_key,
                input_sha256=job.input_asset.sha256,
                input_name=job.input_asset.display_name,
                source_profile=source,
                created_at_ts=job.created_at.timestamp(),
                queued_at_ts=job.queued_at.timestamp(),
                retention_remaining=timedelta(hours=settings.asset_retention_hours),
            )

        claimed_at = time.time()
        started = time.monotonic()
        work_dir = settings.work_dir / "jobs" / f"{job_id.hex}-{token.hex[:8]}"
        stored_key: str | None = None
        heartbeat: _Heartbeat | None = None

        trace = {"job_id": str(job_id), "attempt": snapshot.attempt_count, "worker_id": self.worker_id}
        try:
            work_dir.mkdir(parents=True, exist_ok=True)
            try:
                engine = gameplay if gameplay is not None else create_engine(snapshot.engine, settings)
            except UnknownEngine as exc:
                raise ProcessingError("ENGINE_UNAVAILABLE", "That processing mode is not available.") from exc
            available = engine.availability()
            if not available.available:
                # Another worker may be able to run it; let the retry policy decide.
                raise ProcessingError(
                    "ENGINE_UNAVAILABLE",
                    available.reason or "That processing mode is not available.",
                    retryable=engine.info.requires_gpu is False,
                )

            heartbeat = _Heartbeat(rt, job_id, token, engine)
            heartbeat.start()

            def set_progress(fraction: float | None) -> None:
                heartbeat.progress = fraction

            def should_cancel() -> bool:
                if heartbeat.lost:
                    raise jobs.ClaimLost(str(job_id))
                return heartbeat.cancel_requested

            def enter_stage(status: JobStatus) -> None:
                # Under the heartbeat's lock, so a beat cannot write the previous
                # stage's progress onto the new stage.
                with heartbeat.lock:
                    heartbeat.progress = None
                    self._advance(job_id, token, status)

            # --- VALIDATING: fetch the input and re-check it on this machine.
            # The stored key's extension records the container sniffed at upload.
            kind = key_demuxer(snapshot.input_key)
            input_path = work_dir / f"input.{key_extension(snapshot.input_key)}"
            try:
                rt.storage.fetch_to(snapshot.input_key, input_path)
                logger.info("input staged", extra=trace)
            except ObjectNotFound as exc:
                raise ProcessingError("INPUT_UNAVAILABLE", "The uploaded video is no longer available.") from exc
            try:
                info = probe_video(
                    input_path, kind=kind, ffprobe_path=settings.ffprobe_path,
                    timeout_seconds=settings.ffprobe_timeout_seconds, scan_timing=True,
                )  # fmt: skip
            except ProbeError as exc:
                raise ProcessingError("INPUT_INVALID", "The uploaded video could not be read.") from exc
            try:
                validate_media(info, settings, kind=kind, engine=snapshot.engine)
            except ValidationFailure as exc:
                raise ProcessingError(exc.code, exc.message) from exc

            ctx = EngineContext(
                input_path=input_path,
                output_path=work_dir / "output.mp4",
                work_dir=work_dir,
                input_info=info,
                input_kind=kind,
                preset=snapshot.preset,
                upscale_factor=snapshot.upscale_factor,
                target_height=snapshot.target_height,
                ffmpeg_path=settings.ffmpeg_path,
                ffprobe_path=settings.ffprobe_path,
                ffmpeg_threads=settings.ffmpeg_threads,
                strip_metadata=settings.strip_metadata,
                deadline=started + settings.job_timeout_seconds,
                on_stage=enter_stage,
                on_progress=set_progress,
                should_cancel=should_cancel,
                input_sha256=snapshot.input_sha256,
            )

            # Anything not already in the engine's standard shape is converted once, here.
            plan = conform.plan_conform(
                info, kind=kind, engine=snapshot.engine,
                factor=snapshot.upscale_factor, target=snapshot.target_height,
            )  # fmt: skip
            if plan.needed:
                logger.info("conforming input", extra={**trace, "reasons": ",".join(plan.reasons)})
                mezzanine = work_dir / "conformed.mp4"
                conformed = conform.run_conform(engine, ctx, plan, mezzanine)
                ctx.input_path, ctx.input_info, ctx.input_kind = mezzanine, conformed, "mov"
                ctx.input_sha256 = None  # The engine hashes the file it actually reads.
                ctx.output_path = work_dir / "engine-output.mp4"
            engine.validate_input(ctx)
            ctx.check()

            # --- PROCESSING (and ENCODING, for engines that have it).
            enter_stage(JobStatus.PROCESSING)
            engine.prepare(ctx)
            process_started = time.monotonic()
            route = None
            try:
                engine.process(ctx)
            except ProcessingError as exc:
                if not (isinstance(engine, GameplayEngine) and exc.code == "GENUINE_60"):
                    raise
                # True 60 FPS has no frames to fill: clean it up and scale it at its own rate instead.
                # TODO(cloud-auto-filters, task_80b152af): use that session's per-video filter
                # strengths here once it lands; until then the fixed "balanced" recipe is used.
                logger.info("genuine 60 FPS source; filtering without interpolation", extra=trace)
                engine = FFmpegStandardEngine(settings.ffmpeg_path)
                heartbeat.watch(engine)
                ctx.preset = "balanced"
                route = "genuine-60-filtered"
                engine.process(ctx)
            process_seconds = time.monotonic() - process_started

            # --- FINALIZING: verify, then publish.
            enter_stage(JobStatus.FINALIZING)
            output = engine.finalize(ctx)
            if route:
                output = EngineOutput(path=output.path, info=output.info, metrics={**output.metrics, "route": route})
            if plan.needed:
                delivered = conform.finalize(
                    engine, ctx, plan, original=input_path, original_kind=kind, original_info=info,
                    destination=work_dir / "output.mp4",
                )  # fmt: skip
                output = EngineOutput(
                    path=work_dir / "output.mp4", info=delivered, metrics={**output.metrics, "conform": plan.describe()}
                )
            ctx.check()  # Last point at which a cancel request is honoured.

            digest = _sha256(output.path)
            key = new_storage_key(AssetKind.PROCESSED.value)
            rt.storage.put_file(key, output.path)
            stored_key = key
            logger.info("output staged", extra=trace)

            heartbeat.stop()
            now = utcnow()
            total_seconds = time.monotonic() - started
            asset = MediaAsset(
                id=uuid.uuid4(),
                owner_id=snapshot.owner_id,
                kind=AssetKind.PROCESSED.value,
                storage_backend=rt.storage.backend,
                storage_key=key,
                display_name=output_display_name(snapshot.input_name, snapshot.upscale_factor, snapshot.target_height),
                content_type="video/mp4",
                size_bytes=output.info.size_bytes,
                sha256=digest,
                duration_seconds=output.info.duration_seconds,
                width=output.info.width,
                height=output.info.height,
                frame_rate=output.info.frame_rate,
                video_codec=output.info.video_codec,
                audio_codec=output.info.audio.codec if output.info.audio else None,
                audio_channels=output.info.audio.channels if output.info.audio else None,
                audio_sample_rate=output.info.audio.sample_rate if output.info.audio else None,
                created_at=now,
                expires_at=now + snapshot.retention_remaining,
            )
            with session_scope(rt.sessions) as session:
                lock_owner(session, snapshot.owner_id)
                if not fits_storage_quota(session, snapshot.owner_id, asset.size_bytes, settings.max_owner_storage_bytes):
                    raise ProcessingError("STORAGE_QUOTA_EXCEEDED", "The output exceeds your storage allowance.")
                jobs.complete_job(
                    session,
                    job_id,
                    token,
                    asset,
                    lease_seconds=settings.stale_job_seconds,
                    event_data={
                        "engine": snapshot.engine,
                        "queue_wait_seconds": round(claimed_at - snapshot.queued_at_ts, 3),
                        "process_seconds": round(process_seconds, 3),
                        "attempt_seconds": round(total_seconds, 3),
                        "input_bytes": info.size_bytes,
                        "input_duration_seconds": round(info.duration_seconds, 3),
                        "output_bytes": output.info.size_bytes,
                        "output_width": output.info.width,
                        "output_height": output.info.height,
                        **output.metrics,
                    },
                )
            stored_key = None  # The database row owns the object now.
            return "completed"

        except (JobCancelled, jobs.CancelPending):
            if heartbeat is not None and heartbeat.lost:
                return self._lost(job_id)
            return self._finish_cancelled(job_id, token, heartbeat)
        except jobs.ClaimLost:
            return self._lost(job_id)
        except ProcessingError as error:
            return self._finish_failed(job_id, token, snapshot, error, heartbeat)
        except JobTimeoutException:
            error = ProcessingError("JOB_TIMEOUT", "Processing took too long and was stopped.")
            return self._finish_failed(job_id, token, snapshot, error, heartbeat)
        except StorageError as exc:
            error = ProcessingError(
                "STORAGE_UNAVAILABLE",
                "Storage was temporarily unavailable.",
                retryable=True,
                detail={"exception": type(exc).__name__},
            )
            return self._finish_failed(job_id, token, snapshot, error, heartbeat)
        except Exception as exc:  # noqa: BLE001 - every job must reach a recorded outcome
            if isinstance(exc, DBAPIError) and exc.connection_invalidated:
                stored_key = None  # A lost commit acknowledgement requires later orphan reconciliation.
            logger.exception("unexpected error while processing", extra={"job_id": str(job_id)})
            error = ProcessingError(
                "INTERNAL_ERROR",
                "Something went wrong while processing this video.",
                retryable=True,
                detail={"exception": type(exc).__name__},
            )
            return self._finish_failed(job_id, token, snapshot, error, heartbeat)
        finally:
            if heartbeat is not None:
                heartbeat.stop()
            if stored_key is not None:
                # Stored but never attached to the job: do not leave a private video behind.
                try:
                    rt.storage.delete(stored_key)
                except StorageError:
                    logger.warning("could not remove unattached output", extra={"job_id": str(job_id)})
            shutil.rmtree(work_dir, ignore_errors=True)

    # --- outcomes -----------------------------------------------------------

    def _advance(self, job_id: uuid.UUID, token: uuid.UUID, status: JobStatus) -> None:
        with session_scope(self.rt.sessions) as session:
            jobs.transition(session, job_id, status, claim_token=token, lease_seconds=self.rt.settings.stale_job_seconds)

    def _lost(self, job_id: uuid.UUID) -> str:
        logger.warning("claim lost; abandoning attempt", extra={"job_id": str(job_id), "worker_id": self.worker_id})
        return "lost"

    def _finish_cancelled(self, job_id: uuid.UUID, token: uuid.UUID, heartbeat: _Heartbeat | None) -> str:
        if heartbeat is not None:
            heartbeat.stop()
        try:
            with session_scope(self.rt.sessions) as session:
                jobs.transition(session, job_id, JobStatus.CANCELLED, claim_token=token, event_data={"by": "owner"},
                                lease_seconds=self.rt.settings.stale_job_seconds)
        except jobs.ClaimLost:
            return self._lost(job_id)
        return "cancelled"

    def _finish_failed(
        self,
        job_id: uuid.UUID,
        token: uuid.UUID,
        snapshot: _Snapshot,
        error: ProcessingError,
        heartbeat: _Heartbeat | None,
    ) -> str:
        if heartbeat is not None:
            heartbeat.stop()
        settings = self.rt.settings
        detail = {"error_code": error.code, "retryable": error.retryable}
        for key in ("reason", "exception", "returncode", "worker_code"):
            if key in error.detail:
                detail[key] = str(error.detail[key])[:160]
        try:
            if error.retryable and snapshot.attempt_count < snapshot.max_attempts:
                delay = settings.retry_backoff_seconds * snapshot.attempt_count
                with session_scope(self.rt.sessions) as session:
                    jobs.release_for_retry(session, job_id, token, event_data=detail, delay_seconds=delay,
                                           lease_seconds=settings.stale_job_seconds)
                try:
                    enqueue_job(
                        self.rt.redis,
                        settings,
                        job_id,
                        engine_id=snapshot.engine,
                        attempt_count=snapshot.attempt_count,
                        delay_seconds=delay,
                        source=snapshot.source_profile,
                    )
                except QueueUnavailable:
                    # The job is QUEUED in the database; maintenance re-sends it when Redis is back.
                    logger.warning("retry could not be queued yet", extra={"job_id": str(job_id)})
                return "retry"

            with session_scope(self.rt.sessions) as session:
                jobs.fail_job(
                    session,
                    job_id,
                    code=error.code,
                    message=error.message,
                    retryable=error.retryable,
                    lease_seconds=settings.stale_job_seconds,
                    claim_token=token,
                    event_data=detail,
                )
            return "failed"
        except jobs.CancelPending:
            return self._finish_cancelled(job_id, token, heartbeat)
        except jobs.ClaimLost:
            return self._lost(job_id)


def _sha256(path: Path) -> str:
    with open(path, "rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()
