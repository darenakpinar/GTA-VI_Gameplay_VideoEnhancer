"""Run inside the worker image with reference footage and persistent report storage."""

import argparse
import math
import shutil
import statistics
import json
import re
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path

from worker import (
    SAFE_INPUT,
    atomic_json,
    cost,
    digest,
    execute,
    image_digest,
    output_size,
    run,
    streams,
)


def scores(candidate, reference, frames, baseline=False, *, upscale_factor=1, target_size=None):
    # Score only interior odd frames against withheld real frames. Each is paired with
    # its preceding real frame in the baseline; ignore the intentionally held endpoint.
    count = (frames - 1) // 2
    if count < 1:
        raise ValueError("Insufficient reference frames")
    outputs = {}
    for metric, key in (("ssim", "All"), ("psnr", "average")):
        ref = "select='mod(n,2)',"
        pred = "" if baseline else ref
        normalize = f"trim=end_frame={count},settb=1/30,setpts=N"
        if target_size:
            width, height = target_size
            scale = f"scale={width}:{height}:flags=bicubic,"
        else:
            scale = "scale=2*iw:2*ih:flags=bicubic," if upscale_factor == 2 else ""
        pred_scale = scale if baseline else ""
        graph = (
            f"[0:v]{pred}{pred_scale}{normalize}[p];"
            f"[1:v]{ref}{scale}{normalize}[r];[p][r]{metric}"
        )
        result = subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "info",
                *SAFE_INPUT,
                "-i",
                str(candidate),
                *SAFE_INPUT,
                "-i",
                str(reference),
                "-filter_complex",
                graph,
                "-an",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        match = re.search(r"\b" + key + r":([0-9.]+|inf)", result.stderr)
        if not match:
            raise RuntimeError("Missing " + metric + " measurements")
        outputs[metric] = "infinity" if match[1] == "inf" else float(match[1])
    return outputs


def make_source(reference, path, source_height=None):
    (video,) = [s for s in streams(reference) if s["codec_type"] == "video"]
    fps = Fraction(video["avg_frame_rate"])
    if fps not in (60, Fraction(60000, 1001)) or int(video["nb_frames"]) % 2:
        raise ValueError("Use an even-length CFR 60 or 59.94 FPS ground truth")
    filters = "select='not(mod(n,2))'"
    if source_height is not None:
        width = source_height * 16 // 9
        if (width, source_height) not in ((1280, 720), (1920, 1080)) or video["width"] < width or video["height"] < source_height:
            raise ValueError("Choose 720p or 1080p from an equal or higher-resolution reference")
        filters += f",scale={width}:{source_height}:flags=lanczos"
        video.update(width=width, height=source_height)
    args = [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        *SAFE_INPUT,
        "-i",
        str(reference),
        "-map",
        "0:v:0",
        "-map",
        "0:a?",
        "-vf",
        filters,
        "-r",
        str(fps / 2),
        "-fps_mode",
        "cfr",
        "-c:v",
        "libx264",
        "-threads",
        "3",
        "-preset",
        "ultrafast",
        "-qp",
        "0",
        "-c:a",
        "copy",
        str(path),
    ]
    execute(args)
    return video


def sync_fixture(path, w, h):
    # Two-frame white flash and a 20 ms click at seconds 1 and 299.
    video = (
        f"color=black:s={w}x{h}:r=30:d=300,"
        "drawbox=color=white:t=fill:enable='between(t,1,1.04)+between(t,299,299.04)'"
    )
    audio = "aevalsrc=if(between(t\\,1\\,1.02)+between(t\\,299\\,299.02)\\,0.9*sin(2*PI*1000*t)\\,0):s=48000:d=300"
    execute(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            video,
            "-f",
            "lavfi",
            "-i",
            audio,
            "-c:v",
            "libx264",
            "-threads",
            "3",
            "-preset",
            "ultrafast",
            "-c:a",
            "aac",
            str(path),
        ]
    )


def check_sync(path):
    for second in (1, 299):
        # Analyze two short windows. FFmpeg rebases the accurate seek to zero.
        args = [
            "ffmpeg",
            "-v",
            "info",
            "-ss",
            str(second - 0.5),
            "-i",
            str(path),
            "-t",
            "1",
            "-vf",
            "blackdetect=d=0.1:pix_th=0.1",
            "-af",
            "silencedetect=n=-40dB:d=0.1",
            "-f",
            "null",
            "-",
        ]
        log = subprocess.run(args, capture_output=True, text=True, check=True).stderr
        flash = re.search(r"black_end:([\d.]+)", log)
        click = re.search(r"silence_end: ([\d.]+)", log)
        if not flash or not click:
            raise ValueError(f"Missing flash/click at {second}s")
        v, a = float(flash[1]), float(click[1])
        if max(abs(v - 0.5), abs(a - 0.5), abs(v - a)) > 1 / 60:
            raise ValueError(f"A/V drift at {second}s: flash {v}, click {a}")


