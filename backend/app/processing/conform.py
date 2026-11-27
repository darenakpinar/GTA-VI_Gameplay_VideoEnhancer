"""Cloud conform: turn any accepted capture into the one shape the engines take.

Engines (and the native gameplay worker, which only reads 8-bit H.264/HEVC
MP4 at 720p-4K, 30/60 FPS, SDR, progressive, unrotated) are not changed.
Instead, a source that is not already in that shape is converted once, in a
single FFmpeg pass, before any engine sees it::

    decode -> bwdif (if interlaced)
           -> zscale + tonemap=hable to SDR BT.709 (if PQ/HLG/BT.2020)
           -> rotation (FFmpeg autorotate), square pixels, transpose if portrait (gameplay)
           -> fps=<23.976|24|25|29.97|30|50|59.94|60> (VFR to CFR) -> yuv420p
           -> pad to the nearest qualified canvas, edges smeared (gameplay)
           -> H.264 CRF 10 mezzanine, video only

The plan records the content rectangle and the transform, so :func:`finalize`
can crop the engine's output back to the content (scaled by the engine's
factor), undo the transpose, and put the original audio back with the same
copy-or-AAC rules every engine uses. A source that is already standard skips
both steps and runs exactly as before.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from fractions import Fraction
from pathlib import Path
from typing import Any

from .base import EngineContext, EnhancementEngine, ProcessingError, QualifiedInput
from .ffmpeg_engine import COPYABLE_AUDIO
from .ffmpeg_runner import progress_args, run_ffmpeg
from .gameplay_engine import GAMEPLAY_ID, GAMEPLAY_INPUTS, gameplay_input
from .probe import MediaInfo, ProbeError, probe_video, safe_input_args, snap_rate
from .verify import verify_file

#: Rates the native gameplay reader accepts (media.hpp). 24/25/50 FPS cannot be interpolated there.
GAMEPLAY_RATES = (Fraction(30000, 1001), Fraction(30), Fraction(60000, 1001), Fraction(60))
#: Qualified gameplay canvases, smallest first.
GAMEPLAY_CANVASES = tuple(sorted({(item.width, item.height) for item in GAMEPLAY_INPUTS}, key=lambda size: size[0] * size[1]))

MEZZANINE_CRF = "10"
MEZZANINE_PRESET = "veryfast"
DELIVERY_CRF = "18"
DELIVERY_PRESET = "medium"

_ZSCALE_MATRIX = {"bt709": "709", "bt2020nc": "2020_ncl", "bt2020c": "2020_cl", "smpte170m": "170m", "bt470bg": "470bg",
                  "smpte240m": "240m", "fcc": "fcc", "ycgco": "ycgco"}
_ZSCALE_TRANSFER = {"bt709": "709", "smpte2084": "smpte2084", "arib-std-b67": "arib-std-b67", "bt2020-10": "2020_10",
                    "bt2020-12": "2020_12", "smpte170m": "601", "bt470bg": "601", "linear": "linear"}
_ZSCALE_PRIMARIES = {"bt709": "709", "bt2020": "2020", "smpte170m": "170m", "bt470bg": "470bg", "smpte240m": "240m",
                     "smpte432": "smpte432", "smpte431": "smpte431"}


def _floor_even(value: int) -> int:
    return max(2, value - value % 2)


def _round_even(value: Fraction | float) -> int:
    return max(0, int(round(value / 2)) * 2)


def rate_text(rate: Fraction) -> str:
    return f"{rate.numerator}/{rate.denominator}"


@dataclass(frozen=True)
class Rect:
    x: int
    y: int
    width: int
    height: int


@dataclass(frozen=True)
class Geometry:
    """Where the source sits on the engine's canvas, and what comes back out."""

    #: Upright, square-pixel source size, even.
    upright: tuple[int, int]
    #: Portrait turned sideways for a landscape-only engine.
    transpose: bool
    #: Frame size handed to the engine.
    canvas: tuple[int, int]
    #: The source picture inside the canvas (the rest is smeared padding).
    content: Rect
    #: Frame size the engine produces from the canvas.
    canvas_output: tuple[int, int]
    #: The delivered file's size, in the source's orientation.
    output: tuple[int, int]
    #: Region of the engine output to keep, or None when the canvas is all content.
    crop: Rect | None

    @property
    def profile(self) -> QualifiedInput:
        return QualifiedInput(*self.canvas, 1)


