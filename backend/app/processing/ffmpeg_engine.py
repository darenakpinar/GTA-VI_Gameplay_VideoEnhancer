"""Standard Enhancement: conventional FFmpeg filtering. Not AI.

One FFmpeg pass per job:

    decode -> hqdn3d (noise reduction) -> Lanczos 2x scale -> [unsharp] -> libx264

It runs on any CPU, including Apple Silicon, with no GPU and no model. It is
labelled as conventional processing everywhere it is shown, and its result
should be described as "denoised and resampled", never as restored by AI:
scaling filters interpolate existing pixels, they do not recover detail.

Because filtering and encoding happen in the same pass, this engine has no
separate ENCODING stage and does not report one.
"""

from __future__ import annotations

import shutil
from dataclasses import dataclass

from app.db.models import JobStatus

from .base import (
    Availability,
    EngineContext,
    EngineInfo,
    EngineOutput,
    EnhancementEngine,
    PresetSpec,
    ProcessingError,
    StageSpec,
)
from .ffmpeg_runner import progress_args, run_ffmpeg
from .probe import safe_input_args
from .verify import verify_output

#: Audio codecs the MP4 muxer can carry unchanged. Anything else is re-encoded to AAC.
COPYABLE_AUDIO = frozenset({"aac", "mp3", "ac3", "eac3", "alac"})

X264_PRESET = "medium"
X264_CRF = "18"


@dataclass(frozen=True)
class FilterRecipe:
    #: hqdn3d=luma_spatial:chroma_spatial:luma_temporal:chroma_temporal
    denoise: str
    #: unsharp parameters applied after scaling, or None for no sharpening.
    sharpen: str | None


RECIPES: dict[str, FilterRecipe] = {
    "balanced": FilterRecipe(denoise="hqdn3d=2:1.5:3:2.25", sharpen="unsharp=5:5:0.4:5:5:0.0"),
    "detail": FilterRecipe(denoise="hqdn3d=1:0.75:2:1.5", sharpen="unsharp=5:5:0.8:5:5:0.0"),
    "denoise": FilterRecipe(denoise="hqdn3d=4:3:6:4.5", sharpen=None),
}

INFO = EngineInfo(
    id="standard",
    label="Standard Enhancement",
    kind="conventional",
    technology="FFmpeg",
    description=(
        "Conventional video processing with FFmpeg: hqdn3d noise reduction, Lanczos 2× scaling "
        "and H.264 encoding. No AI model is used, so it cannot recover detail that is not in the source."
    ),
    presets=(
        PresetSpec("balanced", "Balanced", "Moderate noise reduction, Lanczos 2× scaling, light sharpening."),
        PresetSpec("detail", "Detail", "Light noise reduction, Lanczos 2× scaling, stronger sharpening."),
        PresetSpec("denoise", "Noise reduction", "Strong noise reduction, Lanczos 2× scaling, no sharpening."),
    ),
    upscale_factors=(2,),
)

STAGES = (
    StageSpec(JobStatus.VALIDATING, "Validating input", "Re-checking the stored file with FFprobe."),
    StageSpec(
        JobStatus.PROCESSING,
        "Filtering and encoding",
        "Noise reduction, Lanczos 2× scaling and H.264 encoding in one FFmpeg pass.",
        measurable=True,
    ),
    StageSpec(
        JobStatus.FINALIZING,
        "Verifying output",
        "Checking resolution, duration and audio, decoding every frame, then storing the file.",
    ),
)


def build_filter_chain(preset: str, width: int, height: int) -> str:
    recipe = RECIPES[preset]
    filters = [
        recipe.denoise,
        # accurate_rnd + full_chroma_int trade a little speed for cleaner chroma.
        f"scale={width}:{height}:flags=lanczos+accurate_rnd+full_chroma_int",
    ]
    if recipe.sharpen:
        filters.append(recipe.sharpen)
    # Square pixels and the pixel format every player supports.
    filters += ["setsar=1", "format=yuv420p"]
    return ",".join(filters)


def build_command(ctx: EngineContext) -> list[str]:
    source = ctx.input_info
    command = [
        ctx.ffmpeg_path, "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
        *safe_input_args(ctx.input_kind), "-i", str(ctx.input_path),
        # First video stream and, if present, the first audio stream. Nothing else.
        "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", build_filter_chain(ctx.preset, ctx.output_width, ctx.output_height),
        "-c:v", "libx264", "-preset", X264_PRESET, "-crf", X264_CRF,
    ]  # fmt: skip
    if ctx.ffmpeg_threads > 0:
        command += ["-threads", str(ctx.ffmpeg_threads)]

    if source.audio is not None:
        if source.audio.codec in COPYABLE_AUDIO:
            command += ["-c:a", "copy"]  # Bit-exact original audio.
        else:
            command += ["-c:a", "aac", "-b:a", "192k"]

    if ctx.strip_metadata:
        command += ["-map_metadata", "-1", "-map_chapters", "-1"]

    command += [
        # Index at the front so playback can start before the file is fully downloaded.
        "-movflags", "+faststart",
        *progress_args(),
        "-f", "mp4", str(ctx.output_path),
    ]  # fmt: skip
    return command


class FFmpegStandardEngine(EnhancementEngine):
    info = INFO
    stages = STAGES

    def __init__(self, ffmpeg_path: str = "ffmpeg") -> None:
        super().__init__()
        self._ffmpeg_path = ffmpeg_path

    def availability(self) -> Availability:
        if shutil.which(self._ffmpeg_path) is None:
            return Availability(False, "FFmpeg is not installed on this worker.")
        return Availability(True)

    def validate_input(self, ctx: EngineContext) -> None:
        super().validate_input(ctx)
        if ctx.preset not in RECIPES:
            raise ProcessingError("UNSUPPORTED_PRESET", "That enhancement preset is not available.")

    def process(self, ctx: EngineContext) -> None:
        run_ffmpeg(
            self,
            ctx,
            build_command(ctx),
            duration_seconds=ctx.input_info.duration_seconds,
            stderr_path=ctx.work_dir / "ffmpeg.stderr.log",
        )

    def finalize(self, ctx: EngineContext) -> EngineOutput:
        info = verify_output(ctx)
        audio = ctx.input_info.audio
        return EngineOutput(
            path=ctx.output_path,
            info=info,
            metrics={
                "filters": build_filter_chain(ctx.preset, ctx.output_width, ctx.output_height),
                "audio": None if audio is None else ("copied" if audio.codec in COPYABLE_AUDIO else "re-encoded to AAC"),
            },
        )
