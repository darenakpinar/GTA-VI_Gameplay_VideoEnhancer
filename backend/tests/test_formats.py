"""Capture formats beyond H.264 MP4: ingest, conform and finalize."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import uuid
from fractions import Fraction
from pathlib import Path

import pytest
from rq.worker import SimpleWorker
from sqlalchemy import select

from app.db.models import EnhancementJob, MediaAsset
from app.db.session import session_scope
from app.processing import conform
from app.processing.base import EngineContext, ProcessingError, QualifiedInput
from app.processing.conform import Rect, build_filters, plan_conform, plan_geometry
from app.processing.ffmpeg_engine import FFmpegStandardEngine
from app.processing.gameplay_engine import INPUT_ERRORS
from app.processing.probe import analyse_timing, probe_video, safe_input_args, snap_rate
from app.services.queue import queue_name_for
from app.services.storage import StorageError, key_content_type, key_demuxer, new_storage_key, validate_key
from app.services.validation import sniff_container
from app.services.workers import WorkerRecord, publish

from .conftest import Env, create_job, upload

KINDS = {"mp4": "mov", "mov": "mov", "mkv": "matroska", "webm": "matroska", "ts": "mpegts"}


def _probe(path: Path) -> object:
    return probe_video(path, kind=KINDS[path.suffix[1:]], scan_timing=True)


# --- sniffing and the demuxer choice -----------------------------------------


@pytest.mark.parametrize(("head", "expected"), [
    (b"\x00\x00\x00\x20ftypisom\x00\x00\x02\x00", "mp4"),
    (b"\x00\x00\x00\x14ftypqt  \x00\x00\x02\x00", "mov"),
    (b"\x00\x00\x00\x08wide\x00\x00\x00\x00mdat", "mov"),
    (b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84webm\x42\x87", "webm"),
    (b"\x1a\x45\xdf\xa3\xa3\x42\x86\x81\x01\x42\x82\x88matroska\x42\x87", "mkv"),
    ((b"\x47" + b"\x00" * 187) * 3, "ts"),
    ((b"\x00\x00\x00\x00\x47" + b"\x00" * 187) * 3, "ts"),
    (b"%PDF-1.7\n" + b"\x00" * 600, None),
    (b"\x47" + b"\x00" * 600, None),
    (b"RIFF\x00\x00\x00\x00AVI LIST", None),
    (b"", None),
])
def test_sniff_container(head, expected):
    assert sniff_container(head) == expected


def test_real_files_sniff_to_their_container(formats):
    for name, extension in (("mov", "mov"), ("hevc", "mkv"), ("vp9", "webm"), ("ts", "ts"), ("hevc10", "mp4")):
        assert sniff_container(formats[name].read_bytes()[:512]) == extension, name


def test_safe_input_args_only_allows_known_demuxers():
    assert safe_input_args("matroska") == ("-protocol_whitelist", "file", "-f", "matroska")
    assert safe_input_args("mpegts")[-1] == "mpegts"
    for kind in ("hls", "concat", "lavfi", "", "mp4"):
        with pytest.raises(ValueError):
            safe_input_args(kind)


# --- storage keys ---------------------------------------------------------------


def test_storage_keys_follow_the_container():
    for extension, demuxer in KINDS.items():
        key = new_storage_key("original", extension)
        assert re.fullmatch(rf"originals/[0-9a-f]{{2}}/[0-9a-f]{{32}}\.{extension}", key)
        assert key_demuxer(key) == demuxer
    assert key_content_type(new_storage_key("original", "mov")) == "video/quicktime"
    assert key_content_type(new_storage_key("original", "webm")) == "video/webm"
    assert key_content_type(new_storage_key("original", "ts")) == "video/mp2t"
    assert key_content_type(new_storage_key("processed")) == "video/mp4"
    with pytest.raises(ValueError):
        new_storage_key("processed", "mkv")
    with pytest.raises(ValueError):
        new_storage_key("original", "avi")
    token = "a" * 32
    for bad in (f"processed/aa/{token}.mkv", f"originals/aa/{token}.avi", f"originals/aa/{token}.MKV",
                f"originals/aa/{token}.mkv/../x"):
        with pytest.raises(StorageError):
            validate_key(bad)


# --- probe fields -----------------------------------------------------------------


def test_probe_reads_containers_codecs_and_audio(formats):
    mov, mkv, webm, ts = (_probe(formats[name]) for name in ("mov", "hevc", "vp9", "ts"))
    assert "mov" in mov.container.split(",") and mov.audio.codec == "pcm_s16le"
    assert mkv.container.startswith("matroska") and mkv.video_codec == "hevc" and mkv.audio.codec == "opus"
    assert webm.video_codec == "vp9"
    assert ts.container == "mpegts" and ts.audio.codec == "aac"
    for info in (mov, mkv, webm, ts):
        assert (info.width, info.height) == (320, 180) and not info.vfr and info.bit_depth == 8


def test_probe_colour_depth_and_hdr(formats):
    ten = _probe(formats["hevc10"])
    assert ten.bit_depth == 10 and not ten.hdr
    hdr = _probe(formats["hdr"])
    assert hdr.hdr and hdr.wide_gamut and hdr.needs_colour_conversion
    assert (hdr.color_transfer, hdr.color_primaries, hdr.color_space) == ("smpte2084", "bt2020", "bt2020nc")
    sdr = _probe(formats["mov"])
    assert not sdr.needs_colour_conversion


def test_probe_shape_fields(formats):
    interlaced = _probe(formats["interlaced"])
    assert interlaced.interlaced and interlaced.field_order in ("tt", "tb")
    anamorphic = _probe(formats["anamorphic"])
    assert anamorphic.sample_aspect_ratio == Fraction(4, 3)
    assert (anamorphic.width, anamorphic.display_width, anamorphic.display_height) == (240, 320, 180)
    rotated = _probe(formats["rotated"])
    assert rotated.rotation in (90, 270)
    assert (rotated.width, rotated.height) == (rotated.display_width, rotated.display_height) == (720, 1280)


def test_probe_timing_scan(formats):
    cfr = _probe(formats["mov"])
    assert cfr.timing.frames == 30 and not cfr.timing.vfr and cfr.timing.grid_error_ticks <= 1
    assert cfr.timing.grid_rate == 30
    assert _probe(formats["fps25"]).timing.grid_rate == 25
    vfr = _probe(formats["vfr"])
    assert vfr.vfr and vfr.timing.frames == 25


def test_timing_analysis_rules():
    tb = Fraction(1, 1000)
    # Matroska stores milliseconds: 29.97 FPS jitters by a tick and is still constant.
    ms = [round(i * 1001 / 30) for i in range(60)]
    timing = analyse_timing(list(reversed(ms)), tb, 29.97)
    assert not timing.vfr and timing.grid_rate == Fraction(30000, 1001) and timing.grid_error_ticks <= 1
    dropped = analyse_timing([0, 33, 67, 133, 167], tb, 30)
    assert dropped.vfr
    repeated = analyse_timing([0, 33, 33, 67], tb, 30)
    assert repeated.vfr
    missing = analyse_timing([0, None, 67], tb, 30)
    assert missing.missing_pts == 1


@pytest.mark.parametrize(("rate", "snapped"), [
    (23.9, Fraction(24000, 1001)), (24.0, 24), (25.02, 25), (29.6, Fraction(30000, 1001)), (30.0, 30),
    (48.0, 50), (59.94, Fraction(60000, 1001)), (60.0, 60), (120.0, 60), (12.0, Fraction(24000, 1001)),
])
def test_rate_snapping(rate, snapped):
    assert snap_rate(rate) == snapped


# --- geometry and the conform command ---------------------------------------------------


@pytest.mark.parametrize(("size", "engine", "factor", "target", "canvas", "content", "output"), [
    # Already a qualified canvas: unchanged behaviour.
    ((1280, 720), "gameplay", 1, 0, (1280, 720), Rect(0, 0, 1280, 720), (1280, 720)),
    ((1920, 1080), "gameplay", 1, 2160, (1920, 1080), Rect(0, 0, 1920, 1080), (3840, 2160)),
    # 4:3 is padded onto the 720p canvas; the output keeps 4:3 and the short edge is the target.
    ((960, 720), "gameplay", 1, 0, (1280, 720), Rect(160, 0, 960, 720), (960, 720)),
    ((960, 720), "gameplay", 1, 2160, (1280, 720), Rect(160, 0, 960, 720), (2880, 2160)),
    ((1440, 1080), "gameplay", 1, 1440, (1920, 1080), Rect(240, 0, 1440, 1080), (1920, 1440)),
    ((960, 720), "gameplay", 2, 0, (1280, 720), Rect(160, 0, 960, 720), (1920, 1440)),
    # Portrait is turned sideways for the model and back for delivery.
    ((1080, 1920), "gameplay", 1, 2160, (1920, 1080), Rect(0, 0, 1920, 1080), (2160, 3840)),
    ((720, 1280), "gameplay", 1, 0, (1280, 720), Rect(0, 0, 1280, 720), (720, 1280)),
    # Ultrawide: letterboxed onto 1440p.
    ((2560, 1080), "gameplay", 1, 0, (2560, 1440), Rect(0, 180, 2560, 1080), (2560, 1080)),
    # Small clips are padded, never upscaled before the model.
    ((640, 360), "gameplay", 1, 0, (1280, 720), Rect(320, 180, 640, 360), (640, 360)),
    # Standard keeps the source as it is.
    ((180, 320), "standard", 2, 0, (180, 320), Rect(0, 0, 180, 320), (360, 640)),
])
def test_plan_geometry(size, engine, factor, target, canvas, content, output):
    geometry = plan_geometry(*size, engine=engine, factor=factor, target=target)
    assert geometry is not None
    assert (geometry.canvas, geometry.content, geometry.output) == (canvas, content, output)
    assert min(geometry.output) == (target or min(geometry.output))


def test_plan_geometry_refuses_unqualified_exports():
    assert plan_geometry(2560, 1080, engine="gameplay", factor=1, target=1440) is None
    assert plan_geometry(3840, 2160, engine="gameplay", factor=2, target=0) is None
    assert plan_geometry(4096, 2160, engine="gameplay", factor=1, target=0) is None


def test_crop_maps_content_through_fractional_scale():
    geometry = plan_geometry(1440, 1080, engine="gameplay", factor=1, target=1440)
    assert geometry.canvas_output == (2560, 1440)
    assert geometry.crop == Rect(320, 0, 1920, 1440)
    assert conform.finalize_filters(_plan(geometry)) == "crop=1920:1440:320:0,setsar=1,format=yuv420p"


def _plan(geometry, **overrides):
    values = dict(reasons=("geometry",), geometry=geometry, rate=Fraction(30), deinterlace=False, tonemap=False,
                  colour=False, rotated=geometry.upright)
    values.update(overrides)
    return conform.ConformPlan(**values)


def test_conform_filters():
    portrait = plan_geometry(720, 1280, engine="gameplay", factor=1, target=0)
    assert build_filters(_plan(portrait)) == "transpose=clock,fps=30/1,format=yuv420p,setsar=1"
    assert conform.finalize_filters(_plan(portrait)) == "transpose=cclock,setsar=1,format=yuv420p"

    boxed = plan_geometry(960, 720, engine="gameplay", factor=1, target=0)
    graph = build_filters(_plan(boxed, deinterlace=True, rate=Fraction(30000, 1001)))
    assert graph.startswith("bwdif=mode=send_frame:")
    assert "fps=30000/1001,format=yuv420p,pad=1280:720:160:0" in graph
    assert "fillborders=left=160:right=160:top=0:bottom=0:mode=smear" in graph

    hdr = build_filters(_plan(boxed, tonemap=True, colour=True, colour_in=("smpte2084", "2020_ncl", "2020", "limited")))
    assert hdr.startswith("zscale=tin=smpte2084:min=2020_ncl:pin=2020:rin=limited:t=linear:npl=100,format=gbrpf32le,"
                          "zscale=p=709,tonemap=tonemap=hable:desat=0,zscale=t=709:m=709:r=limited,format=yuv420p")
    assert "sidedata=mode=delete:type=MASTERING_DISPLAY_METADATA" in hdr

    anamorphic = plan_geometry(320, 180, engine="standard", factor=2, target=0)
    graph = build_filters(_plan(anamorphic, rotated=(240, 180), anamorphic=True))
    assert graph.startswith("scale=320:180:flags=lanczos")


def test_conform_command_is_safe_and_video_only(formats, tmp_path):
    info = _probe(formats["hevc"])
    plan = plan_conform(info, kind="matroska", engine="gameplay", factor=1, target=0)
    command = conform.conform_command(plan, formats["hevc"], "matroska", tmp_path / "out.mp4")
    assert command[command.index("-i") - 4: command.index("-i")] == list(safe_input_args("matroska"))
    assert "-an" in command and command[command.index("-crf") + 1] == "10"
    assert command[command.index("-c:v") + 1] == "libx264" and command[-1] == str(tmp_path / "out.mp4")


@pytest.mark.parametrize(("name", "kind", "engine", "reasons"), [
    ("mov", "mov", "standard", ()),
    ("hevc", "matroska", "standard", ()),
    ("hevc10", "mov", "standard", ()),
    ("vfr", "mov", "standard", ("vfr",)),
    ("interlaced", "mov", "standard", ("interlaced",)),
    ("anamorphic", "mov", "standard", ("pixel-aspect",)),
    ("hdr", "mov", "standard", ("hdr", "pixel-format")),
    ("gameplay43", "matroska", "gameplay", ("container", "geometry")),
    ("rotated", "mov", "gameplay", ("rotation", "geometry")),
    ("genuine60", "mov", "gameplay", ()),
])
def test_conform_is_skipped_only_for_standard_sources(formats, name, kind, engine, reasons):
    info = _probe(formats[name])
    plan = plan_conform(info, kind=kind, engine=engine, factor=1 if engine == "gameplay" else 2, target=0)
    expected = tuple(reason for reason in reasons if engine == "gameplay" or reason != "pixel-format")
    assert plan.reasons == expected


def test_gameplay_refuses_rates_the_native_reader_cannot_take(formats):
    with pytest.raises(ProcessingError) as raised:
        plan_conform(_probe(formats["fps25"]), kind="mov", engine="gameplay", factor=1, target=0)
    assert raised.value.code == "UNSUPPORTED_FRAME_RATE"


def test_new_worker_codes_have_messages():
    for code in ("UNSUPPORTED_INTERLACED", "UNSUPPORTED_COLOR_MATRIX", "VARIABLE_COLOR", "VARIABLE_GEOMETRY",
                 "MISSING_PTS", "NVDEC_NV12_REQUIRED", "UNSUPPORTED_VIDEO_LAYOUT"):
        assert INPUT_ERRORS[code]


# --- conform + finalize on real files ----------------------------------------------------


def _round_trip(source: Path, kind: str, engine: str, factor: int, target: int, work: Path):
    """Conform, fake the engine (scale to the canvas output at 60 FPS), finalize. Returns (plan, mezzanine, final)."""
    info = probe_video(source, kind=kind, scan_timing=True)
    plan = plan_conform(info, kind=kind, engine=engine, factor=factor, target=target)
    assert plan.needed
    work.mkdir()
    ctx = EngineContext(input_path=source, output_path=work / "engine.mp4", work_dir=work, input_info=info,
                        input_kind=kind, preset="balanced", upscale_factor=factor, target_height=target)
    runner = FFmpegStandardEngine()
    mezzanine = conform.run_conform(runner, ctx, plan, work / "conformed.mp4")
    ctx.input_path, ctx.input_info, ctx.input_kind = work / "conformed.mp4", mezzanine, "mov"
    width, height = plan.geometry.canvas_output
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(ctx.input_path), "-vf", f"scale={width}:{height},fps=60",
                    "-c:v", "libx264", "-preset", "ultrafast", str(ctx.output_path)], check=True)
    final = conform.finalize(runner, ctx, plan, original=source, original_kind=kind, original_info=info,
                             destination=work / "delivered.mp4")
    return plan, mezzanine, final


def test_gameplay_conform_and_finalize_geometry(formats, tmp_path):
    # MKV/HEVC 4:3 with Opus: padded to 1280x720, cropped back, Opus re-encoded to AAC.
    plan, mezzanine, final = _round_trip(formats["gameplay43"], "matroska", "gameplay", 1, 2160, tmp_path / "a")
    assert (mezzanine.width, mezzanine.height, mezzanine.video_codec, mezzanine.bit_depth) == (1280, 720, "h264", 8)
    assert not mezzanine.vfr and mezzanine.timing.grid_error_ticks <= 1 and mezzanine.audio is None
    assert (final.width, final.height, final.frame_rate) == (2880, 2160, 60)
    assert final.audio.codec == "aac"

    # Display-rotated portrait MP4: sideways for the model, upright again in the delivery.
    plan, mezzanine, final = _round_trip(formats["rotated"], "mov", "gameplay", 2, 0, tmp_path / "b")
    assert plan.geometry.transpose and (mezzanine.width, mezzanine.height, mezzanine.rotation) == (1280, 720, 0)
    assert (final.width, final.height, final.rotation) == (1440, 2560, 0)
    assert final.audio.codec == "aac"


def test_standard_conform_of_mov_vfr_and_interlaced(formats, tmp_path):
    for name, kind in (("vfr", "mov"), ("interlaced", "mov"), ("anamorphic", "mov")):
        plan, mezzanine, final = _round_trip(formats[name], kind, "standard", 2, 0, tmp_path / name)
        assert not mezzanine.vfr and not mezzanine.interlaced and mezzanine.square_pixels
        assert (final.width, final.height) == plan.geometry.output
    assert plan.geometry.output == (640, 360)  # Anamorphic 240x180 at 4:3 pixels is 320x180 on screen.


# --- the API and full jobs ---------------------------------------------------------------


@pytest.mark.parametrize(("name", "extension", "content_type", "codec"), [
    ("mov", "mov", "video/quicktime", "h264"),
    ("hevc", "mkv", "video/x-matroska", "hevc"),
    ("vp9", "webm", "video/webm", "vp9"),
    ("ts", "ts", "video/mp2t", "h264"),
    ("hevc10", "mp4", "video/mp4", "hevc"),
])
def test_uploads_accept_capture_formats(env: Env, client, formats, name, extension, content_type, codec):
    response = upload(client, formats[name], f"clip.{extension}")
    assert response.status_code == 201, response.text
    assert response.json()["videoCodec"] == codec
    with session_scope(env.sessions) as session:
        asset = session.scalars(select(MediaAsset)).one()
    assert asset.storage_key.endswith(f".{extension}") and asset.content_type == content_type
    content = client.get(f"/api/v1/uploads/{response.json()['id']}/content")
    assert content.headers["content-type"].startswith(content_type)


def test_upload_stores_the_upright_square_pixel_size(client, formats):
    assert (upload(client, formats["anamorphic"]).json()["width"]) == 320
    env_rotated = upload(client, formats["rotated"], mode="gameplay").json()
    assert (env_rotated["width"], env_rotated["height"]) == (720, 1280)


def test_unsupported_codec_is_still_rejected(env: Env, client, formats):
    response = upload(client, formats["mpeg4"])
    assert response.status_code == 422 and response.json()["code"] == "UNSUPPORTED_CODEC"
    assert "HEVC" in response.json()["message"]


@pytest.mark.parametrize(("name", "size"), [
    ("mov", (640, 360)),       # MOV + PCM: no conform; PCM re-encoded to AAC.
    ("hevc", (640, 360)),      # MKV/HEVC + Opus: no conform; read with the Matroska demuxer.
    ("rotated", (1440, 2560)),  # Display-rotated portrait: delivered upright.
])
def test_standard_job_on_capture_formats(env: Env, client, formats, name, size):
    body = upload(client, formats[name]).json()
    job = create_job(client, body["id"], upscaleFactor=2)
    assert job.status_code == 201, job.text
    assert tuple(job.json()["plannedOutput"].values()) == size
    env.work()
    finished = client.get(f"/api/v1/jobs/{job.json()['id']}").json()
    assert finished["status"] == "COMPLETED", finished
    assert (finished["output"]["width"], finished["output"]["height"]) == size
    assert finished["output"]["audio"]["codec"] == "aac"


def test_standard_job_on_vfr_conforms_and_keeps_shape(env: Env, client, formats):
    body = upload(client, formats["vfr"]).json()
    job = create_job(client, body["id"], upscaleFactor=2).json()
    env.work()
    finished = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert finished["status"] == "COMPLETED", finished
    assert finished["output"]["frameRate"] == 30
    with session_scope(env.sessions) as session:
        events = session.get(EnhancementJob, uuid.UUID(job["id"])).events
        completed = [event for event in events if event.to_status == "COMPLETED"]
    assert completed and completed[0].data["conform"]["reasons"] == ["vfr"]


def _fake_worker(tmp_path: Path, profiles: list[QualifiedInput], *, fail_code: str | None = None) -> str:
    cli = tmp_path / "forge-interpolate"
    raw = [{"size": [p.width, p.height], "upscale_factor": p.upscale_factor, "target_height": p.target_height,
            "inference": "rife425-fp32", "model_sha256": "a" * 64, "encoder_qp": 18, "peak_above_idle_mib": 100}
           for p in profiles]
    cli.write_text(f"""#!{sys.executable}