def gameplay_canvas(width: int, height: int, factor: int, target: int) -> tuple[int, int] | None:
    """Smallest qualified landscape canvas that holds ``width``×``height`` for this export."""
    for canvas in GAMEPLAY_CANVASES:
        if canvas[0] >= width and canvas[1] >= height and gameplay_input(*canvas, factor, target) in GAMEPLAY_INPUTS:
            return canvas
    return None


def plan_geometry(width: int, height: int, *, engine: str, factor: int, target: int = 0) -> Geometry | None:
    """The canvas, content rectangle and output size for an upright, square-pixel source.

    Returns None when a gameplay source fits no qualified canvas for the export.
    The quality label (``target``) is the output's short edge; the output keeps
    the source's shape.
    """
    upright = (_floor_even(width), _floor_even(height))
    if engine != GAMEPLAY_ID:
        out = QualifiedInput(*upright, factor, target).output_size
        return Geometry(upright, False, upright, Rect(0, 0, *upright), out, out, None)

    transpose = upright[1] > upright[0]
    content_w, content_h = (upright[1], upright[0]) if transpose else upright
    canvas = gameplay_canvas(content_w, content_h, factor, target)
    if canvas is None:
        return None
    x = _round_even(Fraction(canvas[0] - content_w, 2)) if canvas[0] > content_w else 0
    y = _round_even(Fraction(canvas[1] - content_h, 2)) if canvas[1] > content_h else 0
    x, y = min(x, canvas[0] - content_w), min(y, canvas[1] - content_h)
    content = Rect(x, y, content_w, content_h)
    canvas_output = gameplay_input(*canvas, factor, target).output_size
    scale_x, scale_y = Fraction(canvas_output[0], canvas[0]), Fraction(canvas_output[1], canvas[1])
    crop = None
    out_w, out_h = canvas_output
    if (content_w, content_h) != canvas:
        crop = Rect(
            _round_even(x * scale_x), _round_even(y * scale_y),
            _round_even(content_w * scale_x), _round_even(content_h * scale_y),
        )
        out_w, out_h = crop.width, crop.height
    output = (out_h, out_w) if transpose else (out_w, out_h)
    return Geometry(upright, transpose, canvas, content, canvas_output, output, crop)


def planned_output(width: int, height: int, *, engine: str, factor: int, target: int = 0) -> tuple[int, int]:
    """The size a job will deliver, from the stored (upright, square-pixel) upload size."""
    geometry = plan_geometry(width, height, engine=engine, factor=factor, target=target)
    if geometry is None:
        return QualifiedInput(width, height, factor, target).output_size
    if engine != GAMEPLAY_ID:
        # Unchanged sources are scaled from their exact size, as before.
        return QualifiedInput(width, height, factor, target).output_size
    return geometry.output


def source_profile(width: int, height: int, *, engine: str, factor: int, target: int = 0) -> QualifiedInput:
    """The worker profile (and queue) a job needs: the canvas for gameplay, the source otherwise."""
    if engine == GAMEPLAY_ID:
        geometry = plan_geometry(width, height, engine=engine, factor=factor, target=target)
        if geometry is not None:
            return gameplay_input(*geometry.canvas, factor, target)
        return gameplay_input(width, height, factor, target)
    return QualifiedInput(width, height, factor, target)


def gameplay_rate_supported(frame_rate: float | None) -> bool:
    return frame_rate is None or snap_rate(frame_rate) in GAMEPLAY_RATES


@dataclass(frozen=True)
class ConformPlan:
    #: Why the source is not standard. Empty: no conform, the engine reads the original.
    reasons: tuple[str, ...]
    geometry: Geometry
    rate: Fraction
    deinterlace: bool
    #: PQ/HLG to SDR (tone mapping). Implies colour conversion.
    tonemap: bool
    #: Matrix/primaries/transfer conversion to BT.709.
    colour: bool
    #: Source size after rotation and before square-pixel scaling.
    rotated: tuple[int, int]
    #: Non-square pixels: scale to the display width.
    anamorphic: bool = False
    #: zscale names of the source's transfer, matrix, primaries and range.
    colour_in: tuple[str, str, str, str] = ("709", "709", "709", "limited")

    @property
    def needed(self) -> bool:
        return bool(self.reasons)

    def describe(self) -> dict[str, Any]:
        return {
            "reasons": list(self.reasons),
            "rate": rate_text(self.rate),
            "canvas": list(self.geometry.canvas),
            "content": asdict(self.geometry.content),
            "transpose": self.geometry.transpose,
            "output": list(self.geometry.output),
            "filters": build_filters(self),
        }


