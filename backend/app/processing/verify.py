"""Output verification: a job only completes if its file passes every check here.

Shared by all engines, so an AI engine's output is held to the same standard
as the FFmpeg engine's.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

from .base import EngineContext, ProcessingError
from .probe import SAFE_INPUT_ARGS, MediaInfo, ProbeError, probe_video

_FAILED_MESSAGE = "The enhanced video did not pass verification, so it was discarded."


def duration_tolerance(duration_seconds: float, frame_rate: float | None) -> float:
    """Allowed difference between input and output duration.

    Covers container rounding, encoder priming samples and a couple of frames,
    while still catching a truncated or runaway output.
    """
    frames = 3 / frame_rate if frame_rate else 0.1
    return max(0.25, frames, duration_seconds * 0.02)


def _reject(reason: str, **detail: object) -> ProcessingError:
    return ProcessingError("OUTPUT_VERIFICATION_FAILED", _FAILED_MESSAGE, detail={"reason": reason, **detail})


def decode_check(path: Path, *, ffmpeg_path: str, timeout_seconds: float) -> None:
    """Decode every video and audio packet. Any decoder error rejects the file."""
    command = [
        ffmpeg_path, "-hide_banner", "-nostdin", "-v", "error", "-xerror",
        *SAFE_INPUT_ARGS, "-i", str(path),
        "-map", "0:v:0", "-map", "0:a?", "-f", "null", "-",
    ]  # fmt: skip
    try:
        completed = subprocess.run(  # noqa: S603 - argument list, no shell
            command, capture_output=True, timeout=timeout_seconds, check=False, stdin=subprocess.DEVNULL
        )
    except subprocess.TimeoutExpired as exc:
        raise _reject("decode check timed out") from exc
    errors = completed.stderr.decode("utf-8", "replace").strip()
    if completed.returncode != 0 or errors:
        raise _reject("output is not fully decodable", stderr=errors[-2000:], returncode=completed.returncode)


def verify_output(
    ctx: EngineContext, *, expected_codec: str = "h264", decode_timeout_seconds: float = 120, check_decode: bool = True,
) -> MediaInfo:
    """Check the output file against the input and the job's settings.

    * the file exists, is not empty and is a readable MP4
    * the video codec and the dimensions are exactly what was requested
    * the duration matches the input within :func:`duration_tolerance`
    * audio is present if (and only if) the input had audio, with matching length
    * every frame and audio packet decodes without error
    """
    path = ctx.output_path
    if not path.is_file() or path.stat().st_size == 0:
        raise _reject("output file is missing or empty")

    try:
        info = probe_video(path, ffprobe_path=ctx.ffprobe_path)
    except ProbeError as exc:
        raise _reject("output is not a readable MP4") from exc

    source = ctx.input_info
    if info.video_codec != expected_codec:
        raise _reject("unexpected video codec", video_codec=info.video_codec)
    if (info.width, info.height) != (ctx.output_width, ctx.output_height):
        raise _reject(
            "unexpected dimensions",
            actual=[info.width, info.height],
            expected=[ctx.output_width, ctx.output_height],
        )

    tolerance = duration_tolerance(source.duration_seconds, source.frame_rate)
    if abs(info.duration_seconds - source.duration_seconds) > tolerance:
        raise _reject(
            "duration does not match the input",
            actual=info.duration_seconds,
            expected=source.duration_seconds,
            tolerance=tolerance,
        )

    if source.audio is not None:
        if info.audio is None:
            raise _reject("audio track was lost")
        if source.audio.duration_seconds and info.audio.duration_seconds:
            if abs(info.audio.duration_seconds - source.audio.duration_seconds) > tolerance:
                raise _reject(
                    "audio duration does not match the input",
                    actual=info.audio.duration_seconds,
                    expected=source.audio.duration_seconds,
                )
    elif info.audio is not None:
        raise _reject("output has an audio track the input did not have")

    if check_decode:
        decode_check(path, ffmpeg_path=ctx.ffmpeg_path, timeout_seconds=decode_timeout_seconds)
    return info