import json, subprocess, sys
from pathlib import Path

if sys.argv[1] == "capabilities":
    print(json.dumps({{"available": True, "gpu": {{"free_mib": 4096}}, "qualified_profiles": {json.dumps(raw)}}}))
    sys.exit(0)
run = json.loads(Path(sys.argv[2]).read_text())
if {fail_code!r}:
    print(json.dumps({{"status": "failed", "error_code": {fail_code!r}, "error": {fail_code!r}}}))
    sys.exit(1)
assert run["source_container"] == "mov"
probe = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-of", "json", run["source"]],
                                  capture_output=True, check=True).stdout)
video = [s for s in probe["streams"] if s["codec_type"] == "video"][0]
w, h, f, t = video["width"], video["height"], run["upscale_factor"], run["target_height"]
size = (t * 16 // 9, t) if t else (w * f, h * f)
subprocess.run(["ffmpeg", "-v", "error", "-i", run["source"], "-vf", f"scale={{size[0]}}:{{size[1]}},fps=60",
                "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "copy", run["destination"]], check=True)
print(json.dumps({{"status": "completed"}}))
""")
    cli.chmod(0o700)
    return str(cli)


@pytest.mark.parametrize(("name", "requested", "profile", "expected"), [
    ("rotated", {"targetHeight": 1440}, QualifiedInput(1280, 720, 2), (1440, 2560)),
    ("gameplay43", {"upscaleFactor": 1}, QualifiedInput(1280, 720, 1), (960, 720)),
    ("mov", {"upscaleFactor": 1}, QualifiedInput(1280, 720, 1), (320, 180)),
])
def test_gameplay_job_conforms_portrait_and_4x3(env: Env, client, tmp_path, formats, name, requested, profile, expected):
    uploaded = upload(client, formats[name], mode="gameplay")
    assert uploaded.status_code == 201, uploaded.text
    publish(env.redis, WorkerRecord(worker_id="gpu", engines=["gameplay"], gameplay_inputs=[profile]))
    env.settings.gameplay_worker_path = _fake_worker(tmp_path, [profile])
    job = create_job(client, uploaded.json()["id"], mode="gameplay", **requested)
    assert job.status_code == 201, job.text
    assert tuple(job.json()["plannedOutput"].values()) == expected
    SimpleWorker([queue_name_for(env.settings, "gameplay", profile)], connection=env.redis).work(
        burst=True, logging_level="WARNING")
    finished = client.get(f"/api/v1/jobs/{job.json()['id']}").json()
    assert finished["status"] == "COMPLETED", finished
    output = finished["output"]
    assert (output["width"], output["height"], output["frameRate"]) == (*expected, 60)
    assert output["audio"]["codec"] == "aac"


def test_genuine_60_falls_back_to_filtering_without_interpolation(env: Env, client, tmp_path, formats):
    profile = QualifiedInput(1280, 720, 1)
    uploaded = upload(client, formats["genuine60"], mode="gameplay").json()
    publish(env.redis, WorkerRecord(worker_id="gpu", engines=["gameplay"], gameplay_inputs=[profile]))
    env.settings.gameplay_worker_path = _fake_worker(tmp_path, [profile], fail_code="GENUINE_60")
    job = create_job(client, uploaded["id"], mode="gameplay", upscaleFactor=1).json()
    SimpleWorker([queue_name_for(env.settings, "gameplay", profile)], connection=env.redis).work(
        burst=True, logging_level="WARNING")
    finished = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert finished["status"] == "COMPLETED", finished
    assert (finished["output"]["width"], finished["output"]["height"], finished["output"]["frameRate"]) == (1280, 720, 60)
    with session_scope(env.sessions) as session:
        events = session.get(EnhancementJob, uuid.UUID(job["id"])).events
        data = [event.data for event in events if event.to_status == "COMPLETED"][0]
    assert data["route"] == "genuine-60-filtered" and "hqdn3d" in data["filters"]