def _colour_in(info: MediaInfo) -> tuple[str, str, str, str]:
    hdr_default = info.hdr or info.wide_gamut
    transfer = _ZSCALE_TRANSFER.get(info.color_transfer or "", "709")
    matrix = _ZSCALE_MATRIX.get(info.color_space or "", "2020_ncl" if hdr_default else "709")
    primaries = _ZSCALE_PRIMARIES.get(info.color_primaries or "", "2020" if hdr_default else "709")
    colour_range = "full" if info.color_range in ("pc", "jpeg") else "limited"
    return transfer, matrix, primaries, colour_range


def plan_conform(info: MediaInfo, *, kind: str, engine: str, factor: int, target: int = 0) -> ConformPlan:
    """Decide whether a source needs conforming for ``engine``, and how."""
    width = info.display_width or info.width
    height = info.display_height or info.height
    geometry = plan_geometry(width, height, engine=engine, factor=factor, target=target)
    if geometry is None:
        raise ProcessingError(
            "UNSUPPORTED_GEOMETRY", "This video does not fit a supported gameplay canvas for that export size."
        )
    timing = info.timing
    rate = timing.grid_rate if timing is not None else snap_rate(info.frame_rate or 30)
    if engine == GAMEPLAY_ID and rate not in GAMEPLAY_RATES:
        raise ProcessingError(
            "UNSUPPORTED_FRAME_RATE", "Use a 29.97, 30, 59.94 or 60 FPS capture for gameplay interpolation."
        )

    reasons: list[str] = []
    if info.interlaced:
        reasons.append("interlaced")
    if info.hdr:
        reasons.append("hdr")
    elif info.needs_colour_conversion:
        reasons.append("colour")
    if timing is not None and (timing.vfr or timing.missing_pts):
        reasons.append("vfr")
    if not info.square_pixels:
        reasons.append("pixel-aspect")
    if engine == GAMEPLAY_ID:
        if kind != "mov":
            reasons.append("container")
        if info.video_codec not in ("h264", "hevc"):
            reasons.append("codec")
        if info.bit_depth != 8 or info.pixel_format not in ("yuv420p", "yuvj420p"):
            reasons.append("pixel-format")
        if info.rotation:
            reasons.append("rotation")
        if geometry.transpose or geometry.canvas != (width, height):
            reasons.append("geometry")
        exact = info.frame_rate is not None and abs(info.frame_rate - float(rate)) < 0.005
        if not exact or (timing is not None and timing.grid_error_ticks > 1):
            reasons.append("rate")
        if info.video_stream_count != 1:
            reasons.append("video-tracks")
    elif reasons and geometry.upright != (width, height):
        # Being converted anyway: H.264 4:2:0 needs even dimensions.
        reasons.append("odd-size")

    return ConformPlan(
        reasons=tuple(dict.fromkeys(reasons)),
        geometry=geometry,
        rate=rate,
        deinterlace=info.interlaced,
        tonemap=info.hdr,
        colour=info.hdr or info.needs_colour_conversion,
        rotated=(info.width, info.height),
        anamorphic=not info.square_pixels,
        colour_in=_colour_in(info),
    )


