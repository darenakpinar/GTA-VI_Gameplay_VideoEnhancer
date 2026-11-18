"""FFprobe wrapper: the only source of truth about a media file.

Nothing the client claims (file name, MIME type, reported metadata) is
trusted. FFprobe is run without a shell, with a timeout, with the MP4
demuxer forced and the protocol list restricted to local files, so a crafted
upload cannot make it read playlists, URLs or other files on the host.
"""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from typing import Any

#: Arguments placed before ``-i`` for every FFmpeg/FFprobe read of user media.
SAFE_INPUT_ARGS: tuple[str, ...] = ("-protocol_whitelist", "file", "-f", "mov")


class ProbeError(Exception):
    """The file could not be read as an MP4 video."""


@dataclass(frozen=True)
class AudioInfo:
    codec: str
    channels: int | None
    sample_rate: int | None
    duration_seconds: float | None


@dataclass(frozen=True)
class MediaInfo:
    container: str
    duration_seconds: float
    size_bytes: int
    #: Display dimensions: rotation metadata is already applied.
    width: int
    height: int
    rotation: int
    frame_rate: float | None
    video_codec: str
    pixel_format: str | None
    video_stream_count: int
    audio: AudioInfo | None

    @property
    def has_audio(self) -> bool:
        return self.audio is not None


def _float(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and number not in (float("inf"), float("-inf")) else None


def _rate(value: Any) -> float | None:
    try:
        rate = float(Fraction(str(value)))
    except (ValueError, ZeroDivisionError):
        return None
    return rate if 0 < rate < 1000 else None


def _rotation(stream: dict[str, Any]) -> int:
    for side_data in stream.get("side_data_list") or []:
        if "rotation" in side_data:
            return int(round(_float(side_data["rotation"]) or 0)) % 360
    return int(round(_float((stream.get("tags") or {}).get("rotate")) or 0)) % 360


def parse_probe(payload: dict[str, Any], size_bytes: int) -> MediaInfo:
    """Turn FFprobe's JSON into a MediaInfo. Raises ProbeError if there is no usable video."""
    streams = payload.get("streams") or []
    fmt = payload.get("format") or {}

    videos = [
        stream
        for stream in streams
        if stream.get("codec_type") == "video" and not (stream.get("disposition") or {}).get("attached_pic")
    ]
    if not videos:
        raise ProbeError("no video stream")
    video = videos[0]

    coded_width, coded_height = int(video.get("width") or 0), int(video.get("height") or 0)
    if coded_width <= 0 or coded_height <= 0:
        raise ProbeError("video stream has no dimensions")
    rotation = _rotation(video)
    width, height = (coded_height, coded_width) if rotation in (90, 270) else (coded_width, coded_height)

    duration = _float(fmt.get("duration")) or _float(video.get("duration"))
    if duration is None or duration <= 0:
        raise ProbeError("video has no duration")

    audio_info: AudioInfo | None = None
    audios = [stream for stream in streams if stream.get("codec_type") == "audio"]
    if audios:
        audio = audios[0]
        audio_info = AudioInfo(
            codec=str(audio.get("codec_name") or "unknown"),
            channels=int(audio["channels"]) if audio.get("channels") else None,
            sample_rate=int(audio["sample_rate"]) if audio.get("sample_rate") else None,
            duration_seconds=_float(audio.get("duration")),
        )

    return MediaInfo(
        container=str(fmt.get("format_name") or ""),
        duration_seconds=duration,
        size_bytes=size_bytes,
        width=width,
        height=height,
        rotation=rotation,
        frame_rate=_rate(video.get("avg_frame_rate")) or _rate(video.get("r_frame_rate")),
        video_codec=str(video.get("codec_name") or "unknown").lower(),
        pixel_format=video.get("pix_fmt"),
        video_stream_count=len(videos),
        audio=audio_info,
    )


def probe_video(path: Path, *, ffprobe_path: str = "ffprobe", timeout_seconds: float = 20) -> MediaInfo:
    command = [
        ffprobe_path,
        "-v", "error",
        "-hide_banner",
        *SAFE_INPUT_ARGS,
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        "-i", str(path),
    ]  # fmt: skip
    try:
        completed = subprocess.run(  # noqa: S603 - argument list, no shell
            command, capture_output=True, timeout=timeout_seconds, check=False, stdin=subprocess.DEVNULL
        )
    except subprocess.TimeoutExpired as exc:
        raise ProbeError("probe timed out") from exc
    except OSError as exc:
        raise RuntimeError("ffprobe is not available") from exc

    if completed.returncode != 0:
        raise ProbeError("not a readable MP4")
    try:
        payload = json.loads(completed.stdout.decode("utf-8", "replace"))
    except json.JSONDecodeError as exc:
        raise ProbeError("unreadable probe output") from exc
    return parse_probe(payload, path.stat().st_size)
