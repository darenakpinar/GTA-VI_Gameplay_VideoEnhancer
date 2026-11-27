"""Stateless local-file job adapter. Pixel buffers never enter Python."""

import argparse
import csv
import hashlib
import json
import math
import os
import re
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import uuid
from fractions import Fraction
from pathlib import Path

DEMUXERS = ("mov", "matroska", "mpegts")


def safe_input(kind="mov"):
    """Local files only, with the demuxer the API recorded for the file. Never auto-detected."""
    if kind not in DEMUXERS:
        raise ValueError("UNSUPPORTED_CONTAINER")
    return ["-protocol_whitelist", "file", "-f", kind]


SAFE_INPUT = safe_input()
COPY_AUDIO = {"aac", "alac", "mp3", "ac3", "eac3"}
SIZES = [(1280, 720), (1920, 1080), (2560, 1440), (3840, 2160)]


def output_size(config, width, height):
    factor = config.get("upscale_factor", 1)
    target = config.get("target_height", 0)
    if type(factor) is not int or factor not in (1, 2):
        raise ValueError("UNSUPPORTED_UPSCALE_FACTOR")
    if type(target) is not int or target not in (0, 1440, 2160) or (target and factor != 1):
        raise ValueError("UNSUPPORTED_OUTPUT_TARGET")
    if target:
        if (width, height) not in ((1280, 720), (1920, 1080)):
            raise ValueError("UNSUPPORTED_UPSCALE_GEOMETRY")
        return target * 16 // 9, target
    if factor == 2 and (width, height) != (1280, 720):
        raise ValueError("UNSUPPORTED_UPSCALE_GEOMETRY")
    return width * factor, height * factor


