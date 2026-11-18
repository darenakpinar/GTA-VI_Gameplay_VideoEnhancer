"""The AI adapter: unavailable without a model, and correct plumbing with one.

No restoration model ships yet. ``NearestNeighbourTestDouble`` below is a
*test double*, not an enhancement: it repeats pixels so the frame pipeline
(decode -> backend -> lossless intermediate -> encode + audio) can be run for
real. It lives only in this test module and is never registered in the app.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from app.db.models import JobStatus
from app.processing.ai_engine import AIEnhancementEngine, FrameChunk, InferenceBackend, load_backend
from app.processing.base import Availability, EngineContext, JobCancelled, ProcessingError
from app.processing.probe import probe_video
from app.processing.registry import create_engine, runnable_engine_ids

from .conftest import Env


class NearestNeighbourTestDouble(InferenceBackend):
    model_name = "test double (pixel repeat, not a model)"
    scale = 2
    min_vram_mb = 0
    chunk_size = 4

    def __init__(self) -> None:
        self.loaded = self.unloaded = False
        self.chunks: list[int] = []

    def availability(self) -> Availability:
        return Availability(True)

    def load(self) -> None:
        self.loaded = True

    def unload(self) -> None:
        self.unloaded = True

    def enhance(self, chunk: FrameChunk) -> list[bytes]:
        self.chunks.append(len(chunk.frames))
        stride = chunk.width * 3
        out = []
        for frame in chunk.frames:
            rows = []
            for y in range(chunk.height):
                row = frame[y * stride : (y + 1) * stride]
                doubled = b"".join(row[x : x + 3] * 2 for x in range(0, stride, 3))
                rows.append(doubled * 2)
            out.append(b"".join(rows))
        return out


class WrongSizeBackend(NearestNeighbourTestDouble):
    def enhance(self, chunk: FrameChunk) -> list[bytes]:
        return list(chunk.frames)  # Returns the input unchanged: must be rejected, never accepted.


@pytest.fixture
def tiny_clip(tmp_path: Path) -> Path:
    import subprocess

    path = tmp_path / "tiny.mp4"
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
         "-f", "lavfi", "-i", "testsrc2=size=64x36:rate=10:duration=1",
         "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=1",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(path)],
        check=True,
    )  # fmt: skip
    return path


def _context(clip: Path, work: Path, **overrides) -> tuple[EngineContext, list]:
    work.mkdir(exist_ok=True)
    seen: list = []
    ctx = EngineContext(
        input_path=clip, output_path=work / "out.mp4", work_dir=work, input_info=probe_video(clip),
        preset="balanced", upscale_factor=2,
        on_stage=lambda status: seen.append(status), on_progress=lambda fraction: seen.append(fraction),
        **overrides,
    )  # fmt: skip
    return ctx, seen


def test_ai_engine_is_unavailable_without_a_backend(env: Env, tiny_clip: Path, tmp_path: Path):
    engine = create_engine("ai", env.settings)
    availability = engine.availability()
    assert availability.available is False and "GPU" in availability.reason
    assert engine.info.kind == "ai" and engine.info.requires_gpu
    assert runnable_engine_ids(env.settings) == ["standard"]  # Workers do not advertise it.
    assert load_backend(None) is None

    ctx, _ = _context(tiny_clip, tmp_path / "work")
    with pytest.raises(ProcessingError) as refused:
        engine.validate_input(ctx)
    assert refused.value.code == "ENGINE_UNAVAILABLE"
    # Even if validation were skipped, it produces nothing rather than a copy of the input.
    with pytest.raises(ProcessingError):
        engine.process(ctx)
    assert not ctx.output_path.exists()


def test_frame_pipeline_runs_inference_then_encodes_with_original_audio(tiny_clip: Path, tmp_path: Path):
    backend = NearestNeighbourTestDouble()
    engine = AIEnhancementEngine(backend)
    assert engine.availability().available
    assert [stage.status for stage in engine.stages] == [
        JobStatus.VALIDATING, JobStatus.PROCESSING, JobStatus.ENCODING, JobStatus.FINALIZING,
    ]  # fmt: skip

    ctx, seen = _context(tiny_clip, tmp_path / "work")
    engine.validate_input(ctx)
    engine.prepare(ctx)
    engine.process(ctx)
    output = engine.finalize(ctx)  # The same verification the FFmpeg engine's output must pass.

    assert backend.loaded and backend.unloaded
    assert sum(backend.chunks) == 10 and max(backend.chunks) == 4  # Every frame, in chunks.
    assert (output.info.width, output.info.height) == (128, 72)
    assert output.info.video_codec == "h264" and output.info.audio.codec == "aac"
    assert abs(output.info.duration_seconds - 1.0) < 0.15

    # A real, separate ENCODING stage, with measured progress on both sides of it.
    assert JobStatus.ENCODING in seen
    split = seen.index(JobStatus.ENCODING)
    inference = [value for value in seen[:split] if isinstance(value, float)]
    encoding = [value for value in seen[split + 1 :] if isinstance(value, float)]
    assert inference and inference == sorted(inference) and inference[-1] == 1.0
    assert encoding and encoding[-1] > 0


def test_backend_returning_unenhanced_frames_is_rejected(tiny_clip: Path, tmp_path: Path):
    engine = AIEnhancementEngine(WrongSizeBackend())
    ctx, _ = _context(tiny_clip, tmp_path / "work")
    engine.prepare(ctx)
    with pytest.raises(ProcessingError) as failure:
        engine.process(ctx)
    assert failure.value.code == "INFERENCE_FAILED"
    assert not ctx.output_path.exists()


def test_inference_can_be_cancelled(tiny_clip: Path, tmp_path: Path):
    engine = AIEnhancementEngine(NearestNeighbourTestDouble())
    ctx, _ = _context(tiny_clip, tmp_path / "work", should_cancel=lambda: True)
    engine.prepare(ctx)
    with pytest.raises(JobCancelled):
        engine.process(ctx)
    assert not ctx.output_path.exists()


def test_backend_loader_rejects_objects_that_are_not_backends():
    with pytest.raises(TypeError):
        load_backend("pathlib:Path")
