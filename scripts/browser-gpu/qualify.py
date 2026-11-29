"""Qualify local rendering on this machine.

Release gate: one warm-up and three serial 30-second exports per input/output profile at
100% effort, each verified with FFprobe and checked for colour against the source.
Effort sweep: the same short clip at each effort (default 25, 50, 100) plus one run that
drops from 100% to 25% a third of the way in, reporting pacing and time-estimate error.
"""
import argparse
import hashlib
import json
import os
import platform
import re
import statistics
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path

BENCHMARK = "scripts/browser-gpu/benchmark.mjs"
# Re-encoded source frames must stay this close to the source (dB). A BT.601/BT.709
# matrix or full/limited range mix-up costs well over 10 dB in at least one plane.
MIN_PSNR = {"y": 38.0, "u": 40.0, "v": 40.0}
MIN_PSNR_UPSCALED = {"y": 32.0, "u": 36.0, "v": 36.0}
# Per-video cleanup and sharpening change pixels on purpose, so filtered exports are held
# to looser floors; the level check still catches colour errors (the sRGB transfer bug
# lifted mid-tones by up to 10 code values).
MIN_PSNR_FILTERED = {"y": 28.0, "u": 34.0, "v": 34.0}
MAX_LEVEL_SHIFT = 1.0  # mean code-value difference per plane
EXPECTED_TAGS = dict(color_primaries="bt709", color_transfer="bt709", color_space="bt709", color_range="tv")


def probe(path):
    return json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(path)]))["streams"]


def video_stream(path):
    video, = [t for t in probe(path) if t["codec_type"] == "video"]
    return video


def audio_hash(path, index):
    return subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-map", f"0:a:{index}", "-c", "copy",
                                    "-f", "hash", "-hash", "sha256", "-"], text=True).strip()


def verify(source, result, height):
    inputs, outputs = probe(source), probe(result)
    video, = [t for t in inputs if t["codec_type"] == "video"]
    after, = [t for t in outputs if t["codec_type"] == "video"]
    count = int(after["nb_frames"])
    rate = Fraction(after["avg_frame_rate"])
    if (after["width"], after["height"], after["codec_name"]) != (height * 16 // 9, height, "h264") or count != 2*int(video["nb_frames"]) or rate != 2*Fraction(video["avg_frame_rate"]):
        raise ValueError("FFprobe found an incorrect video track")
    audio = [t for t in inputs if t["codec_type"] == "audio"]
    copied = [t for t in outputs if t["codec_type"] == "audio"]
    if len(copied) != len(audio):
        raise ValueError("Audio track count changed")
    for index, (a, b) in enumerate(zip(audio, copied)):
        if audio_hash(source, index) != audio_hash(result, index):
            raise ValueError("AAC packet payload changed")
        for end in (False, True):
            def offset(v, track):
                return float(v["start_time"]) - float(track["start_time"]) + (float(v["duration"])-float(track["duration"]) if end else 0)
            if abs(offset(video, a)-offset(after, b)) > 1/float(rate)+1e-5:
                raise ValueError("A/V offset changed by more than one frame")
    return count


def compare(source, result, height, metric):
    """Compare each source frame with its even (source-time) output frame at export size.
    Upscaled exports are compared with a Catmull-Rom resize of the source, the same kernel
    the browser uses, so only colour handling and encoding remain."""
    width = height * 16 // 9
    graph = (f"[0:v]setpts=N/TB,scale={width}:{height}:flags=bicubic:param0=0:param1=0.5,format=yuv420p[s];"
             f"[1:v]select='not(mod(n\\,2))',setpts=N/TB,format=yuv420p[o];[s][o]{metric}")
    log = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(source), "-i", str(result),
                          "-lavfi", graph, "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
    line = [l for l in log.splitlines() if f"] {metric.upper()} " in l][-1]
    return {k.lower(): float(v) for k, v in re.findall(r"\b([YUVyuv]|All|average):(-?[\d.]+|inf)", line)}


def levels(source, result, height):
    """Mean Y/U/V of the source (resized like compare()) and of the even output frames."""
    width = height * 16 // 9
    with tempfile.TemporaryDirectory() as work:
        files = [Path(work) / "source.txt", Path(work) / "result.txt"]
        graph = (f"[0:v]setpts=N/TB,scale={width}:{height}:flags=bicubic:param0=0:param1=0.5,format=yuv420p,"
                 f"signalstats,metadata=print:file={files[0]}[a];"
                 f"[1:v]select='not(mod(n\\,2))',setpts=N/TB,format=yuv420p,signalstats,metadata=print:file={files[1]}[b]")
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(source), "-i", str(result), "-filter_complex", graph,
                        "-map", "[a]", "-f", "null", "-", "-map", "[b]", "-f", "null", "-"], check=True)
        means = []
        for file in files:
            text = file.read_text()
            means.append({plane.lower(): statistics.fmean(float(v) for v in re.findall(rf"lavfi\.signalstats\.{plane}AVG=([\d.]+)", text))
                          for plane in "YUV"})
    return {plane: means[1][plane] - means[0][plane] for plane in "yuv"}