def digest(path):
    value = hashlib.sha256()
    with open(path, "rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def execute(args, **kwargs):
    # Inherit our process group for interactive interrupts. Explicitly reap on SIGTERM.
    with subprocess.Popen(
        args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        **kwargs,
    ) as proc:
        try:
            out, err = proc.communicate()
        except BaseException:
            proc.kill()
            proc.wait()
            raise
    if proc.returncode:
        raise RuntimeError(err.strip()[-2000:] or f"{args[0]} exited {proc.returncode}")
    return out


def streams(path, kind="mov"):
    return json.loads(
        execute(
            [
                "ffprobe",
                "-v",
                "error",
                *safe_input(kind),
                "-show_streams",
                "-of",
                "json",
                "-i",
                str(path),
            ]
        )
    )["streams"]


def gpu():
    fields = "uuid,name,driver_version,memory.total,memory.used"
    rows = list(
        csv.reader(
            execute(
                ["nvidia-smi", "--query-gpu=" + fields, "--format=csv,noheader,nounits"]
            ).splitlines(),
            skipinitialspace=True,
        )
    )
    if len(rows) != 1:
        raise ValueError("Expose exactly one NVIDIA GPU per worker")
    uid, name, driver, total, used = rows[0]
    return dict(
        uuid=uid,
        name=name,
        driver=driver,
        total_mib=int(total),
        used_mib=int(used),
        free_mib=int(total) - int(used),
    )


def image_digest():
    value = os.environ.get("FORGE_IMAGE_DIGEST", "")
    return value if re.fullmatch(r"sha256:[a-f0-9]{64}", value) else None


def capabilities():
    try:
        device = gpu()
    except (OSError, RuntimeError, ValueError) as err:
        return {"available": False, "reason": str(err), "qualified_profiles": []}
    # A qualification is per device, immutable artifact, runtime and image.
    profiles = []
    for path in Path(os.environ.get("FORGE_QUALIFICATIONS", "/qualifications")).glob(
        "*.json"
    ):
        try:
            profile = json.loads(path.read_text())
            config = profile["profile"]
            w, h = config["size"]
            target = output_size(config, w, h)
            batch = config.get("batch_size", 1)
            if type(batch) is not int or batch not in (1, 2, 4):
                continue
            if (w, h) not in SIZES or config["inference"] not in ("rife425-fp32", "rife425-mixed", "rife425-trt-fp16"):
                continue
            if type(config["peak_above_idle_mib"]) is not int or config["peak_above_idle_mib"] <= 0:
                continue
        except (OSError, TypeError, ValueError, KeyError):
            continue
        if (
            profile.get("qualified")
            and profile.get("gpu_uuid") == device["uuid"]
            and profile.get("driver") == device["driver"]
            and image_digest()
            and profile.get("image_digest") == image_digest()
        ):
            model = (
                Path(os.environ.get("FORGE_MODELS", "/models"))
                / f"{config['inference']}-{w}x{h}.pt"
            )
            try:
                if model.is_file() and digest(model) == config["model_sha256"]:
                    profiles.append(dict(config, output_size=list(target)))
            except (OSError, KeyError):
                continue
    runnable = bool(shutil.which("forge-render") and shutil.which("forge-inspect"))
    return {
        "available": runnable and bool(profiles),
        "runtime_available": runnable,
        "gpu": device,
        "qualified_profiles": profiles,
    }


def atomic_json(path, data):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
        json.dump(data, stream, indent=2, allow_nan=False)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(stream.name, path)


def cost(attempts):
    minutes = sum(
        a.get("input_minutes", 0) for a in attempts if a["status"] == "completed"
    )
    if not minutes or any(
        a.get("hourly_rate") is None or a.get("reserved_gpu_seconds") is None
        for a in attempts
    ):
        return None
    return (
        sum(a["reserved_gpu_seconds"] * a["hourly_rate"] / 3600 for a in attempts)
        / minutes
    )


def remux(source, rendered, destination, metadata, start, kind="mov"):
    audio = [s for s in metadata if s["codec_type"] == "audio"]
    args = [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-xerror",
        "-copyts",
        "-itsoffset",
        f"{float(start):.9f}",
        *SAFE_INPUT,
        "-i",
        str(rendered),
        *safe_input(kind),
        "-i",
        str(source),
        "-map",
        "0:v:0",
        "-map",
        "1:a?",
        "-c:v",
        "copy",
    ]
    for i, stream in enumerate(audio):
        args += [f"-c:a:{i}", "copy" if stream["codec_name"] in COPY_AUDIO else "aac"]
    execute(
        args
        + [
            "-avoid_negative_ts",
            "disabled",
            "-movflags",
            "+faststart",
            str(destination),
        ]
    )


def verify(source_streams, path, info, *, upscale_factor=1, target_height=0):
    result = streams(path)
    (video,) = [s for s in result if s["codec_type"] == "video"]
    (source_video,) = [s for s in source_streams if s["codec_type"] == "video"]
    multiplier = 2 if info["phase"] == -1 else 1
    rate = Fraction(info["rate_num"] * multiplier, info["rate_den"])
    tolerance = 1 / rate
    width, height = output_size(dict(upscale_factor=upscale_factor, target_height=target_height), info["width"], info["height"])
    if (
        video["codec_name"] != "h264"
        or (video["width"], video["height"]) != (width, height)
        or Fraction(video["avg_frame_rate"]) != rate
        or int(video["nb_frames"]) != info["frames"] * multiplier
    ):
        raise ValueError("OUTPUT_GEOMETRY_OR_TIMING")
    start = Fraction(info["first_pts"] * info["tb_num"], info["tb_den"])
    duration = Fraction(info["frames"] * info["rate_den"], info["rate_num"])
    if (
        abs(Fraction(video["start_time"]) - start) > tolerance
        or abs(Fraction(video["duration"]) - duration) > tolerance
    ):
        raise ValueError("OUTPUT_VIDEO_TIMELINE")
    for key in (
        "color_range",
        "color_space",
        "color_transfer",
        "color_primaries",
        "sample_aspect_ratio",
    ):
        if (
            source_video.get(key) not in (None, "unknown", "N/A")
            and video.get(key) != source_video[key]
        ):
            raise ValueError("OUTPUT_COLOR_OR_ASPECT: " + key)
    original = [s for s in source_streams if s["codec_type"] == "audio"]
    delivered = [s for s in result if s["codec_type"] == "audio"]
    if len(original) != len(delivered):
        raise ValueError("AUDIO_TRACK_COUNT")
    for a, b in zip(original, delivered):
        if a["channels"] != b["channels"]:
            raise ValueError("AUDIO_CHANNEL_COUNT")
        original_start = Fraction(a["start_time"])
        output_start = Fraction(b["start_time"])
        original_end = original_start + Fraction(a["duration"])
        output_end = output_start + Fraction(b["duration"])
        if (
            max(abs(original_start - output_start), abs(original_end - output_end))
            > tolerance
        ):
            raise ValueError("AUDIO_TIMELINE")
    execute(
        [
            "ffmpeg",
            "-v",
            "error",
            "-xerror",
            *SAFE_INPUT,
            "-i",
            str(path),
            "-map",
            "0:v:0",
            "-map",
            "0:a?",
            "-f",
            "null",
            "-",
        ]
    )
    return {
        "video_start": video["start_time"],
        "video_duration": video["duration"],
        "frames": int(video["nb_frames"]),
        "rate": str(rate),
        "width": video["width"],
        "height": video["height"],
        "audio": [
            {k: s.get(k) for k in ("codec_name", "start_time", "duration")}
            for s in delivered
        ],
    }


def admit(job, size, caps):
    target = output_size(job, *size)
    for profile in caps["qualified_profiles"]:
        if (
            profile["size"] == size
            and profile["model_sha256"] == job["model_sha256"]
            and profile["inference"] == job["profile"]
            and profile["encoder_qp"] == job["encoder_qp"]
            and output_size(profile, *size) == target
        ):
            # Reserve the measured incremental high-water mark plus 10% headroom.
            if caps["gpu"]["free_mib"] < math.ceil(
                profile["peak_above_idle_mib"] * 1.1
            ):
                raise ValueError("INSUFFICIENT_FREE_VRAM")
            return profile.get("batch_size", 1)
    raise ValueError("UNQUALIFIED_GPU_PROFILE")


def process(job, report, scratch, destination, qualification=False):
    if job["version"] != 1 or job["profile"] not in (
        "rife425-fp32",
        "rife425-mixed",
        "rife425-trt-fp16",
    ):
        raise ValueError("UNSUPPORTED_JOB")
    qp = job["encoder_qp"]
    if type(qp) is not int or not 0 <= qp <= 51:
        raise ValueError("INVALID_ENCODER_QP")
    # The API conforms every source to MP4 first: forge-inspect and forge-render open it with the mov demuxer.
    kind = job.get("source_container", "mov")
    if kind != "mov":
        raise ValueError("UNSUPPORTED_CONTAINER")
    source = Path(job["source"]).resolve(strict=True)
    if destination.exists() or source == destination:
        raise ValueError("OUTPUT_EXISTS")
    staged = scratch / "input.mp4"
    shutil.copyfile(source, staged)
    if digest(staged) != job["source_sha256"]:
        raise ValueError("SOURCE_DIGEST_MISMATCH")
    metadata = streams(staged, kind)
    videos = [s for s in metadata if s["codec_type"] == "video"]
    if len(videos) != 1 or any(
        d.get("rotation", 0) for d in videos[0].get("side_data_list", [])
    ):
        raise ValueError("UNSUPPORTED_VIDEO_LAYOUT")
    width, height = videos[0]["width"], videos[0]["height"]
    if (width, height) not in SIZES:
        raise ValueError("UNSUPPORTED_GEOMETRY")
    output_width, output_height = output_size(job, width, height)
    if videos[0]["codec_name"] not in ("h264", "hevc"):
        raise ValueError("UNSUPPORTED_CODEC")
    if videos[0].get("color_transfer") in ("smpte2084", "arib-std-b67"):
        raise ValueError("UNSUPPORTED_HDR")
    batch = job.get("benchmark_batch", 1) if qualification else admit(job, [width, height], capabilities())
    root = Path(os.environ.get("FORGE_MODELS", "/models"))
    name = f"{job['profile']}-{width}x{height}"
    artifact = root / (name + ".pt")
    manifest = json.loads((root / (name + ".json")).read_text())
    if (
        digest(artifact) != job["model_sha256"]
        or manifest["sha256"] != job["model_sha256"]
        or manifest["profile"] != job["profile"]
        or not manifest["reference_validated"]
        or manifest["size"] != [width, height]
    ):
        raise ValueError("MODEL_DIGEST_OR_PROFILE_MISMATCH")
    if type(batch) is not int or batch not in (0, 1, 2, 4) or (
        batch == 0 and not qualification
    ) or (batch > 1 and batch not in manifest.get("validated_batches", [1])):
        raise ValueError("UNVALIDATED_RENDER_BATCH")
    report["batch_size"] = batch
    report["model"] = manifest
    device = gpu()
    report["gpu"] = device
    if job["profile"].endswith("fp16") and manifest["gpu"] != device["name"]:
        raise ValueError("INCOMPATIBLE_TRT_GPU")
    peak = device["used_mib"]
    stop = threading.Event()

    def sample():
        nonlocal peak
        while not stop.wait(0.25):
            try:
                peak = max(peak, gpu()["used_mib"])
            except (ValueError, OSError, RuntimeError):
                report["telemetry_incomplete"] = True
                return

    monitor = threading.Thread(target=sample, daemon=True)
    monitor.start()
    try:
        preflight = time.monotonic()
        info = json.loads(execute(["forge-inspect", "--cuda", str(staged)]))
        report.update(
            input=info,
            input_minutes=info["frames"] * info["rate_den"] / info["rate_num"] / 60,
        )
        report["preflight_seconds"] = time.monotonic() - preflight
        report["input_audio"] = [
            {k: s.get(k) for k in ("codec_name", "start_time", "duration")}
            for s in metadata
            if s["codec_type"] == "audio"
        ]
        video = scratch / "video.mp4"
        env = dict(os.environ, FORGE_RENDER_BATCH=str(batch))
        if job["profile"].endswith("fp16"):
            import torch_tensorrt

            library = Path(torch_tensorrt.__file__).parent / "lib/libtorchtrt.so"
            env["LD_PRELOAD"] = str(library) + " " + env.get("LD_PRELOAD", "")
        report["stages"] = json.loads(
            execute(
                [
                    "forge-render",
                    str(staged),
                    str(video),
                    str(artifact),
                    str(info["phase"]),
                    str(info["frames"]),
                    str(qp),
                    str(output_width),
                    str(output_height),
                ],
                env=env,
            )
        )
        result = scratch / "delivered.mp4"
        start = Fraction(info["first_pts"] * info["tb_num"], info["tb_den"])
        remux(staged, video, result, metadata, start, kind)
        report["output"] = verify(
            metadata, result, info, upscale_factor=job.get("upscale_factor", 1), target_height=job.get("target_height", 0)
        )
        report["output_bytes"] = result.stat().st_size
        report["output_sha256"] = digest(result)
        # Scratch is on destination filesystem. link is atomic and refuses overwrite.
        os.link(result, destination)
    finally:
        stop.set()
        monitor.join()
        report["peak_device_used_mib_sampled"] = peak


def run(job, *, qualification=False):
    start = time.monotonic()
    report_dir = Path(os.environ.get("FORGE_REPORT_DIR", "forge-reports"))
    report_dir.mkdir(parents=True, exist_ok=True)
    path = report_dir / (uuid.uuid4().hex + ".json")
    hourly = os.environ.get("FORGE_GPU_HOURLY_RATE")
    rate = float(hourly) if hourly else None
    if rate is not None and (not math.isfinite(rate) or rate < 0):
        raise ValueError("Invalid hourly GPU rate")
    report = dict(
        job=job,
        status="running",
        hourly_rate=rate,
        image_digest=image_digest(),
        started_unix=time.time(),
    )
    atomic_json(path, report)
    try:
        destination = Path(job["destination"]).absolute()
        with tempfile.TemporaryDirectory(
            dir=destination.parent, prefix=".forge-"
        ) as scratch:
            process(job, report, Path(scratch), destination, qualification)
        report["status"] = "completed"
    except (Exception, KeyboardInterrupt) as err:
        message = str(err) or "cancelled"
        code = message.splitlines()[-1]
        if isinstance(err, KeyboardInterrupt):
            code = "CANCELLED"
        elif "out of memory" in message.lower():
            code = "GPU_OUT_OF_MEMORY"
        elif not re.fullmatch("[A-Z][A-Z0-9_]+", code):
            code = "PROCESSING_FAILED"
        report.update(status="failed", error=message, error_code=code)
    finally:
        report.update(
            wall_seconds=time.monotonic() - start,
            reserved_gpu_seconds=time.monotonic() - start,
        )
        report["gpu_cost_per_delivered_minute"] = cost([report])
        atomic_json(path, report)
    return report


def main():
    parser = argparse.ArgumentParser()
    subs = parser.add_subparsers(dest="cmd", required=True)
    subs.add_parser("capabilities")
    subs.add_parser("cost").add_argument("attempt_dir", type=Path)
    subs.add_parser("run").add_argument("job", type=Path)
    args = parser.parse_args()
    if args.cmd == "cost":
        attempts = [json.loads(p.read_text()) for p in args.attempt_dir.glob("*.json")]
        print(
            json.dumps(
                {
                    "attempts": len(attempts),
                    "gpu_cost_per_delivered_minute": cost(attempts),
                }
            )
        )
        return 0
    if args.cmd == "capabilities":
        print(json.dumps(capabilities()))
        return 0

    def cancel(*_):
        raise KeyboardInterrupt("cancelled")

    signal.signal(signal.SIGTERM, cancel)
    report = run(json.loads(args.job.read_text()))
    print(json.dumps(report))
    return int(report["status"] != "completed")
