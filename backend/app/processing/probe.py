"""FFprobe wrapper: the only source of truth about a media file.

Nothing the client claims (file name, MIME type, reported metadata) is
trusted. FFprobe is run without a shell, with a timeout, with the demuxer
forced to the container family sniffed from the file's first bytes, and with
the protocol list restricted to local files, so a crafted upload cannot make
it read playlists, URLs or other files on the host.
"""

from __future__ import annotations

import json
import math
import re
import statistics
import subprocess
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from typing import Any

#: Stored file extension -> (FFmpeg demuxer, Content-Type). The demuxer is the
#: "kind" of an upload: it is chosen from the sniffed bytes, never the client's name.
CONTAINERS: dict[str, tuple[str, str]] = {
    "mp4": ("mov", "video/mp4"),
    "mov": ("mov", "video/quicktime"),
    "mkv": ("matroska", "video/x-matroska"),
    "webm": ("matroska", "video/webm"),
    "ts": ("mpegts", "video/mp2t"),
}
#: The only demuxers ever used on user media.
DEMUXERS = frozenset(demuxer for demuxer, _ in CONTAINERS.values())

#: The constant rates a source is conformed to.
STANDARD_RATES: tuple[Fraction, ...] = (
    Fraction(24000, 1001), Fraction(24), Fraction(25), Fraction(30000, 1001),
    Fraction(30), Fraction(50), Fraction(60000, 1001), Fraction(60),
)
HDR_TRANSFERS = frozenset({"smpte2084", "arib-std-b67"})
#: Matrices the native gameplay reader accepts (inspect.cpp). Anything else is converted.
SDR_MATRICES = frozenset({"bt709", "smpte170m", "bt470bg"})
_INTERLACED_FIELD_ORDERS = frozenset({"tt", "bb", "tb", "bt"})


def safe_input_args(kind: str) -> tuple[str, ...]:
    """Arguments placed before ``-i`` for every FFmpeg/FFprobe read of user media.

    ``kind`` is the demuxer recorded for the file (``mov``, ``matroska`` or
    ``mpegts``). Anything else is refused rather than letting FFmpeg guess.
    """
    if kind not in DEMUXERS:
        raise ValueError(f"unsupported demuxer: {kind!r}")
    return ("-protocol_whitelist", "file", "-f", kind)


def container_for_extension(extension: str) -> tuple[str, str]:
    """``(demuxer, content type)`` for a stored file extension."""
    return CONTAINERS[extension.lower().lstrip(".")]


class ProbeError(Exception):
    """The file could not be read as a video."""


@dataclass(frozen=True)
class AudioInfo:
    codec: str
    channels: int | None
    sample_rate: int | None
    duration_seconds: float | None


@dataclass(frozen=True)
class Timing:
    """What the packet timestamps of the first video stream say about its frame rate."""

    frames: int
    missing_pts: int
    #: Frame durations vary by more than a quarter frame, or frames are dropped or repeated.
    vfr: bool
    #: The standard rate the stream is closest to.
    grid_rate: Fraction
    #: Largest distance, in time-base ticks, between a frame and the ``grid_rate`` grid.
    grid_error_ticks: float


