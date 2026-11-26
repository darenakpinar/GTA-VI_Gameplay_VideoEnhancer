"""Input rules, applied to what FFprobe measured.

The same limits are shown in the Studio (``src/lib/config/limits.ts``), but
the browser's checks are a convenience. These are the ones that count, and
the worker re-applies them before it processes anything.
"""

from __future__ import annotations

from typing import Any

from app.core.config import Settings
from app.processing.probe import MediaInfo

# A clip encoded as "30.03 s" should not be rejected for container rounding.
DURATION_TOLERANCE_SECONDS = 0.05
MAX_FRAME_RATE = 120.0

#: Leading box types of a plausible ISO-BMFF (MP4) file.
_MP4_LEADING_BOXES = {b"ftyp", b"styp", b"moov", b"mdat", b"free", b"skip", b"wide"}


class ValidationFailure(Exception):
    """The upload breaks an input rule. ``code`` and ``message`` are client-safe."""

    def __init__(self, code: str, message: str, details: dict[str, Any] | None = None, status_code: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}
        self.status_code = status_code


def looks_like_mp4(head: bytes) -> bool:
    """Cheap first-bytes check so obvious non-MP4 uploads are refused before being read in full."""
    return len(head) >= 8 and head[4:8] in _MP4_LEADING_BOXES


def within_input_geometry(width: int, height: int, settings: Settings, *, gameplay: bool = False) -> bool:
    return (gameplay and (width, height) == (1920, 1080)) or (
        max(width, height) <= settings.max_long_edge and min(width, height) <= settings.max_short_edge
    )


def validate_geometry(width: int, height: int, settings: Settings, *, gameplay: bool = False) -> None:
    if not within_input_geometry(width, height, settings, gameplay=gameplay):
        raise ValidationFailure(
            "RESOLUTION_TOO_LARGE",
            f"This video is {width}×{height}. "
            f"The limit is {settings.max_long_edge}×{settings.max_short_edge} (or the portrait equivalent).",
            {"width": width, "height": height, "maxLongEdge": settings.max_long_edge, "maxShortEdge": settings.max_short_edge},
        )


def validate_media(info: MediaInfo, settings: Settings, *, gameplay: bool = False) -> None:
    if "mp4" not in info.container.split(","):
        raise ValidationFailure("UNSUPPORTED_FORMAT", "Only MP4 videos are supported.", status_code=415)

    allowed = settings.allowed_video_codec_set
    if info.video_codec not in allowed:
        raise ValidationFailure(
            "UNSUPPORTED_CODEC",
            "This video is not encoded as H.264. Please upload an H.264 MP4.",
            {"videoCodec": info.video_codec, "allowed": sorted(allowed)},
        )

    limit = settings.max_duration_seconds
    if info.duration_seconds > limit + DURATION_TOLERANCE_SECONDS:
        raise ValidationFailure(
            "DURATION_TOO_LONG",
            f"This video is {info.duration_seconds:.1f} seconds long. The limit is {limit:g} seconds.",
            {"durationSeconds": round(info.duration_seconds, 3), "maxDurationSeconds": limit},
        )

    validate_geometry(info.width, info.height, settings, gameplay=gameplay and not info.rotation)

    if info.frame_rate is not None and info.frame_rate > MAX_FRAME_RATE:
        raise ValidationFailure(
            "FRAME_RATE_TOO_HIGH",
            f"This video runs at {info.frame_rate:.0f} fps. The limit is {MAX_FRAME_RATE:.0f} fps.",
            {"frameRate": info.frame_rate},
        )