def build_filters(plan: ConformPlan) -> str:
    """The conform filter graph. FFmpeg's autorotate has already turned the frames upright."""
    geometry = plan.geometry
    filters: list[str] = []
    if plan.deinterlace:
        # One frame per frame: a 29.97i capture stays 29.97p, ready for 2x interpolation.
        filters.append("bwdif=mode=send_frame:parity=auto:deint=all")
    if plan.colour:
        transfer, matrix, primaries, colour_range = plan.colour_in
        source = f"tin={transfer}:min={matrix}:pin={primaries}:rin={colour_range}"
        if plan.tonemap:
            filters += [
                f"zscale={source}:t=linear:npl=100",
                "format=gbrpf32le",
                "zscale=p=709",
                "tonemap=tonemap=hable:desat=0",
                "zscale=t=709:m=709:r=limited",
            ]
        else:
            filters.append(f"zscale={source}:t=709:m=709:p=709:r=limited")
        filters += [
            "format=yuv420p",
            # Static HDR metadata would make the gameplay reader refuse the SDR result.
            "sidedata=mode=delete:type=MASTERING_DISPLAY_METADATA",
            "sidedata=mode=delete:type=CONTENT_LIGHT_LEVEL",
        ]
    upright_w, upright_h = geometry.upright
    if plan.anamorphic:
        # Square pixels: resample to the display shape (even).
        filters.append(f"scale={upright_w}:{upright_h}:flags=lanczos+accurate_rnd+full_chroma_int")
    elif plan.rotated != geometry.upright:
        # Trim an odd row or column: H.264 4:2:0 needs even dimensions.
        filters.append(f"crop={upright_w}:{upright_h}:0:0")
    if geometry.transpose:
        filters.append("transpose=clock")
    filters += [f"fps={rate_text(plan.rate)}", "format=yuv420p"]
    content, (canvas_w, canvas_h) = geometry.content, geometry.canvas
    if (content.width, content.height) != (canvas_w, canvas_h):
        right = canvas_w - content.x - content.width
        bottom = canvas_h - content.y - content.height
        filters += [
            f"pad={canvas_w}:{canvas_h}:{content.x}:{content.y}",
            f"fillborders=left={content.x}:right={right}:top={content.y}:bottom={bottom}:mode=smear",
        ]
    filters.append("setsar=1")
    return ",".join(filters)


def conform_command(
    plan: ConformPlan, source: Path, kind: str, destination: Path, *, ffmpeg_path: str = "ffmpeg", threads: int = 0
) -> list[str]:
    command = [
        ffmpeg_path, "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
        *safe_input_args(kind), "-i", str(source),
        # Video only: the original audio is put back by finalize, untouched by any engine.
        "-map", "0:v:0", "-an", "-sn", "-dn",
        "-vf", build_filters(plan),
        "-c:v", "libx264", "-preset", MEZZANINE_PRESET, "-crf", MEZZANINE_CRF,
        "-profile:v", "high", "-pix_fmt", "yuv420p",
    ]  # fmt: skip
    if plan.colour:
        command += ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"]
    if threads > 0:
        command += ["-threads", str(threads)]
    command += [
        "-map_metadata", "-1", "-map_chapters", "-1",
        "-movflags", "+faststart", *progress_args(), "-f", "mp4", str(destination),
    ]  # fmt: skip
    return command


def finalize_filters(plan: ConformPlan) -> str | None:
    geometry = plan.geometry
    filters: list[str] = []
    if geometry.crop is not None:
        crop = geometry.crop
        filters.append(f"crop={crop.width}:{crop.height}:{crop.x}:{crop.y}")
    if geometry.transpose:
        filters.append("transpose=cclock")
    if not filters:
        return None
    return ",".join([*filters, "setsar=1", "format=yuv420p"])


def finalize_command(
    plan: ConformPlan,
    processed: Path,
    original: Path,
    original_kind: str,
    original_info: MediaInfo,
    destination: Path,
    *,
    ffmpeg_path: str = "ffmpeg",
    threads: int = 0,
    strip_metadata: bool = True,
) -> list[str]:
    """Crop to content x factor, transpose back, and remux the original's first audio track."""
    command = [
        ffmpeg_path, "-hide_banner", "-nostdin", "-y", "-loglevel", "error",
        *safe_input_args("mov"), "-i", str(processed),
        *safe_input_args(original_kind), "-i", str(original),
        "-map", "0:v:0", "-map", "1:a:0?",
    ]  # fmt: skip
    filters = finalize_filters(plan)
    if filters is None:
        command += ["-c:v", "copy"]
    else:
        command += ["-vf", filters, "-c:v", "libx264", "-preset", DELIVERY_PRESET, "-crf", DELIVERY_CRF]
        if threads > 0:
            command += ["-threads", str(threads)]
    audio = original_info.audio
    if audio is not None:
        command += ["-c:a", "copy"] if audio.codec in COPYABLE_AUDIO else ["-c:a", "aac", "-b:a", "192k"]
    if strip_metadata:
        command += ["-map_metadata", "-1", "-map_chapters", "-1"]
    command += ["-movflags", "+faststart", *progress_args(), "-f", "mp4", str(destination)]
    return command


