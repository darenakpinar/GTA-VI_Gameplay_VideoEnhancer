"""Input rules, applied to what FFprobe measured.

The same limits are shown in the Studio (``src/lib/config/limits.ts``), but
the browser's checks are a convenience. These are the ones that count, and
the worker re-applies them before it processes anything.
"""

from __future__ import annotations

from typing import Any

from app.core.config import Settings
from app.processing.probe import DEMUXERS, MediaInfo

# A clip encoded as "30.03 s" should not be rejected for container rounding.
DURATION_TOLERANCE_SECONDS = 0.05
MAX_FRAME_RATE = 120.0

#: Leading box types of a plausible ISO-BMFF (MP4/MOV) file.
_MP4_LEADING_BOXES = {b"ftyp", b"styp", b"moov", b"mdat", b"free", b"skip", b"wide"}
_EBML_MAGIC = b"\x1a\x45\xdf\xa3"
_EBML_DOCTYPE = b"\x42\x82"
#: Bytes needed to see three MPEG-TS sync bytes, for 188- and 192-byte (M2TS) packets.
SNIFF_BYTES = 512
SUPPORTED_FORMATS_MESSAGE = "Upload an MP4, MOV, MKV, WebM or MPEG-TS video."


class ValidationFailure(Exception):
    """The upload breaks an input rule. ``code`` and ``message`` are client-safe."""

    def __init__(self, code: str, message: str, details: dict[str, Any] | None = None, status_code: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}
        self.status_code = status_code


def _ts_sync(head: bytes, offset: int, packet: int) -> bool:
    positions = [offset + packet * index for index in range(3)]
    return len(head) > positions[-1] and all(head[position] == 0x47 for position in positions)


def sniff_container(head: bytes) -> str | None:
    """The stored extension for a file's first bytes (see ``probe.CONTAINERS``), or None.

    A cheap check so obvious non-video uploads are refused before being read in
    full. It also fixes the demuxer used for every later read of the file.
    """
    if len(head) >= 8 and head[4:8] in _MP4_LEADING_BOXES:
        # QuickTime files declare the "qt  " brand, or predate ftyp entirely.
        if head[4:8] == b"ftyp":
            return "mov" if head[8:12] == b"qt  " else "mp4"
        return "mov" if head[4:8] in (b"moov", b"mdat", b"wide", b"free", b"skip") else "mp4"
    if head.startswith(_EBML_MAGIC):
        at = head.find(_EBML_DOCTYPE, 4, 64)
        if at >= 0 and at + 3 < len(head) and head[at + 2] & 0x80:
            size = head[at + 2] & 0x7F
            return "webm" if head[at + 3 : at + 3 + size] == b"webm" else "mkv"
        return "mkv"
    if _ts_sync(head, 0, 188) or _ts_sync(head, 4, 192):
        return "ts"
    return None


def looks_like_video(head: bytes) -> bool:
    return sniff_container(head) is not None


def geometry_limits(settings: Settings, engine: str = "standard") -> tuple[int, int]:
    """``(long edge, short edge)`` an engine accepts, in either orientation."""
    if engine == "gameplay":
        return settings.gameplay_max_long_edge, settings.gameplay_max_short_edge
    return settings.max_long_edge, settings.max_short_edge


def within_input_geometry(width: int, height: int, settings: Settings, *, engine: str = "standard") -> bool:
    long_edge, short_edge = geometry_limits(settings, engine)
    return max(width, height) <= long_edge and min(width, height) <= short_edge


def validate_geometry(width: int, height: int, settings: Settings, *, engine: str = "standard") -> None:
    if not within_input_geometry(width, height, settings, engine=engine):
        long_edge, short_edge = geometry_limits(settings, engine)
        raise ValidationFailure(
            "RESOLUTION_TOO_LARGE",
            f"This video is {width}×{height}. "
            f"The limit is {long_edge}×{short_edge} (or the portrait equivalent).",
            {"width": width, "height": height, "maxLongEdge": long_edge, "maxShortEdge": short_edge},
        )


def validate_media(info: MediaInfo, settings: Settings, *, kind: str = "mov", engine: str = "standard") -> None:
    # FFprobe names the forced demuxer first ("mov,mp4,...", "matroska,webm", "mpegts").
    if kind not in DEMUXERS or kind not in info.container.split(","):
        raise ValidationFailure("UNSUPPORTED_FORMAT", SUPPORTED_FORMATS_MESSAGE, status_code=415)

    allowed = settings.allowed_video_codec_set
    if info.video_codec not in allowed:
        names = {"h264": "H.264", "hevc": "HEVC", "vp9": "VP9", "av1": "AV1"}
        listed = ", ".join(names.get(codec, codec.upper()) for codec in sorted(allowed))
        raise ValidationFailure(
            "UNSUPPORTED_CODEC",
            f"This video's codec ({info.video_codec}) is not supported. Use {listed}.",
            {"videoCodec": info.video_codec, "allowed": sorted(allowed)},
        )

    limit = settings.max_duration_seconds
    if info.duration_seconds > limit + DURATION_TOLERANCE_SECONDS:
        raise ValidationFailure(
            "DURATION_TOO_LONG",
            f"This video is {info.duration_seconds:.1f} seconds long. The limit is {limit:g} seconds.",
            {"durationSeconds": round(info.duration_seconds, 3), "maxDurationSeconds": limit},
        )

    validate_geometry(info.display_width or info.width, info.display_height or info.height, settings, engine=engine)

    if info.frame_rate is not None and info.frame_rate > MAX_FRAME_RATE:
        raise ValidationFailure(
            "FRAME_RATE_TOO_HIGH",
            f"This video runs at {info.frame_rate:.0f} fps. The limit is {MAX_FRAME_RATE:.0f} fps.",
            {"frameRate": info.frame_rate},
        )