def colour(source, result, height, filtered=False, graded=False):
    after, before = video_stream(result), video_stream(source)
    tags = {key: after.get(key, "unknown") for key in EXPECTED_TAGS}
    # Exports keep the source's tagged colour description; untagged HD sources mean BT.709.
    expected = {key: before.get(key) if before.get(key) not in (None, "unknown") else value
                for key, value in EXPECTED_TAGS.items()}
    psnr = compare(source, result, height, "psnr")
    ssim = compare(source, result, height, "ssim")
    shift = levels(source, result, height)
    floor = MIN_PSNR_FILTERED if filtered else MIN_PSNR if height == int(before["height"]) else MIN_PSNR_UPSCALED
    problems = [f"{key}={tags[key]} (expected {value})" for key, value in expected.items() if tags[key] != value]
    # The cinematic grade changes levels and colour on purpose: keep only the tag checks.
    if not graded:
        problems += [f"PSNR {plane}={psnr[plane]:.1f} dB < {minimum}" for plane, minimum in floor.items() if psnr[plane] < minimum]
        problems += [f"mean {plane} shifted {value:+.2f}" for plane, value in shift.items() if abs(value) > MAX_LEVEL_SHIFT]
    return dict(tags=tags, psnr=psnr, ssim=ssim, level_shift=shift, filtered=filtered, graded=graded, passed=not problems,
                problems=problems)


def eta_error(events, frames, fraction):
    point = next((e for e in events if e.get("completed", 0) >= frames * fraction and e.get("eta") is not None), None)
    if point is None:
        raise ValueError(f"No time estimate at {fraction:.0%}")
    actual = (events[-1]["ms"] - point["ms"]) / 1000
    return abs(point["eta"] - actual) / actual


FILTERS = "auto"


def render(source, target, effort, dest, change=None):
    command = ["node", BENCHMARK, str(source), str(target), str(effort), str(dest)] + ([change] if change else [])
    subprocess.run(command, check=True, timeout=3 * 3600, env={**os.environ, "FILTERS": FILTERS})
    return json.loads(Path(str(dest) + ".json").read_text())


def attempt(row, source, target, effort, dest, change=None, eta_at=0.5, check_colour=True):
    try:
        raw = render(source, target, effort, dest, change)
        frames = verify(source, dest, target)
        last = raw["events"][-1]
        # Throughput over the rendering stage; model load and warm-up are reported separately.
        begin = next(e["ms"] for e in raw["events"] if e["stage"] == "Rendering")
        row.update(passed=True, frames=frames, wall_seconds=last["ms"] / 1000, setup_seconds=begin / 1000,
                   render_seconds=(last["ms"] - begin) / 1000, fps=frames * 1000 / (last["ms"] - begin),
                   eta_relative_error=eta_error(raw["events"], frames, eta_at), cuts=last.get("cuts"),
                   model_digest=last["sha256"], parity_mae=last.get("parityMAE"), browser=raw["browser"],
                   gpu=raw.get("device") or raw.get("architecture"), filters=last.get("filters"))
        if check_colour:
            strengths = {k: v for k, v in (last.get("filters") or {}).items() if k != "measured"}
            row["colour"] = colour(source, dest, target, filtered=any(strengths.values()),
                                   graded=last.get("style") == "cinematic")
            if not row["colour"]["passed"]:
                row.update(passed=False, error="; ".join(row["colour"]["problems"]))
    except (OSError, ValueError, KeyError, IndexError, subprocess.SubprocessError) as exc:
        row.update(passed=False, error=str(exc))
    return row


