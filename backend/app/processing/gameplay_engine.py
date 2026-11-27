"""Run the native RIFE worker for a verified gameplay profile."""

from __future__ import annotations

import hashlib
import json
import math
import shutil
import subprocess
from dataclasses import dataclass

from app.db.models import JobStatus

from .base import (
    Availability,
    EngineContext,
    EngineInfo,
    EngineOutput,
    EnhancementEngine,
    JobCancelled,
    PresetSpec,
    ProcessingError,
    QualifiedInput,
    StageSpec,
)
from .ffmpeg_runner import stderr_tail, stop_process
from .verify import verify_output

GAMEPLAY_ID = "gameplay"
GAMEPLAY_INPUTS = (
    QualifiedInput(1280, 720, 1),
    QualifiedInput(1280, 720, 2),
    QualifiedInput(1280, 720, 1, 2160),
    QualifiedInput(1920, 1080, 1),
    QualifiedInput(1920, 1080, 1, 1440),
    QualifiedInput(1920, 1080, 1, 2160),
    QualifiedInput(2560, 1440, 1),
    QualifiedInput(3840, 2160, 1),
)
UNAVAILABLE = "No qualified NVIDIA worker for GTA 6 gameplay is online."
PREFERRED_MODELS = ("rife425-trt-fp16", "rife425-mixed", "rife425-fp32")
INPUT_ERRORS = {
    "GENUINE_60": "This clip already contains unique frames at 60 FPS.",
    "MIXED_CADENCE": "The clip mixes repeated and unique 60 FPS frames. Use a constant 30 FPS capture.",
    "UNCERTAIN_CADENCE": "The clip does not show a consistent repeated-frame pattern.",
    "VARIABLE_FRAME_RATE": "Use a constant-frame-rate gameplay capture.",
    "UNSUPPORTED_HDR": "Use an SDR gameplay capture.",
    "UNSUPPORTED_RATE": "Use a 30 or 29.97 FPS capture, or a 60 FPS capture with repeated frames.",
    "UNSUPPORTED_FRAME_RATE": "Use a 30 or 29.97 FPS capture, or a 60 FPS capture with repeated frames.",
    "UNSUPPORTED_PIXEL_FORMAT": "Use an 8-bit SDR gameplay capture.",
    # Conform removes the causes of these before the native worker runs. They are
    # listed so that, if one still happens, the user sees the reason, not a generic failure.
    "UNSUPPORTED_INTERLACED": "This clip is interlaced and could not be converted for gameplay rendering.",
    "UNSUPPORTED_COLOR_MATRIX": "This clip uses a colour format the gameplay renderer cannot read.",
    "VARIABLE_COLOR": "The clip changes colour format part-way through. Export it again as one continuous clip.",
    "VARIABLE_GEOMETRY": "The clip changes resolution part-way through. Export it again at one size.",
    "MISSING_PTS": "Some frames in this clip have no timestamps. Export it again and retry.",
    "NVDEC_NV12_REQUIRED": "The GPU decoder could not read this clip as 8-bit 4:2:0 video.",
    "UNSUPPORTED_VIDEO_LAYOUT": "Use a clip with one video track and no rotation.",
    "UNSUPPORTED_CONTAINER": "The gameplay renderer reads MP4 or MOV files only.",
}
TEMPORARY_ERRORS = {"INSUFFICIENT_FREE_VRAM", "GPU_OUT_OF_MEMORY", "UNQUALIFIED_GPU_PROFILE", "CUDA_UNAVAILABLE"}


def gameplay_input(width: int, height: int, factor: int, target: int = 0) -> QualifiedInput:
    if (width, height, factor, target) == (1280, 720, 1, 1440):
        return QualifiedInput(width, height, 2)
    return QualifiedInput(width, height, factor, target)


@dataclass(frozen=True)
class _Profile:
    source: QualifiedInput
    inference: str
    model_sha256: str
    encoder_qp: int
    required_mib: int


