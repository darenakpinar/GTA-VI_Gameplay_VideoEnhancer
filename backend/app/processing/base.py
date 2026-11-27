"""The contract every enhancement engine implements.

An engine turns one local input file into one local output file. It knows
nothing about HTTP, the database, the queue or storage: the worker hands it a
:class:`EngineContext` and the engine reports back through it. That is the
seam a GPU model plugs into later (see ``ai_engine.py``).

Lifecycle, driven by the worker::

    validate_input(ctx)   cheap checks; raise ProcessingError to refuse the job
    prepare(ctx)          load models, build filter graphs, allocate scratch
    process(ctx)          do the work; call ctx.report_progress / ctx.enter_stage
    finalize(ctx)         verify the output file; return what was produced
    cancel()              may be called from another thread at any time

Honesty rules for engines:

* ``report_progress`` takes a *measured* fraction of the current stage, or
  None when the engine cannot measure it. Never estimate.
* ``stages`` lists only the stages the engine really performs. An engine that
  filters and encodes in a single pass has no separate ENCODING stage.
* ``info.kind`` says what the engine is. A conventional filter chain must not
  describe itself as AI.
"""

from __future__ import annotations

import subprocess
import threading
import time
from abc import ABC, abstractmethod
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from app.db.models import JobStatus

from .probe import MediaInfo


class ProcessingError(Exception):
    """Processing failed.

    ``code`` and ``message`` are shown to the user. ``detail`` is internal
    (for example an FFmpeg stderr tail) and only goes to the job's event log.
    ``retryable`` marks failures that may succeed on another attempt.
    """

    def __init__(
        self,
        code: str,
        message: str,
        *,
        retryable: bool = False,
        detail: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable
        self.detail = detail or {}


class JobCancelled(Exception):
    """The job was cancelled while the engine was working."""


@dataclass(frozen=True)
class StageSpec:
    status: JobStatus
    label: str
    description: str
    #: True if the engine reports a measured fraction during this stage.
    measurable: bool = False


@dataclass(frozen=True)
class PresetSpec:
    id: str
    label: str
    #: Exactly what this preset applies, in plain terms.
    detail: str


@dataclass(frozen=True)
class EngineInfo:
    id: str
    label: str
    kind: Literal["conventional", "ai"]
    #: The software that does the work, e.g. "FFmpeg" or a model name.
    technology: str
    description: str
    presets: tuple[PresetSpec, ...]
    upscale_factors: tuple[int, ...]
    requires_gpu: bool = False
    #: Used by the dispatcher to keep a job off a card it will not fit on.
    min_vram_mb: int = 0


@dataclass(frozen=True, order=True)
class QualifiedInput:
    width: int
    height: int
    upscale_factor: int
    target_height: int = 0

    @property
    def output_size(self) -> tuple[int, int]:
        if self.target_height:
            return self.target_height * 16 // 9, self.target_height
        return even(self.width * self.upscale_factor), even(self.height * self.upscale_factor)


@dataclass(frozen=True)
class Availability:
    available: bool
    reason: str | None = None


@dataclass(frozen=True)
class EngineOutput:
    path: Path
    info: MediaInfo
    #: Extra measurements for the job log (never shown to users).
    metrics: dict[str, Any] = field(default_factory=dict)


@dataclass
class EngineContext:
    """Everything an engine needs for one job, and its only way to report back."""

    input_path: Path
    output_path: Path
    #: Private scratch directory for this attempt. Removed by the worker afterwards.
    work_dir: Path
    input_info: MediaInfo
    preset: str
    upscale_factor: int
    ffmpeg_path: str = "ffmpeg"
    ffprobe_path: str = "ffprobe"
    ffmpeg_threads: int = 0
    strip_metadata: bool = True
    #: time.monotonic() value after which the attempt must stop.
    deadline: float = float("inf")
    #: Called when the engine moves to another pipeline stage.
    on_stage: Callable[[JobStatus], None] = lambda _status: None
    #: Called with a measured fraction (0-1) of the current stage, or None.
    on_progress: Callable[[float | None], None] = lambda _fraction: None
    #: Returns True when the job should stop. May raise if the job was taken away.
    should_cancel: Callable[[], bool] = lambda: False
    input_sha256: str | None = None
    target_height: int = 0
    #: FFmpeg demuxer for ``input_path`` (``mov``, ``matroska`` or ``mpegts``).
    input_kind: str = "mov"

    @property
    def output_width(self) -> int:
        return QualifiedInput(self.input_info.width, self.input_info.height, self.upscale_factor, self.target_height).output_size[0]

    @property
    def output_height(self) -> int:
        return QualifiedInput(self.input_info.width, self.input_info.height, self.upscale_factor, self.target_height).output_size[1]

    def enter_stage(self, status: JobStatus) -> None:
        self.on_stage(status)

    def report_progress(self, fraction: float | None) -> None:
        self.on_progress(None if fraction is None else min(1.0, max(0.0, fraction)))

    def check(self) -> None:
        """Raise if the job was cancelled or has run out of time."""
        if self.should_cancel():
            raise JobCancelled()
        if time.monotonic() > self.deadline:
            raise ProcessingError(
                "JOB_TIMEOUT",
                "Processing took too long and was stopped.",
                retryable=False,
            )


def even(value: float) -> int:
    """Round to the nearest even integer: H.264 with 4:2:0 chroma needs even dimensions."""
    return max(2, int(round(value / 2)) * 2)


class EnhancementEngine(ABC):
    info: EngineInfo
    stages: tuple[StageSpec, ...]

    def __init__(self) -> None:
        self._cancel = threading.Event()
        self._processes: list[subprocess.Popen[bytes]] = []
        self._lock = threading.Lock()

    @abstractmethod
    def availability(self) -> Availability:
        """Whether this engine can run in this process, and if not, why."""

    def validate_input(self, ctx: EngineContext) -> None:
        if ctx.preset not in {preset.id for preset in self.info.presets}:
            raise ProcessingError("UNSUPPORTED_PRESET", "That enhancement preset is not available.")
        if ctx.upscale_factor not in self.info.upscale_factors:
            raise ProcessingError("UNSUPPORTED_SCALE", "That upscale factor is not available.")

    def prepare(self, ctx: EngineContext) -> None:  # noqa: B027 - optional hook
        """Load models or allocate resources. Default: nothing to do."""

    @abstractmethod
    def process(self, ctx: EngineContext) -> None:
        """Write the enhanced video to ``ctx.output_path``."""

    @abstractmethod
    def finalize(self, ctx: EngineContext) -> EngineOutput:
        """Verify the output and describe it. Raise ProcessingError if it is not usable."""

    def cancel(self) -> None:
        """Ask a running ``process`` to stop. Safe to call from any thread, more than once."""
        self._cancel.set()
        with self._lock:
            processes = list(self._processes)
        for process in processes:
            if process.poll() is None:
                process.terminate()

    # --- helpers for subclasses that run external processes ----------------

    @property
    def cancel_requested(self) -> bool:
        return self._cancel.is_set()

    def _track(self, process: subprocess.Popen[bytes]) -> None:
        with self._lock:
            self._processes.append(process)

    def _untrack(self, process: subprocess.Popen[bytes]) -> None:
        with self._lock:
            if process in self._processes:
                self._processes.remove(process)