def benchmark(args):
    job = json.loads(args.job.read_text())
    job["benchmark_batch"] = getattr(args, "batch", 1)
    execute(["forge-inspect", "--cuda", "--reference", str(args.reference)])
    report = {
        "qualified": False,
        "attempts": [],
        "image_digest": image_digest(),
        "reference_sha256": digest(args.reference),
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.report.parent) as temp:
        temp = Path(temp)
        source = temp / "half-rate.mp4"
        video = make_source(args.reference, source, getattr(args, "source_height", None))
        target_size = output_size(job, video["width"], video["height"])
        job.update(source=str(source), source_sha256=digest(source))
        baseline = scores(
            source, args.reference, int(video["nb_frames"]), True,
            target_size=target_size,
        )
        report["repetition_baseline"] = baseline
        for label in ("warmup", "run1", "run2", "run3", "sync"):
            dest = temp / (label + ".mp4")
            if label == "sync":
                source = temp / "flash-click.mp4"
                sync_fixture(source, video["width"], video["height"])
                job.update(source=str(source), source_sha256=digest(source))
            job["destination"] = str(dest)
            attempt = run(dict(job), qualification=True)
            attempt["label"] = label
            report["attempts"].append(attempt)
            report["gpu_cost_per_delivered_minute"] = cost(report["attempts"])
            atomic_json(args.report, report)
            if attempt["status"] != "completed":
                raise RuntimeError(attempt["error"])
            if label == "sync":
                check_sync(dest)
            elif label != "warmup":
                attempt["quality"] = scores(
                    dest, args.reference, int(video["nb_frames"]), target_size=target_size
                )
                attempt["throughput_fps"] = (
                    attempt["output"]["frames"] / attempt["wall_seconds"]
                )
                if attempt["quality"]["ssim"] <= baseline["ssim"]:
                    atomic_json(args.report, report)
                    raise ValueError("Midpoint SSIM did not beat frame repetition")
            if label == "run3" and args.review_video:

                with dest.open("rb") as inp, args.review_video.open("xb") as out:
                    shutil.copyfileobj(inp, out)
            dest.unlink()
        report.update(
            gpu_uuid=attempt["gpu"]["uuid"],
            driver=attempt["gpu"]["driver"],
            profile=dict(
                batch_size=job["benchmark_batch"],
                size=[video["width"], video["height"]],
                model_sha256=job["model_sha256"],
                inference=job["profile"],
                encoder_qp=job["encoder_qp"],
                upscale_factor=job.get("upscale_factor", 1),
                target_height=job.get("target_height", 0),
                peak_above_idle_mib=max(
                    a["peak_device_used_mib_sampled"] - a["gpu"]["used_mib"]
                    for a in report["attempts"]
                ),
            ),
            sync_check_passed=True,
            automatic_checks_passed=True,
        )
        if target_size[1] == 2160 and abs(float(video["duration"]) - 300) > 1 / 30:
            report["automatic_checks_passed"] = False
        measured = report["attempts"][1:4]
        report["source_minutes_per_hour"] = statistics.median(
            a["input_minutes"] * 3600 / a["wall_seconds"] for a in measured
        )
        required = math.ceil(report["profile"]["peak_above_idle_mib"] * 1.1)
        if required <= 0 or any(a.get("telemetry_incomplete") or a["gpu"]["free_mib"] < required
                                for a in report["attempts"]):
            report["automatic_checks_passed"] = False
        if job["benchmark_batch"] > 1 and any(not a["stages"]["full_batches"] for a in measured):
            report["automatic_checks_passed"] = False
        atomic_json(args.report, report)
        return report


def select_batch(rates):
    if 1 not in rates:
        raise ValueError("Batch one must pass qualification")
    threshold = max(rates.values()) * 0.95
    return min(batch for batch, rate in rates.items() if rate >= threshold)


