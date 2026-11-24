"""Portable contracts plus real libavcodec/FFmpeg fixture tests."""

import json
import os
import shutil
import sys
import tempfile
import unittest
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import benchmark
import worker


class Contracts(unittest.TestCase):
    def test_batch_selection_requires_one_and_prefers_smallest_within_five_percent(self):
        self.assertEqual(benchmark.select_batch({1: 95, 2: 100, 4: 99}), 1)
        self.assertEqual(benchmark.select_batch({1: 70, 2: 96, 4: 100}), 2)
        with self.assertRaises(ValueError):
            benchmark.select_batch({2: 99})

    def test_cost_includes_failed_work(self):
        good = {
            "status": "completed",
            "input_minutes": 2,
            "hourly_rate": 3,
            "reserved_gpu_seconds": 60,
        }
        failed = dict(good, status="failed", reserved_gpu_seconds=30)
        self.assertAlmostEqual(worker.cost([good, failed]), 0.0375)
        self.assertIsNone(worker.cost([good, dict(failed, hourly_rate=None)]))
        self.assertIsNone(worker.cost([failed]))

    def test_digest_retry_failure_and_publication(self):
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.dict(os.environ, FORGE_REPORT_DIR=folder),
        ):
            root = Path(folder)
            src = root / "in.mp4"
            src.write_bytes(b"unchanged")
            dest = root / "out.mp4"
            job = dict(
                version=1,
                source=str(src),
                destination=str(dest),
                source_sha256="wrong",
                profile="rife425-fp32",
                encoder_qp=18,
            )
            for _ in range(2):
                result = worker.run(job)
                self.assertEqual(result["error"], "SOURCE_DIGEST_MISMATCH")
                self.assertFalse(dest.exists())
                self.assertFalse(list(root.glob(".forge-*")))
            self.assertEqual(len(list(root.glob("*.json"))), 2)
            result = worker.run(dict(job, destination=str(src)))
            self.assertEqual(result["error"], "OUTPUT_EXISTS")
            self.assertEqual(src.read_bytes(), b"unchanged")

    def test_gpu_admission(self):
        config = dict(
            size=[1280, 720],
            model_sha256="hash",
            inference="rife425-fp32",
            encoder_qp=18,
            peak_above_idle_mib=1000,
        )
        caps = dict(qualified_profiles=[config], gpu={"free_mib": 2048})
        job = dict(model_sha256="hash", profile="rife425-fp32", encoder_qp=18)
        self.assertEqual(worker.admit(job, [1280, 720], caps), 1)
        upscaled = dict(job, upscale_factor=2)
        with self.assertRaisesRegex(ValueError, "UNQUALIFIED"):
            worker.admit(upscaled, [1280, 720], caps)
        caps["qualified_profiles"].append(dict(config, upscale_factor=2, batch_size=2))
        self.assertEqual(worker.admit(dict(upscaled, benchmark_batch=4), [1280, 720], caps), 2)
        worker.admit(dict(job, target_height=1440), [1280, 720], caps)
        with self.assertRaisesRegex(ValueError, "UNQUALIFIED"):
            worker.admit(dict(job, target_height=2160), [1280, 720], caps)
        with self.assertRaisesRegex(ValueError, "UNSUPPORTED_UPSCALE_GEOMETRY"):
            worker.output_size(upscaled, 1920, 1080)
        with self.assertRaisesRegex(ValueError, "UNQUALIFIED"):
            worker.admit(job, [3840, 2160], caps)
        caps["gpu"]["free_mib"] = 1024
        with self.assertRaisesRegex(ValueError, "INSUFFICIENT"):
            worker.admit(job, [1280, 720], caps)

    def test_explicit_output_geometry(self):
        for source in ((1280, 720), (1920, 1080)):
            for size in ((2560, 1440), (3840, 2160)):
                self.assertEqual(worker.output_size({"target_height": size[1]}, *source), size)
        for job in ({"target_height": True}, {"target_height": 2160.0}, {"target_height": 4320}, {"target_height": 2160, "upscale_factor": 2}):
            with self.assertRaisesRegex(ValueError, "UNSUPPORTED_OUTPUT_TARGET"):
                worker.output_size(job, 1280, 720)
        with self.assertRaisesRegex(ValueError, "UNSUPPORTED_UPSCALE_GEOMETRY"):
            worker.output_size({"target_height": 2160}, 2560, 1440)

    def test_cancel_and_oom_cleanup(self):
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.dict(os.environ, FORGE_REPORT_DIR=folder),
        ):
            root = Path(folder)
            for failure in (
                KeyboardInterrupt("cancelled"),
                RuntimeError("CUDA out of memory"),
            ):

                def interrupt(job, report, scratch, destination, qualification):
                    (scratch / "partial.mp4").write_bytes(b"truncated")
                    raise failure

                with patch.object(worker, "process", interrupt):
                    result = worker.run({"destination": str(root / "final.mp4")})
                self.assertEqual(result["status"], "failed")
                self.assertFalse((root / "final.mp4").exists())
                self.assertFalse(list(root.glob(".forge-*")))


