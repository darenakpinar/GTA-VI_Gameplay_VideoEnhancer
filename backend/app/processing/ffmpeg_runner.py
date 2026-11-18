"""Run FFmpeg as a child process with measured progress and prompt cancellation.

Commands are always argument lists (never a shell string), stdin is closed,
and stderr goes to a file in the job's scratch directory so a chatty FFmpeg
can never block on a full pipe.
"""

from __future__ import annotations

import queue
import subprocess
import threading
from pathlib import Path

from .base import EngineContext, EnhancementEngine, JobCancelled, ProcessingError

_POLL_SECONDS = 0.25
_STDERR_TAIL_BYTES = 4000


def stop_process(process: subprocess.Popen[bytes], grace_seconds: float = 5.0) -> None:
    """Terminate, then kill if it does not exit."""
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=grace_seconds)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def stderr_tail(path: Path) -> str:
    try:
        data = path.read_bytes()[-_STDERR_TAIL_BYTES:]
    except OSError:
        return ""
    return data.decode("utf-8", "replace").strip()


def progress_args() -> list[str]:
    """Make FFmpeg print machine-readable progress on stdout."""
    return ["-progress", "pipe:1", "-nostats", "-stats_period", "0.5"]


def run_ffmpeg(
    engine: EnhancementEngine,
    ctx: EngineContext,
    command: list[str],
    *,
    duration_seconds: float,
    stderr_path: Path,
    failure_code: str = "PROCESSING_FAILED",
    failure_message: str = "The video could not be processed.",
) -> None:
    """Run ``command`` to completion, reporting ``out_time / duration`` as progress.

    Raises JobCancelled if the job is cancelled, and ProcessingError if FFmpeg
    fails or the attempt's deadline passes.
    """
    with open(stderr_path, "wb") as stderr_file:
        try:
            process = subprocess.Popen(  # noqa: S603 - argument list, no shell
                command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=stderr_file
            )
        except OSError as exc:
            raise ProcessingError(
                "ENGINE_UNAVAILABLE", "The processing engine is not available.", retryable=True
            ) from exc

    engine._track(process)
    lines: queue.Queue[str | None] = queue.Queue()

    def _pump() -> None:
        assert process.stdout is not None
        for raw in process.stdout:
            lines.put(raw.decode("ascii", "replace").strip())
        lines.put(None)

    reader = threading.Thread(target=_pump, name="ffmpeg-progress", daemon=True)
    reader.start()

    try:
        while True:
            try:
                line = lines.get(timeout=_POLL_SECONDS)
            except queue.Empty:
                line = ""
            if line is None:
                break
            # Despite the name, out_time_ms is in microseconds too.
            if line.startswith(("out_time_us=", "out_time_ms=")) and duration_seconds > 0:
                try:
                    seconds = int(line.split("=", 1)[1]) / 1_000_000
                except ValueError:
                    seconds = None  # "N/A" before the first frame
                if seconds is not None and seconds >= 0:
                    ctx.report_progress(seconds / duration_seconds)
            if engine.cancel_requested:
                raise JobCancelled()
            ctx.check()
        returncode = process.wait()
    except BaseException:
        stop_process(process)
        raise
    finally:
        engine._untrack(process)
        reader.join(timeout=2)

    if engine.cancel_requested:
        raise JobCancelled()
    if returncode != 0:
        raise ProcessingError(
            failure_code,
            failure_message,
            # A negative code means FFmpeg was killed by a signal (for example
            # out of memory), which another attempt may survive.
            retryable=returncode < 0,
            detail={"returncode": returncode, "stderr": stderr_tail(stderr_path)},
        )
