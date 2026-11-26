"""Database rows -> API models, including signed media URLs."""

from __future__ import annotations

import uuid

from app.core.config import Settings
from app.core.security import media_url_expiry, sign_media
from app.db.models import TERMINAL_STATUSES, EnhancementJob, JobStatus, MediaAsset
from app.processing.base import EnhancementEngine, QualifiedInput, StageSpec
from app.schemas.api import (
    AudioOut,
    DimensionsOut,
    EngineOut,
    JobErrorOut,
    JobOut,
    OutputOut,
    PresetOut,
    ProcessingModeOut,
    StageOut,
    UploadOut,
)


def _signed(settings: Settings, path: str, asset_id: uuid.UUID, **params: str) -> str:
    expires = media_url_expiry(settings.media_url_ttl_seconds)
    query = "&".join([f"exp={expires}", f"sig={sign_media(settings.secret_key, asset_id, expires)}", *(f"{k}={v}" for k, v in params.items())])
    return f"{settings.public_api_url.rstrip('/')}/api/v1{path}?{query}"


def _audio(asset: MediaAsset) -> AudioOut | None:
    if asset.audio_codec is None:
        return None
    return AudioOut(codec=asset.audio_codec, channels=asset.audio_channels, sample_rate=asset.audio_sample_rate)


def upload_out(asset: MediaAsset, settings: Settings) -> UploadOut:
    available = asset.is_available
    return UploadOut(
        id=asset.id,
        filename=asset.display_name,
        size_bytes=asset.size_bytes,
        duration_seconds=asset.duration_seconds,
        width=asset.width,
        height=asset.height,
        frame_rate=asset.frame_rate,
        video_codec=asset.video_codec,
        audio=_audio(asset),
        created_at=asset.created_at,
        expires_at=asset.expires_at,
        available=available,
        content_url=_signed(settings, f"/uploads/{asset.id}/content", asset.id) if available else None,
    )


def _stage(stage: StageSpec) -> StageOut:
    return StageOut(
        status=stage.status.value, label=stage.label, description=stage.description, measurable=stage.measurable
    )


def mode_out(engine: EnhancementEngine) -> ProcessingModeOut:
    info = engine.info
    return ProcessingModeOut(
        id=info.id, label=info.label, kind=info.kind, technology=info.technology, description=info.description
    )


def engine_out(engine: EnhancementEngine, *, available: bool, reason: str | None) -> EngineOut:
    info = engine.info
    return EngineOut(
        **mode_out(engine).model_dump(),
        presets=[PresetOut(id=preset.id, label=preset.label, detail=preset.detail) for preset in info.presets],
        upscale_factors=list(info.upscale_factors),
        pipeline=[_stage(stage) for stage in engine.stages],
        available=available,
        unavailable_reason=None if available else reason,
    )


def job_out(
    job: EnhancementJob,
    settings: Settings,
    engines: dict[str, EnhancementEngine],
    stopped_at: JobStatus | None = None,
) -> JobOut:
    status = job.job_status
    engine = engines[job.engine]
    source = job.input_asset
    width, height = QualifiedInput(source.width, source.height, job.upscale_factor, job.target_height).output_size

    output: OutputOut | None = None
    produced = job.output_asset
    if status is JobStatus.COMPLETED and produced is not None:
        available = produced.is_available
        path = f"/jobs/{job.id}/download"
        output = OutputOut(
            filename=produced.display_name,
            size_bytes=produced.size_bytes,
            duration_seconds=produced.duration_seconds,
            width=produced.width,
            height=produced.height,
            frame_rate=produced.frame_rate,
            video_codec=produced.video_codec,
            audio=_audio(produced),
            created_at=produced.created_at,
            expires_at=produced.expires_at,
            available=available,
            preview_url=_signed(settings, path, produced.id, disposition="inline") if available else None,
            download_url=_signed(settings, path, produced.id) if available else None,
        )

    error: JobErrorOut | None = None
    if status is JobStatus.FAILED:
        error = JobErrorOut(
            code=job.error_code or "PROCESSING_FAILED",
            message=job.error_message or "Processing failed.",
            retryable=bool(job.error_retryable),
        )

    queue_wait = (job.started_at - job.created_at).total_seconds() if job.started_at else None
    processing = (
        (job.finished_at - job.started_at).total_seconds() if job.started_at and job.finished_at else None
    )

    return JobOut(
        id=job.id,
        upload_id=job.input_asset_id,
        status=status.value,
        progress=job.progress,
        cancel_requested=job.cancel_requested_at is not None and status not in TERMINAL_STATUSES,
        stopped_at=stopped_at.value if stopped_at else None,
        preset=job.preset,
        upscale_factor=job.upscale_factor,
        target_height=job.target_height or None,
        processing_mode=mode_out(engine),
        pipeline=[_stage(stage) for stage in engine.stages],
        input=upload_out(source, settings),
        planned_output=DimensionsOut(width=width, height=height),
        output=output,
        error=error,
        retry_count=max(0, job.attempt_count - 1),
        created_at=job.created_at,
        started_at=job.started_at,
        completed_at=job.finished_at,
        updated_at=job.updated_at,
        queue_wait_seconds=queue_wait,
        processing_seconds=processing,
    )
