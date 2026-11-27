"""AI restoration: the adapter a real GPU model plugs into.

No model ships in this phase, and this module does not pretend otherwise:

* ``AIEnhancementEngine`` with no backend reports itself unavailable, the API
  refuses jobs for it, and no code path returns an untouched video as if
  inference had run.
* There is deliberately no placeholder or "passthrough" backend in the
  application. The only backend in the repository lives in the test suite, is
  named as a test double, and exists to exercise the frame pipeline below.

What *is* implemented and tested is everything around the model: decoding to
frames, chunked hand-off to a backend, encoding the frames it returns, and
re-attaching the original audio. Connecting a model means implementing
:class:`InferenceBackend` (about one screen of PyTorch) and pointing
``FORGE_AI_BACKEND`` at it. See ``docs/GPU_INTEGRATION.md``.

Pipeline::

    PROCESSING  decode (FFmpeg) -> RGB frames -> backend.enhance() -> lossless intermediate
    ENCODING    intermediate + original audio -> H.264 MP4
    FINALIZING  the same verification every engine's output must pass

The lossless intermediate keeps inference and delivery encoding separate, so
an encode failure does not throw away minutes of GPU work, and both stages
report progress that is actually measured.
"""

from __future__ import annotations

import importlib
import subprocess
from abc import ABC, abstractmethod
from dataclasses import dataclass
from fractions import Fraction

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
    StageSpec,
    even,
)
from .ffmpeg_engine import COPYABLE_AUDIO, X264_CRF, X264_PRESET
from .ffmpeg_runner import progress_args, run_ffmpeg, stderr_tail, stop_process
from .probe import safe_input_args
from .verify import verify_output

NOT_CONNECTED = (
    "AI restoration needs a GPU worker with a restoration model loaded. "
    "None is connected yet, so only Standard Enhancement is available."
)


@dataclass(frozen=True)
class FrameChunk:
    """Consecutive frames in display order, packed RGB24 (``width * height * 3`` bytes each)."""

    width: int
    height: int
    frames: list[bytes]


class InferenceBackend(ABC):
    """A restoration model. Implementations run real inference or raise.

    A backend must never return its input unchanged to "succeed": if the
    model cannot run, ``availability`` returns False or ``enhance`` raises.
    """

    #: Human-readable model name and version, shown to users with the result.
    model_name: str
    #: The model's native output scale.
    scale: int
    #: VRAM the model needs at the largest supported input, for dispatch.
    min_vram_mb: int
    #: Frames per ``enhance`` call. Temporal models want a window; image models can use 1.
    chunk_size: int = 1

    @abstractmethod
    def availability(self) -> Availability:
        """Can inference run in this process right now (device present, weights found)?"""

    @abstractmethod
    def load(self) -> None:
        """Load weights onto the device. Called once per job, before the first chunk."""

    @abstractmethod
    def enhance(self, chunk: FrameChunk) -> list[bytes]:
        """Return one RGB24 frame of ``(width*scale) x (height*scale)`` per input frame."""

    def unload(self) -> None:  # noqa: B027 - optional hook
        """Release device memory."""


def load_backend(spec: str | None) -> InferenceBackend | None:
    """Instantiate the backend named by ``FORGE_AI_BACKEND`` (``package.module:factory``)."""
    if not spec:
        return None
    module_name, _, attribute = spec.partition(":")
    factory = getattr(importlib.import_module(module_name), attribute or "create_backend")
    backend = factory()
    if not isinstance(backend, InferenceBackend):
        raise TypeError(f"{spec} did not return an InferenceBackend")
    return backend


def _rate(frame_rate: float | None) -> str:
    fraction = Fraction(frame_rate or 30.0).limit_denominator(1001)
    return f"{fraction.numerator}/{fraction.denominator}"


