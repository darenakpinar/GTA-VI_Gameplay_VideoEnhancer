"""Request and response bodies for ``/api/v1``.

JSON uses camelCase to match the TypeScript client. Only what a browser needs
is exposed: no storage keys, worker names, claim tokens, queue ids or internal
error detail ever appear in these models.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)


class AudioOut(ApiModel):
    codec: str
    channels: int | None
    sample_rate: int | None


class UploadOut(ApiModel):
    id: uuid.UUID
    filename: str
    size_bytes: int
    duration_seconds: float
    width: int
    height: int
    frame_rate: float | None
    video_codec: str
    audio: AudioOut | None
    created_at: datetime
    #: When the stored file will be deleted.
    expires_at: datetime
    #: False once the file has been deleted; the metadata remains for history.
    available: bool
    #: Short-lived signed URL of the original, for preview. Null when unavailable.
    content_url: str | None


class JobCreate(ApiModel):
    upload_id: uuid.UUID
    preset: str = Field(default="balanced", min_length=1, max_length=32, pattern=r"^[a-z0-9_-]+$")
    upscale_factor: int | None = Field(default=None, strict=True, ge=1, le=4)
    target_height: Literal[1440, 2160] | None = None
    #: Processing mode. "standard" is conventional FFmpeg processing.
    mode: str = Field(default="standard", min_length=1, max_length=32, pattern=r"^[a-z0-9_-]+$")

    @field_validator("target_height", mode="before")
    @classmethod
    def check_target_height(cls, value: object) -> object:
        if value is not None and (type(value) is not int or value not in (1440, 2160)):
            raise ValueError("targetHeight must be 1440 or 2160")
        return value

    @property
    def requested_scale(self) -> int:
        return self.upscale_factor if self.upscale_factor is not None else (1 if self.target_height else 2)


class ProcessingModeOut(ApiModel):
    id: str
    label: str
    #: "conventional" (filters) or "ai" (a neural model). Shown to users as-is.
    kind: Literal["conventional", "ai"]
    technology: str
    description: str


class StageOut(ApiModel):
    status: str
    label: str
    description: str
    #: Whether a measured percentage is reported during this stage.
    measurable: bool


class PresetOut(ApiModel):
    id: str
    label: str
    detail: str


class QualifiedInputOut(ApiModel):
    width: int
    height: int
    upscale_factor: int
    target_height: int = 0


class EngineOut(ProcessingModeOut):
    presets: list[PresetOut]
    upscale_factors: list[int]
    pipeline: list[StageOut]
    available: bool
    unavailable_reason: str | None
    qualified_inputs: list[QualifiedInputOut] | None = None


class DimensionsOut(ApiModel):
    width: int
    height: int


class OutputOut(ApiModel):
    filename: str
    size_bytes: int
    duration_seconds: float
    width: int
    height: int
    frame_rate: float | None
    video_codec: str
    audio: AudioOut | None
    created_at: datetime
    expires_at: datetime
    available: bool
    #: Signed URLs. Null once the file has been deleted.
    preview_url: str | None
    download_url: str | None


class JobErrorOut(ApiModel):
    code: str
    message: str
    retryable: bool


class JobOut(ApiModel):
    id: uuid.UUID
    upload_id: uuid.UUID
    status: Literal[
        "QUEUED", "VALIDATING", "PROCESSING", "ENCODING", "FINALIZING", "COMPLETED", "FAILED", "CANCELLED"
    ]
    #: Measured fraction (0-1) of the current stage, or null when it cannot be measured.
    progress: float | None
    cancel_requested: bool
    #: For FAILED and CANCELLED jobs: the status the job was in when it stopped.
    stopped_at: str | None
    preset: str
    upscale_factor: int
    target_height: Literal[1440, 2160] | None = None
    processing_mode: ProcessingModeOut
    #: The stages this job's engine really performs, in order.
    pipeline: list[StageOut]
    input: UploadOut
    planned_output: DimensionsOut
    #: Present only when processing succeeded and the output passed verification.
    output: OutputOut | None
    error: JobErrorOut | None
    retry_count: int
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None
    updated_at: datetime
    queue_wait_seconds: float | None
    processing_seconds: float | None


class WorkerOut(ApiModel):
    engines: list[str]
    gpus: list[str]
    platform: str


class HealthOut(ApiModel):
    status: Literal["ok", "degraded", "unavailable"]
    version: str
    checks: dict[str, Literal["ok", "error"]]
    queue_depth: int | None
    workers_online: int
    workers: list[WorkerOut]


class LabStatusOut(ApiModel):
    workers_online: int | None
    engines: list[str] | None