@dataclass(frozen=True)
class MediaInfo:
    container: str
    duration_seconds: float
    size_bytes: int
    #: Coded dimensions with rotation metadata applied (pixel aspect ratio not applied).
    width: int
    height: int
    rotation: int
    frame_rate: float | None
    video_codec: str
    pixel_format: str | None
    video_stream_count: int
    audio: AudioInfo | None
    color_transfer: str | None = None
    color_primaries: str | None = None
    color_space: str | None = None
    color_range: str | None = None
    bit_depth: int = 8
    field_order: str | None = None
    sample_aspect_ratio: Fraction = Fraction(1)
    #: Upright, square-pixel size: what a player shows.
    display_width: int = 0
    display_height: int = 0
    time_base: Fraction | None = None
    timing: Timing | None = None

    @property
    def has_audio(self) -> bool:
        return self.audio is not None

    @property
    def interlaced(self) -> bool:
        return self.field_order in _INTERLACED_FIELD_ORDERS

    @property
    def hdr(self) -> bool:
        return self.color_transfer in HDR_TRANSFERS

    @property
    def wide_gamut(self) -> bool:
        return self.color_primaries == "bt2020" or (self.color_space or "").startswith("bt2020")

    @property
    def needs_colour_conversion(self) -> bool:
        """PQ/HLG, BT.2020, or a matrix the renderers do not handle: convert to SDR BT.709."""
        return self.hdr or self.wide_gamut or (
            self.color_space not in (None, "unknown", "reserved") and self.color_space not in SDR_MATRICES
        )

    @property
    def vfr(self) -> bool:
        return self.timing is not None and self.timing.vfr

    @property
    def square_pixels(self) -> bool:
        return self.sample_aspect_ratio == 1

    @property
    def standard_rate(self) -> Fraction | None:
        return snap_rate(self.frame_rate) if self.frame_rate else None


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


def _fraction(value: Any, separator: str = "/") -> Fraction | None:
    try:
        numerator, denominator = str(value).split(separator)
        result = Fraction(int(numerator), int(denominator))
    except (ValueError, ZeroDivisionError):
        return None
    return result if result > 0 else None


def _tag(value: Any) -> str | None:
    text = str(value).strip().lower() if value is not None else ""
    return None if text in ("", "unknown", "n/a", "unspecified") else text


def _rotation(stream: dict[str, Any]) -> int:
    for side_data in stream.get("side_data_list") or []:
        if "rotation" in side_data:
            return int(round(_float(side_data["rotation"]) or 0)) % 360
    return int(round(_float((stream.get("tags") or {}).get("rotate")) or 0)) % 360


def _bit_depth(stream: dict[str, Any]) -> int:
    raw = stream.get("bits_per_raw_sample")
    if isinstance(raw, (int, str)) and str(raw).isdigit() and int(raw) > 0:
        return int(raw)
    match = re.search(r"(\d+)(?:le|be)$", str(stream.get("pix_fmt") or ""))
    return int(match.group(1)) if match else 8


def even(value: float) -> int:
    return max(2, int(round(value / 2)) * 2)


def snap_rate(rate: float | Fraction) -> Fraction:
    """The nearest of 23.976/24/25/29.97/30/50/59.94/60, by ratio."""
    value = float(rate)
    return min(STANDARD_RATES, key=lambda standard: abs(math.log(value / float(standard))))


def analyse_timing(pts: list[int | None], time_base: Fraction, nominal_rate: float | None) -> Timing:
    """Classify a stream's frame timing from its packet timestamps (any order)."""
    present = sorted(value for value in pts if value is not None)
    missing = len(pts) - len(present)
    deltas = [later - earlier for earlier, later in zip(present, present[1:], strict=False)]
    median = statistics.median(deltas) if deltas else 0
    vfr = bool(median <= 0 and deltas) or any(abs(delta - median) > max(median / 4, 1) for delta in deltas)
    if median > 0 and (vfr or not nominal_rate):
        # Dropped or repeated frames skew the average; the typical frame duration does not.
        grid_rate = snap_rate(1 / (median * time_base))
    elif nominal_rate:
        grid_rate = snap_rate(nominal_rate)
    else:
        grid_rate = Fraction(30)
    tick = 1 / (grid_rate * time_base)  # Frame duration in time-base ticks.
    origin = present[0] if present else 0
    error = max((abs(value - origin - round(index * tick)) for index, value in enumerate(present)), default=0)
    return Timing(frames=len(pts), missing_pts=missing, vfr=vfr, grid_rate=grid_rate, grid_error_ticks=float(error))