def trim(source, seconds, dest):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(source), "-t", str(seconds), "-map", "0:v:0", "-map", "0:a?",
                    "-c:v", "libx264", "-crf", "14", "-preset", "fast", "-pix_fmt", "yuv420p", "-colorspace", "bt709",
                    "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-c:a", "copy", str(dest)], check=True)
    return dest


def gate(args, report, save):
    for source in (args.source720, args.source1080):
        v = video_stream(source)
        if abs(float(v["duration"]) - 30) > 0.035:
            raise ValueError("Qualification requires a 30-second source")
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        for target in (v["height"], 1440, 2160):
            for index in range(4):
                name = f'{v["height"]}-to-{target}-{index}'
                row = dict(kind="gate", input=v["height"], target=target, effort=100, warmup=index == 0, source_sha256=digest)
                report["attempts"].append(attempt(row, source, target, 100, args.output / (name + ".mp4")))
                save()
                if not row["passed"]:
                    break
    measured = [r["eta_relative_error"] for r in report["attempts"] if r["kind"] == "gate" and r.get("passed") and not r["warmup"]]
    report["median_midpoint_eta_error"] = statistics.median(measured) if measured else None


def sweep(args, report, save):
    clip = trim(args.source720, args.sweep_seconds, args.output / "sweep-source.mp4")
    height = int(video_stream(clip)["height"])
    rows = {}
    for effort in sorted(set(args.efforts), reverse=True):
        row = dict(kind="effort", input=height, target=height, effort=effort, warmup=False)
        rows[effort] = attempt(row, clip, height, effort, args.output / f"effort-{effort}.mp4", check_colour=False)
        report["attempts"].append(row)
        save()
    change = dict(kind="effort-change", input=height, target=height, effort="100→25 at 33%", warmup=False)
    report["attempts"].append(attempt(change, clip, height, 100, args.output / "effort-change.mp4", "25@0.33",
                                      eta_at=2 / 3, check_colour=False))
    full = rows.get(100)
    report["effort"] = {
        str(effort): dict(fps=row.get("fps"), eta_relative_error=row.get("eta_relative_error"),
                          relative_speed=row["fps"] / full["fps"] if full and full.get("passed") and row.get("passed") else None,
                          expected_speed=effort / 100)
        for effort, row in rows.items()
    }
    report["effort"]["change"] = dict(eta_relative_error_at_two_thirds=change.get("eta_relative_error"), passed=change["passed"])
    save()


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("source720", type=Path)
    p.add_argument("source1080", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--device", required=True)
    p.add_argument("--power", required=True)
    p.add_argument("--efforts", type=lambda s: [int(v) for v in s.split(",")], default=[25, 50, 100])
    p.add_argument("--sweep-seconds", type=float, default=10)
    p.add_argument("--only", choices=["gate", "sweep"], help="Run one part only")
    p.add_argument("--filters", choices=["auto", "off"], default="auto",
                   help="Per-video cleanup and finishing; off holds exports to the unfiltered colour floors")
    args = p.parse_args()
    global FILTERS
    FILTERS = args.filters
    args.output.mkdir(parents=True, exist_ok=True)
    report = dict(device=args.device, power=args.power, platform=platform.platform(), filters=args.filters, attempts=[])

    def save():
        (args.output / "qualification.json").write_text(json.dumps(report, indent=2))

    if args.only != "sweep":
        gate(args, report, save)
    if args.only != "gate":
        sweep(args, report, save)
    save()


if __name__ == "__main__":
    main()