def compare_exports(reference, candidate):
    def timestamps(path):
        return execute(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_frames",
                        "-show_entries", "frame=best_effort_timestamp_time", "-of", "csv=p=0", str(path)])
    if timestamps(reference) != timestamps(candidate):
        raise ValueError("Presentation timestamps differ from baseline")
    # Check every frame, including cut holds and the final midpoint.
    with tempfile.TemporaryFile(mode="w+") as stats:
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(reference), "-i", str(candidate),
                        "-lavfi", "psnr=stats_file=-", "-an", "-f", "null", "-"],
                       stdout=stats, check=True)
        stats.seek(0)
        values = [float(m[1]) for line in stats if (m := re.search(r"psnr_avg:([0-9.]+|inf)", line))]
    if not values or min(values) < 35:
        raise ValueError("Frame parity against original renderer below 35 dB")


def sweep(args):
    # A fresh directory keeps failed evidence and prior approvals isolated.
    evidence = args.report.with_suffix(".candidates")
    evidence.mkdir(parents=True, exist_ok=False)
    results, failures = {}, {}
    fixture = evidence / "cut-tail.mp4"
    reference_video = next(v for v in streams(args.reference) if v["codec_type"] == "video")
    height = args.source_height or reference_video["height"]
    width = height * 16 // 9
    # Five moving pairs flush a partial batch before a hard cut to white.
    execute(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
             f"testsrc2=s={width}x{height}:r=30,drawbox=color=white:t=fill:enable='gte(n,6)'",
             "-frames:v", "9", "-c:v", "libx264", "-qp", "0", "-threads", "3", str(fixture)])
    fixture_job = dict(json.loads(args.job.read_text()), source=str(fixture), source_sha256=digest(fixture))
    for batch in (0, 1, 2, 4):
        video = evidence / f"batch-{batch}.mp4"
        opts = argparse.Namespace(**vars(args))
        opts.batch, opts.report, opts.review_video = batch, evidence / f"batch-{batch}.json", video
        try:
            result = benchmark(opts)
            if not result["automatic_checks_passed"]:
                raise ValueError("Automatic checks failed")
            edge_output = evidence / f"cut-tail-{batch}.mp4"
            edge = run(dict(fixture_job, benchmark_batch=batch, destination=str(edge_output)),
                       qualification=True)
            if edge["status"] != "completed" or edge["stages"]["cut_holds"] != 1:
                raise ValueError("Cut and partial-batch fixture failed")
            if batch:
                compare_exports(evidence / "cut-tail-0.mp4", edge_output)
                compare_exports(evidence / "batch-0.mp4", video)
            results[batch] = result
        except (RuntimeError, ValueError, subprocess.CalledProcessError) as error:
            failures[str(batch)] = str(error)
            if batch <= 1:
                atomic_json(args.report, dict(qualified=False, failures=failures))
                raise
    rates = {b: r["source_minutes_per_hour"] for b, r in results.items() if b}
    chosen = select_batch(rates)
    with (evidence / f"batch-{chosen}.mp4").open("rb") as src, args.review_video.open("xb") as dst:
        shutil.copyfileobj(src, dst)
    atomic_json(args.report, dict(results[chosen], candidate_rates=rates,
                                  baseline_rate=results[0]["source_minutes_per_hour"], failures=failures))


def approve(path, review):
    report = json.loads(path.read_text())
    required = {"driving_pans", "hud", "fences", "night", "cuts"}
    evidence = json.loads(review.read_text())
    if not (
        report.get("automatic_checks_passed")
        and report.get("image_digest")
        and evidence["reference_sha256"] == report["reference_sha256"]
        and evidence["reviewed_output_sha256"] == report["attempts"][3]["output_sha256"]
        and all(evidence["checks"].get(key) is True for key in required)
        and all(not a.get("telemetry_incomplete") for a in report["attempts"])
    ):
        raise ValueError("Qualification evidence incomplete")
    report.update(qualified=True, visual_review=evidence)
    atomic_json(path, report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    common = argparse.ArgumentParser(add_help=False)
    p = common
    for name in ("job", "reference", "report"):
        p.add_argument(name, type=Path)
    p.add_argument("--source-height", type=int, choices=(720, 1080))
    sub.add_parser("run", parents=[common]).add_argument("--review-video", type=Path)
    sub.add_parser("sweep", parents=[common]).add_argument("--review-video", type=Path, required=True)
    p = sub.add_parser("approve")
    p.add_argument("report", type=Path)
    p.add_argument("review", type=Path)
    args = parser.parse_args()
    if args.cmd == "run":
        benchmark(args)
    elif args.cmd == "sweep":
        sweep(args)
    else:
        approve(args.report, args.review)