def parse_probe(payload: dict[str, Any], size_bytes: int, timing_pts: list[int | None] | None = None) -> MediaInfo:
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
    sar = _fraction(video.get("sample_aspect_ratio"), ":") or Fraction(1)
    # Square-pixel sources keep their exact size; anamorphic ones are widened (or narrowed) to even.
    square_width = coded_width if sar == 1 else even(coded_width * sar)
    square_height = coded_height
    if rotation in (90, 270):
        square_width, square_height = square_height, square_width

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

    frame_rate = _rate(video.get("avg_frame_rate")) or _rate(video.get("r_frame_rate"))
    time_base = _fraction(video.get("time_base"))
    timing = None
    if timing_pts is not None and time_base is not None:
        timing = analyse_timing(timing_pts, time_base, frame_rate)
        if timing.frames > 1 and (frame_rate is None or timing.vfr):
            # A variable-rate clip is delivered at the standard rate it is conformed to.
            frame_rate = float(timing.grid_rate)

    return MediaInfo(
        container=str(fmt.get("format_name") or ""),
        duration_seconds=duration,
        size_bytes=size_bytes,
        width=width,
        height=height,
        rotation=rotation,
        frame_rate=frame_rate,
        video_codec=str(video.get("codec_name") or "unknown").lower(),
        pixel_format=video.get("pix_fmt"),
        video_stream_count=len(videos),
        audio=audio_info,
        color_transfer=_tag(video.get("color_transfer")),
        color_primaries=_tag(video.get("color_primaries")),
        color_space=_tag(video.get("color_space")),
        color_range=_tag(video.get("color_range")),
        bit_depth=_bit_depth(video),
        field_order=_tag(video.get("field_order")),
        sample_aspect_ratio=sar,
        display_width=square_width,
        display_height=square_height,
        time_base=time_base,
        timing=timing,
    )


def _run(command: list[str], timeout_seconds: float, *, check: bool = True) -> bytes:
    try:
        completed = subprocess.run(  # noqa: S603 - argument list, no shell
            command, capture_output=True, timeout=timeout_seconds, check=False, stdin=subprocess.DEVNULL
        )
    except subprocess.TimeoutExpired as exc:
        raise ProbeError("probe timed out") from exc
    except OSError as exc:
        raise RuntimeError("ffprobe is not available") from exc
    if check and completed.returncode != 0:
        raise ProbeError("not a readable video")
    return completed.stdout


def scan_packet_pts(
    path: Path, *, kind: str = "mov", ffprobe_path: str = "ffprobe", timeout_seconds: float = 20
) -> list[int | None]:
    """Presentation timestamps of every packet of the first video stream (no decoding)."""
    output = _run([
        ffprobe_path, "-v", "error", "-hide_banner", *safe_input_args(kind),
        "-select_streams", "v:0", "-show_entries", "packet=pts", "-of", "csv=p=0", "-i", str(path),
    ], timeout_seconds, check=False)  # fmt: skip
    # A damaged tail still yields the packets before it; decoding is where such files fail.
    values: list[int | None] = []
    for line in output.decode("ascii", "replace").splitlines():
        text = line.strip().rstrip(",")
        if not text:
            continue
        values.append(int(text) if text.lstrip("-").isdigit() else None)
    return values


def probe_video(
    path: Path,
    *,
    kind: str = "mov",
    ffprobe_path: str = "ffprobe",
    timeout_seconds: float = 20,
    scan_timing: bool = False,
) -> MediaInfo:
    command = [
        ffprobe_path,
        "-v", "error",
        "-hide_banner",
        *safe_input_args(kind),
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        "-i", str(path),
    ]  # fmt: skip
    stdout = _run(command, timeout_seconds)
    try:
        payload = json.loads(stdout.decode("utf-8", "replace"))
    except json.JSONDecodeError as exc:
        raise ProbeError("unreadable probe output") from exc
    pts = scan_packet_pts(path, kind=kind, ffprobe_path=ffprobe_path, timeout_seconds=timeout_seconds) if scan_timing else None
    return parse_probe(payload, path.stat().st_size, pts)