def _quiet(ctx: EngineContext, *, input_path: Path, input_info: MediaInfo, input_kind: str, output_path: Path) -> EngineContext:
    """A context for a conform/finalize pass: same deadline and cancel checks, no stage progress."""
    return EngineContext(
        input_path=input_path, output_path=output_path, work_dir=ctx.work_dir, input_info=input_info,
        input_kind=input_kind, preset=ctx.preset, upscale_factor=ctx.upscale_factor, target_height=ctx.target_height,
        ffmpeg_path=ctx.ffmpeg_path, ffprobe_path=ctx.ffprobe_path, ffmpeg_threads=ctx.ffmpeg_threads,
        strip_metadata=ctx.strip_metadata, deadline=ctx.deadline, should_cancel=ctx.should_cancel,
    )  # fmt: skip


def run_conform(engine: EnhancementEngine, ctx: EngineContext, plan: ConformPlan, destination: Path) -> MediaInfo:
    """Write the mezzanine for ``ctx``'s original input and check it is what the plan promised."""
    command = conform_command(
        plan, ctx.input_path, ctx.input_kind, destination, ffmpeg_path=ctx.ffmpeg_path, threads=ctx.ffmpeg_threads
    )
    quiet = _quiet(ctx, input_path=ctx.input_path, input_info=ctx.input_info, input_kind=ctx.input_kind,
                   output_path=destination)
    run_ffmpeg(
        engine, quiet, command,
        duration_seconds=ctx.input_info.duration_seconds,
        stderr_path=ctx.work_dir / "conform.stderr.log",
        failure_code="CONFORM_FAILED",
        failure_message="The video could not be converted for processing.",
    )  # fmt: skip
    try:
        info = probe_video(destination, ffprobe_path=ctx.ffprobe_path, scan_timing=True)
    except ProbeError as exc:
        raise ProcessingError("CONFORM_FAILED", "The video could not be converted for processing.") from exc
    problems = []
    if (info.width, info.height) != plan.geometry.canvas or info.rotation:
        problems.append(f"geometry {info.width}x{info.height} rotation {info.rotation}")
    if info.video_codec != "h264" or info.pixel_format != "yuv420p" or info.audio is not None:
        problems.append(f"format {info.video_codec} {info.pixel_format} audio={info.audio is not None}")
    if info.frame_rate is None or abs(info.frame_rate - float(plan.rate)) > 0.005 or info.vfr:
        problems.append(f"rate {info.frame_rate} vfr={info.vfr}")
    if problems:
        raise ProcessingError(
            "CONFORM_FAILED", "The video could not be converted for processing.", detail={"reason": "; ".join(problems)}
        )
    return info


def finalize(
    engine: EnhancementEngine,
    ctx: EngineContext,
    plan: ConformPlan,
    *,
    original: Path,
    original_kind: str,
    original_info: MediaInfo,
    destination: Path,
) -> MediaInfo:
    """Turn the engine's canvas-sized output into the delivered file, then verify it.

    ``ctx`` is the engine's context (input: the mezzanine; output: the engine's file).
    """
    command = finalize_command(
        plan, ctx.output_path, original, original_kind, original_info, destination,
        ffmpeg_path=ctx.ffmpeg_path, threads=ctx.ffmpeg_threads, strip_metadata=ctx.strip_metadata,
    )  # fmt: skip
    quiet = _quiet(ctx, input_path=ctx.output_path, input_info=ctx.input_info, input_kind="mov", output_path=destination)
    run_ffmpeg(
        engine, quiet, command,
        duration_seconds=ctx.input_info.duration_seconds,
        stderr_path=ctx.work_dir / "finalize.stderr.log",
        failure_code="PROCESSING_FAILED",
        failure_message="The processed video could not be finished.",
    )  # fmt: skip
    return verify_file(
        destination,
        ffprobe_path=ctx.ffprobe_path,
        ffmpeg_path=ctx.ffmpeg_path,
        expected_size=plan.geometry.output,
        # The conformed timeline: the mezzanine is what every engine was checked against.
        duration_seconds=ctx.input_info.duration_seconds,
        frame_rate=ctx.input_info.frame_rate,
        audio=original_info.audio,
    )