@unittest.skipUnless(
    os.environ.get("FORGE_INSPECT") or shutil.which("forge-inspect"),
    "build forge-inspect first",
)
class Media(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.inspect = os.getenv("FORGE_INSPECT") or "forge-inspect"

    def tearDown(self):
        self.temp.cleanup()

    def clip(self, graph="testsrc2=s=1280x720:r=30:d=0.4", extra=(), name="in.mp4"):
        src = self.root / name
        worker.execute(
            [
                "ffmpeg",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                graph,
                *extra,
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-qp",
                "0",
                "-preset",
                "ultrafast",
                str(src),
            ]
        )
        return src

    def inspect_ok(self, path):
        return json.loads(worker.execute([self.inspect, str(path)]))

    def test_supported_sizes_rates(self):
        for w, h in worker.SIZES:
            clip = self.clip(f"color=s={w}x{h}:r=30000/1001:d=0.1", name=f"{h}.mp4")
            result = self.inspect_ok(clip)
            self.assertEqual(
                (result["rate_num"], result["rate_den"], result["frames"]),
                (30000, 1001, 3),
            )
            self.assertEqual(result["phase"], -1)

    def test_repeated_pair_alignments(self):
        for phase, vf in enumerate(("fps=60", "fps=60,tpad=start=1:start_mode=clone")):
            clip = self.clip(extra=["-vf", vf], name=f"phase{phase}.mp4")
            self.assertEqual(self.inspect_ok(clip)["phase"], phase)

    def test_ambiguous_genuine_and_mixed(self):
        cases = [
            ("color=s=1280x720:r=60:d=0.2", "UNCERTAIN_CADENCE"),
            ("testsrc2=s=1280x720:r=60:d=0.2", "GENUINE_60"),
            (
                "testsrc2=s=1280x720:r=60:d=0.2,tpad=stop=3:stop_mode=clone",
                "MIXED_CADENCE",
            ),
        ]
        for i, (graph, error) in enumerate(cases):
            with self.assertRaisesRegex(RuntimeError, error):
                self.inspect_ok(self.clip(graph, name=f"{i}.mp4"))

    def test_vfr_and_hdr(self):
        for name, args, error in [
            (
                "vfr",
                ["-vf", "select='not(eq(n,4))'", "-fps_mode", "vfr"],
                "VARIABLE_FRAME_RATE",
            ),
            (
                "hdr",
                [
                    "-x264-params",
                    "colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc",
                ],
                "UNSUPPORTED_HDR",
            ),
        ]:
            with self.assertRaisesRegex(RuntimeError, error):
                self.inspect_ok(self.clip(extra=args, name=name + ".mp4"))

    def test_multitrack_audio_offset_and_silent(self):
        silent = self.clip()
        src = self.root / "audio.mp4"
        worker.execute(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                str(silent),
                "-itsoffset",
                "0.07",
                "-f",
                "lavfi",
                "-i",
                "sine=d=0.18",
                "-f",
                "lavfi",
                "-i",
                "sine=d=0.35",
                "-map",
                "0:v",
                "-map",
                "1:a",
                "-map",
                "2:a",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                str(src),
            ]
        )
        rendered = self.root / "video.mp4"
        worker.execute(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                str(silent),
                "-vf",
                "fps=60",
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-qp",
                "0",
                str(rendered),
            ]
        )
        for source in (silent, src):
            info = self.inspect_ok(source)
            out = self.root / ("result-" + source.name)
            metadata = worker.streams(source)
            worker.remux(source, rendered, out, metadata, Fraction(0))
            result = worker.verify(metadata, out, info)
            self.assertEqual(result["frames"], 2 * info["frames"])

    def test_aac_fallback_for_delayed_opus(self):
        source = self.clip(
            "color=s=1280x720:r=30:d=1",
            extra=[
                "-itsoffset",
                "0.2",
                "-f",
                "lavfi",
                "-i",
                "sine=d=0.5:r=48000",
                "-map",
                "0:v",
                "-map",
                "1:a",
                "-c:a",
                "libopus",
            ],
        )
        rendered = self.root / "video-only.mp4"
        worker.execute(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                str(source),
                "-an",
                "-vf",
                "fps=60",
                "-c:v",
                "libx264",
                "-threads",
                "2",
                str(rendered),
            ]
        )
        out = self.root / "converted.mp4"
        metadata = worker.streams(source)
        worker.remux(source, rendered, out, metadata, Fraction(0))
        result = worker.verify(metadata, out, self.inspect_ok(source))
        self.assertEqual(result["audio"][0]["codec_name"], "aac")

    def test_five_minute_flash_click(self):
        source = self.root / "sync.mp4"
        benchmark.sync_fixture(source, 1280, 720)
        info = self.inspect_ok(source)
        self.assertEqual(info["frames"], 9000)
        # Portable timing control. GPU qualification repeats this with the RIFE executable.
        rendered = self.root / "doubled.mp4"
        worker.execute(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                str(source),
                "-an",
                "-vf",
                "fps=60",
                "-c:v",
                "libx264",
                "-threads",
                "3",
                "-preset",
                "ultrafast",
                str(rendered),
            ]
        )
        out = self.root / "out.mp4"
        metadata = worker.streams(source)
        worker.remux(source, rendered, out, metadata, Fraction(0))
        self.assertEqual(worker.verify(metadata, out, info)["frames"], 18000)
        benchmark.check_sync(out)

    def test_withheld_midpoints(self):
        ref = self.clip("testsrc2=s=1280x720:r=60:d=0.2")
        half = self.root / "half.mp4"
        meta = benchmark.make_source(ref, half)
        n = int(meta["nb_frames"])
        self.assertEqual(self.inspect_ok(half)["frames"], n // 2)
        baseline = benchmark.scores(half, ref, n, True)
        target = benchmark.scores(ref, ref, n)
        self.assertGreater(target["ssim"], baseline["ssim"])
        self.assertEqual(target["psnr"], "infinity")
        upscaled = self.root / "1440.mp4"
        worker.execute([
            "ffmpeg", "-v", "error", "-i", str(ref),
            "-vf", "scale=2560:1440:flags=bicubic", "-c:v", "libx264",
            "-threads", "2", "-qp", "0", "-preset", "ultrafast", str(upscaled),
        ])
        info = self.inspect_ok(half)
        original = worker.streams(half)
        result = worker.verify(original, upscaled, info, upscale_factor=2)
        self.assertEqual((result["width"], result["height"], result["frames"]), (2560, 1440, n))
        with self.assertRaisesRegex(ValueError, "OUTPUT_GEOMETRY_OR_TIMING"):
            worker.verify(original, upscaled, info)
        scaled_baseline = benchmark.scores(half, ref, n, True, upscale_factor=2)
        scaled_target = benchmark.scores(upscaled, ref, n, upscale_factor=2)
        self.assertGreater(scaled_target["ssim"], scaled_baseline["ssim"])


if __name__ == "__main__":
    unittest.main()
