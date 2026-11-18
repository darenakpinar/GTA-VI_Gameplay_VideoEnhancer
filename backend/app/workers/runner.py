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

from app.core.security import output_display_name
from app.db.base import utcnow
from app.db.models import AssetKind, EnhancementJob, JobStatus, MediaAsset
from app.db.session import session_scope
from app.processing.base import EngineContext, EnhancementEngine, JobCancelled, ProcessingError
from app.processing.probe import ProbeError, probe_video
from app.processing.registry import UnknownEngine, create_engine
from app.services import jobs
from app.services.queue import QueueUnavailable, enqueue_job
from app.services.storage import ObjectNotFound, StorageError, new_storage_key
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
    attempt_count: int
    max_attempts: int
    input_key: str
    input_name: str
    created_at_ts: float
    queued_at_ts: float
    retention_remaining: timedelta


class _Heartbeat(threading.Thread):
    """Reports liveness and progress, and notices cancellation or a lost claim.

    A thread rather than a callback from the engine, so the job keeps
    heartbeating through steps that report nothing (output verification,
    uploading the result).
    """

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
                    cancel = jobs.heartbeat(session, self._job_id, self._token, self.progress)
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

    def run(self, job_id: uuid.UUID) -> str:
        rt, settings = self.rt, self.rt.settings

        with session_scope(rt.sessions) as session:
            token = jobs.claim_job(session, job_id, self.worker_id)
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
                attempt_count=job.attempt_count,
                max_attempts=job.max_attempts,
                input_key=job.input_asset.storage_key,
                input_name=job.input_asset.display_name,
                created_at_ts=job.created_at.timestamp(),
                queued_at_ts=job.queued_at.timestamp(),
                retention_remaining=timedelta(hours=settings.asset_retention_hours),
            )

        claimed_at = time.time()
        started = time.monotonic()
        work_dir = settings.work_dir / "jobs" / f"{job_id.hex}-{token.hex[:8]}"
        work_dir.mkdir(parents=True, exist_ok=True)
        stored_key: str | None = None
        heartbeat: _Heartbeat | None = None

        try:
            try:
                engine = create_engine(snapshot.engine, settings)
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
            input_path = work_dir / "input.mp4"
            try:
                rt.storage.fetch_to(snapshot.input_key, input_path)
            except ObjectNotFound as exc:
                raise ProcessingError("INPUT_UNAVAILABLE", "The uploaded video is no longer available.") from exc
            try:
                info = probe_video(
                    input_path, ffprobe_path=settings.ffprobe_path, timeout_seconds=settings.ffprobe_timeout_seconds
                )
            except ProbeError as exc:
                raise ProcessingError("INPUT_INVALID", "The uploaded video could not be read.") from exc
            try:
                validate_media(info, settings)
            except ValidationFailure as exc:
                raise ProcessingError(exc.code, exc.message) from exc

            ctx = EngineContext(
                input_path=input_path,
                output_path=work_dir / "output.mp4",
                work_dir=work_dir,
                input_info=info,
                preset=snapshot.preset,
                upscale_factor=snapshot.upscale_factor,
                ffmpeg_path=settings.ffmpeg_path,
                ffprobe_path=settings.ffprobe_path,
                ffmpeg_threads=settings.ffmpeg_threads,
                strip_metadata=settings.strip_metadata,
                deadline=started + settings.job_timeout_seconds,
                on_stage=enter_stage,
                on_progress=set_progress,
                should_cancel=should_cancel,
            )
            engine.validate_input(ctx)
            ctx.check()

            # --- PROCESSING (and ENCODING, for engines that have it).
            enter_stage(JobStatus.PROCESSING)
            engine.prepare(ctx)
            process_started = time.monotonic()
            engine.process(ctx)
            process_seconds = time.monotonic() - process_started

            # --- FINALIZING: verify, then publish.
            enter_stage(JobStatus.FINALIZING)
            output = engine.finalize(ctx)
            ctx.check()  # Last point at which a cancel request is honoured.

            digest = _sha256(output.path)
            key = new_storage_key(AssetKind.PROCESSED.value)
            rt.storage.put_file(key, output.path)
            stored_key = key

            heartbeat.stop()
            now = utcnow()
            total_seconds = time.monotonic() - started
            asset = MediaAsset(
                id=uuid.uuid4(),
                owner_id=snapshot.owner_id,
                kind=AssetKind.PROCESSED.value,
                storage_backend=rt.storage.backend,
                storage_key=key,
                display_name=output_display_name(snapshot.input_name, snapshot.upscale_factor),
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
                jobs.complete_job(
                    session,
                    job_id,
                    token,
                    asset,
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
                    now=now,
                )
            stored_key = None  # The database row owns the object now.
            return "completed"

        except JobCancelled:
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
            jobs.transition(session, job_id, status, claim_token=token)

    def _lost(self, job_id: uuid.UUID) -> str:
        logger.warning("claim lost; abandoning attempt", extra={"job_id": str(job_id), "worker_id": self.worker_id})
        return "lost"

    def _finish_cancelled(self, job_id: uuid.UUID, token: uuid.UUID, heartbeat: _Heartbeat | None) -> str:
        if heartbeat is not None:
            heartbeat.stop()
        try:
            with session_scope(self.rt.sessions) as session:
                jobs.transition(session, job_id, JobStatus.CANCELLED, claim_token=token, event_data={"by": "owner"})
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
        detail = {"error_code": error.code, **error.detail}
        try:
            if error.retryable and snapshot.attempt_count < snapshot.max_attempts:
                with session_scope(self.rt.sessions) as session:
                    jobs.release_for_retry(session, job_id, token, event_data=detail)
                try:
                    enqueue_job(
                        self.rt.redis,
                        settings,
                        job_id,
                        engine_id=snapshot.engine,
                        attempt_count=snapshot.attempt_count,
                        delay_seconds=settings.retry_backoff_seconds * snapshot.attempt_count,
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
                    claim_token=token,
                    event_data=detail,
                )
            return "failed"
        except jobs.ClaimLost:
            return self._lost(job_id)


def _sha256(path: Path) -> str:
    with open(path, "rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()