class GameplayEngine(EnhancementEngine):
    info = EngineInfo(
        id=GAMEPLAY_ID,
        label="GTA 6 Gameplay",
        kind="ai",
        technology="AI frame interpolation",
        description="Use AI interpolation for a 60 FPS export. Keep the source resolution or upscale to 1440p or 4K.",
        presets=(PresetSpec("balanced", "Gameplay", "60 FPS motion with optional 1440p or 4K upscaling."),),
        upscale_factors=(1, 2),
        requires_gpu=True,
    )
    stages = (
        StageSpec(JobStatus.VALIDATING, "Checking capture", "Checking the source video and export settings."),
        StageSpec(JobStatus.PROCESSING, "Enhancing gameplay", "Checking cadence, filling frames, and encoding the export."),
        StageSpec(JobStatus.FINALIZING, "Verifying export", "Checking the finished video before storing it."),
    )

    def __init__(self, worker_path: str | None) -> None:
        super().__init__()
        self.worker_path = worker_path
        self.profile: _Profile | None = None
        self.report: dict = {}

    def _capabilities(self) -> tuple[list[_Profile], int]:
        if not self.worker_path or not shutil.which(self.worker_path):
            return [], 0
        try:
            result = subprocess.run(
                [self.worker_path, "capabilities"], check=True, capture_output=True, text=True, timeout=15
            )
            data = json.loads(result.stdout)
            if not data["available"]:
                return [], 0
            profiles = []
            for raw in data["qualified_profiles"]:
                width, height = raw["size"]
                source = gameplay_input(width, height, raw.get("upscale_factor", 1), raw.get("target_height", 0))
                inference = raw["inference"]
                if source not in GAMEPLAY_INPUTS or inference not in PREFERRED_MODELS:
                    continue
                profiles.append(_Profile(
                    source, inference, raw["model_sha256"], raw["encoder_qp"],
                    math.ceil(raw["peak_above_idle_mib"] * 1.1),
                ))
            return profiles, data["gpu"]["free_mib"]
        except (OSError, subprocess.SubprocessError, KeyError, TypeError, ValueError):
            return [], 0

    def qualified_inputs(self) -> list[QualifiedInput]:
        profiles, _ = self._capabilities()
        return sorted({profile.source for profile in profiles})

    def availability(self) -> Availability:
        if self.profile or self.qualified_inputs():
            return Availability(True)
        return Availability(False, UNAVAILABLE)

    def select_ready_profile(self, source: QualifiedInput) -> bool:
        profiles, free = self._capabilities()
        matching = [profile for profile in profiles if profile.source == source and free >= profile.required_mib]
        self.profile = min(
            matching,
            key=lambda profile: (
                PREFERRED_MODELS.index(profile.inference), abs(profile.encoder_qp - 18), profile.model_sha256,
            ),
            default=None,
        )
        return self.profile is not None

    def validate_input(self, ctx: EngineContext) -> None:
        super().validate_input(ctx)
        source = ctx.input_info
        if ctx.input_kind != "mov":
            raise ProcessingError("UNSUPPORTED_CONTAINER", INPUT_ERRORS["UNSUPPORTED_CONTAINER"])
        if source.rotation or gameplay_input(source.width, source.height, ctx.upscale_factor, ctx.target_height) not in GAMEPLAY_INPUTS:
            raise ProcessingError("UNSUPPORTED_GEOMETRY", "Use a supported landscape capture. 1440p and 4K upscaling require 720p or 1080p input.")
        if source.video_codec not in ("h264", "hevc"):
            raise ProcessingError("UNSUPPORTED_CODEC", "Use an H.264 or HEVC gameplay capture.")

    def process(self, ctx: EngineContext) -> None:
        profile = self.profile
        if profile is None or not self.worker_path:
            raise ProcessingError("ENGINE_UNAVAILABLE", UNAVAILABLE, retryable=True)
        source = ctx.input_sha256
        if source is None:
            with ctx.input_path.open("rb") as handle:
                source = hashlib.file_digest(handle, "sha256").hexdigest()
        spec = ctx.work_dir / "gameplay.json"
        spec.write_text(json.dumps({
            "version": 1,
            "source": str(ctx.input_path.resolve()),
            "source_sha256": source,
            # Conform always hands the native worker an MP4 (the C++ reader forces the mov demuxer).
            "source_container": ctx.input_kind,
            "destination": str(ctx.output_path.resolve()),
            "profile": profile.inference,
            "model_sha256": profile.model_sha256,
            "encoder_qp": profile.encoder_qp,
            "upscale_factor": ctx.upscale_factor,
            "target_height": ctx.target_height,
        }))
        stdout = ctx.work_dir / "gameplay-report.json"
        stderr = ctx.work_dir / "gameplay-stderr.log"
        try:
            with stdout.open("wb") as out, stderr.open("wb") as err:
                process = subprocess.Popen([self.worker_path, "run", str(spec)], stdin=subprocess.DEVNULL, stdout=out, stderr=err)
        except OSError as exc:
            raise ProcessingError("ENGINE_UNAVAILABLE", UNAVAILABLE, retryable=True) from exc

        self._track(process)
        try:
            while process.poll() is None:
                if self.cancel_requested:
                    raise JobCancelled()
                ctx.check()
                try:
                    process.wait(timeout=0.25)
                except subprocess.TimeoutExpired:
                    continue
        finally:
            stop_process(process)
            self._untrack(process)
        ctx.check()
        if self.cancel_requested:
            raise JobCancelled()

        try:
            report = json.loads(stdout.read_text())
        except (OSError, ValueError):
            report = {}
        if process.returncode or report.get("status") != "completed":
            code = report.get("error_code", "PROCESSING_FAILED")
            transient = code in TEMPORARY_ERRORS
            raise ProcessingError(
                code if transient or code in INPUT_ERRORS else "PROCESSING_FAILED",
                INPUT_ERRORS.get(code, "The gameplay render could not be completed."),
                retryable=transient or process.returncode < 0,
                detail={"worker_error": report.get("error", stderr_tail(stderr)), "worker_code": code},
            )
        self.report = report

    def finalize(self, ctx: EngineContext) -> EngineOutput:
        # The native worker has already verified every frame and audio timeline.
        info = verify_output(ctx, check_decode=False)
        if not info.frame_rate or not any(abs(info.frame_rate - rate) < 0.005 for rate in (60, 60000 / 1001)):
            raise ProcessingError("OUTPUT_VERIFICATION_FAILED", "The gameplay export did not have the requested frame rate.")
        metrics = {
            key: self.report[key] for key in (
                "gpu", "model", "stages", "peak_device_used_mib_sampled", "reserved_gpu_seconds",
                "hourly_rate", "gpu_cost_per_delivered_minute",
            ) if key in self.report
        }
        return EngineOutput(path=ctx.output_path, info=info, metrics={"interpolation": metrics})