class AIEnhancementEngine(EnhancementEngine):
    stages = (
        StageSpec(JobStatus.VALIDATING, "Validating input", "Re-checking the stored file with FFprobe."),
        StageSpec(JobStatus.PROCESSING, "AI restoration", "Model inference on every frame.", measurable=True),
        StageSpec(JobStatus.ENCODING, "Encoding", "H.264 encode with the original audio.", measurable=True),
        StageSpec(JobStatus.FINALIZING, "Verifying output", "Checking and storing the result."),
    )

    def __init__(self, backend: InferenceBackend | None = None) -> None:
        super().__init__()
        self.backend = backend
        self.info = EngineInfo(
            id="ai",
            label="AI Restoration",
            kind="ai",
            technology=backend.model_name if backend else "Not connected",
            description=(
                f"Neural video restoration with {backend.model_name}."
                if backend
                else "Neural video restoration on NVIDIA GPU workers. Not available yet."
            ),
            presets=(PresetSpec("balanced", "Balanced", "The model's default settings."),),
            upscale_factors=(backend.scale,) if backend else (2,),
            requires_gpu=True,
            min_vram_mb=backend.min_vram_mb if backend else 0,
        )

    def availability(self) -> Availability:
        if self.backend is None:
            return Availability(False, NOT_CONNECTED)
        return self.backend.availability()

    def validate_input(self, ctx: EngineContext) -> None:
        available = self.availability()
        if not available.available:
            raise ProcessingError("ENGINE_UNAVAILABLE", available.reason or NOT_CONNECTED)
        super().validate_input(ctx)

    def prepare(self, ctx: EngineContext) -> None:
        assert self.backend is not None
        self.backend.load()

    def process(self, ctx: EngineContext) -> None:
        backend = self.backend
        if backend is None:  # validate_input already refused; never fall through to a copy.
            raise ProcessingError("ENGINE_UNAVAILABLE", NOT_CONNECTED)
        try:
            intermediate = ctx.work_dir / "enhanced.mkv"
            self._infer(ctx, backend, intermediate)
            ctx.enter_stage(JobStatus.ENCODING)
            self._encode(ctx, intermediate)
        finally:
            backend.unload()

    def _infer(self, ctx: EngineContext, backend: InferenceBackend, intermediate) -> None:
        source = ctx.input_info
        width, height = even(source.width), even(source.height)
        out_width, out_height = width * backend.scale, height * backend.scale
        rate = _rate(source.frame_rate)
        frame_bytes = width * height * 3
        expected_out = out_width * out_height * 3
        total_frames = max(1, round(source.duration_seconds * float(Fraction(rate))))

        decode = [
            ctx.ffmpeg_path, "-hide_banner", "-nostdin", "-loglevel", "error",
            *safe_input_args(ctx.input_kind), "-i", str(ctx.input_path),
            "-map", "0:v:0",
            # Constant frame rate, so frame N is at N / rate once timestamps are dropped.
            "-vf", f"fps={rate},scale={width}:{height}:flags=bicubic",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
        ]  # fmt: skip
        encode = [
            ctx.ffmpeg_path, "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-video_size", f"{out_width}x{out_height}",
            "-framerate", rate, "-i", "pipe:0",
            # Mathematically lossless: nothing the model produced is thrown away before the final encode.
            "-c:v", "libx264rgb", "-preset", "ultrafast", "-qp", "0",
            "-f", "matroska", str(intermediate),
        ]  # fmt: skip

        decode_log, encode_log = ctx.work_dir / "decode.stderr.log", ctx.work_dir / "intermediate.stderr.log"
        with open(decode_log, "wb") as decode_err, open(encode_log, "wb") as encode_err:
            decoder = subprocess.Popen(decode, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=decode_err)  # noqa: S603
            encoder = subprocess.Popen(encode, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=encode_err)  # noqa: S603
        self._track(decoder)
        self._track(encoder)
        assert decoder.stdout is not None and encoder.stdin is not None

        done = 0
        try:
            while True:
                frames: list[bytes] = []
                while len(frames) < max(1, backend.chunk_size):
                    frame = decoder.stdout.read(frame_bytes)
                    if len(frame) < frame_bytes:
                        break  # End of stream (a partial frame means the decoder stopped early).
                    frames.append(frame)
                if not frames:
                    break

                enhanced = backend.enhance(FrameChunk(width, height, frames))
                if len(enhanced) != len(frames) or any(len(frame) != expected_out for frame in enhanced):
                    raise ProcessingError(
                        "INFERENCE_FAILED",
                        "The restoration model returned an unexpected result.",
                        detail={"expected_frame_bytes": expected_out, "frames_in": len(frames), "frames_out": len(enhanced)},
                    )
                for frame in enhanced:
                    encoder.stdin.write(frame)

                done += len(frames)
                ctx.report_progress(done / total_frames)
                if self.cancel_requested:
                    raise JobCancelled()
                ctx.check()

            encoder.stdin.close()
            decode_code, encode_code = decoder.wait(), encoder.wait()
        except BaseException:
            stop_process(decoder)
            stop_process(encoder)
            raise
        finally:
            self._untrack(decoder)
            self._untrack(encoder)

        if self.cancel_requested:
            raise JobCancelled()
        if decode_code != 0 or encode_code != 0 or done == 0:
            raise ProcessingError(
                "PROCESSING_FAILED",
                "The video could not be processed.",
                retryable=decode_code < 0 or encode_code < 0,
                detail={
                    "decode_returncode": decode_code,
                    "encode_returncode": encode_code,
                    "frames": done,
                    "decode_stderr": stderr_tail(decode_log),
                    "encode_stderr": stderr_tail(encode_log),
                },
            )

    def _encode(self, ctx: EngineContext, intermediate) -> None:
        audio = ctx.input_info.audio
        command = [
            ctx.ffmpeg_path, "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
            "-protocol_whitelist", "file", "-f", "matroska", "-i", str(intermediate),
            *safe_input_args(ctx.input_kind), "-i", str(ctx.input_path),
            "-map", "0:v:0", "-map", "1:a:0?",
            "-vf", f"scale={ctx.output_width}:{ctx.output_height}:flags=lanczos,setsar=1,format=yuv420p",
            "-c:v", "libx264", "-preset", X264_PRESET, "-crf", X264_CRF,
        ]  # fmt: skip
        if audio is not None:
            command += ["-c:a", "copy"] if audio.codec in COPYABLE_AUDIO else ["-c:a", "aac", "-b:a", "192k"]
        if ctx.strip_metadata:
            command += ["-map_metadata", "-1", "-map_chapters", "-1"]
        command += ["-movflags", "+faststart", *progress_args(), "-f", "mp4", str(ctx.output_path)]
        run_ffmpeg(
            self,
            ctx,
            command,
            duration_seconds=ctx.input_info.duration_seconds,
            stderr_path=ctx.work_dir / "encode.stderr.log",
        )

    def finalize(self, ctx: EngineContext) -> EngineOutput:
        info = verify_output(ctx)
        return EngineOutput(path=ctx.output_path, info=info, metrics={"model": self.info.technology})
