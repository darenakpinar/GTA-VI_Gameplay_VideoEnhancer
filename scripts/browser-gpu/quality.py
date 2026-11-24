"""Visual-quality checks for browser exports.

withhold  Make a 30 FPS test source from genuine 60 FPS footage by dropping odd frames.
withheld  Score a browser export of that source: SSIM of each interpolated midpoint
          against the withheld real frame, compared with simply repeating the previous
          frame. Passes when interpolation beats repetition. Needs only FFmpeg.
reference Compare browser midpoints with the pinned PyTorch RIFE 4.25 reference on the
          same source frames. Needs the interpolation exporter's environment (torch,
          the Practical-RIFE checkout and the pinned release zip).

Examples:
  python3 scripts/browser-gpu/quality.py withhold real60.mp4 test30.mp4
  node scripts/browser-gpu/benchmark.mjs test30.mp4 720 100 export.mp4
  python3 scripts/browser-gpu/quality.py withheld real60.mp4 export.mp4
  python3 scripts/browser-gpu/quality.py reference RIFE-checkout release.zip test30.mp4 export.mp4
"""
import argparse
import json
import re
import subprocess
import sys
import tempfile
import zipfile
from fractions import Fraction
from pathlib import Path

INTERPOLATION = Path(__file__).resolve().parents[2] / "interpolation"


def stream(path):
    return json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_streams",
                                               "-count_packets", "-of", "json", str(path)]))["streams"][0]


def ssim(first, second, first_select, second_select):
    """Aggregate SSIM between selected frames of two clips, frame-aligned by order."""
    graph = (f"[0:v]select='{first_select}',setpts=N/TB,format=yuv420p[a];"
             f"[1:v]select='{second_select}',setpts=N/TB,format=yuv420p[b];[a][b]ssim")
    log = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(first), "-i", str(second), "-lavfi", graph,
                          "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
    line = [l for l in log.splitlines() if "] SSIM " in l][-1]
    return {k.lower(): float(v) for k, v in re.findall(r"\b(Y|U|V|All):([\d.]+)", line)}


def withhold(args):
    info = stream(args.source)
    if abs(float(Fraction(info["avg_frame_rate"])) - 60) > 0.1:
        raise SystemExit("Use genuine 60 FPS footage")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(args.source), "-vf", "select='not(mod(n\\,2))',setpts=N/30/TB",
                    "-r", "30", "-c:v", "libx264", "-crf", "12", "-preset", "slow", "-pix_fmt", "yuv420p",
                    "-an", str(args.output)], check=True)
    print(f"Wrote {args.output}: frames 0, 2, 4… of {args.source}. Render it, then run `withheld`.")


def withheld(args):
    real, export = stream(args.source), stream(args.export)
    if int(export["nb_read_packets"]) != 2 * (int(real["nb_read_packets"]) // 2 + int(real["nb_read_packets"]) % 2):
        raise SystemExit("The export does not match a source made by `withhold` from this clip")
    # Odd export frames are midpoints (the last one holds the final frame); odd real frames are
    # the truth. Repetition uses the export's own even frames, which went through the same
    # encodes, so codec loss does not favour either side.
    interpolated = ssim(args.export, args.source, "mod(n\\,2)", "mod(n\\,2)")
    repeated = ssim(args.export, args.source, "not(mod(n\\,2))", "mod(n\\,2)")
    floor = ssim(args.export, args.source, "not(mod(n\\,2))", "not(mod(n\\,2))")
    result = dict(interpolated=interpolated, repeated=repeated, codec_floor=floor,
                  gain=interpolated["all"] - repeated["all"], passed=interpolated["all"] > repeated["all"])
    print(json.dumps(result, indent=2))
    if not result["passed"]:
        raise SystemExit("Interpolated midpoints do not beat frame repetition")


def reference(args):
    import torch
    import torch.nn.functional as F

    sys.path.insert(0, str(INTERPOLATION))
    from export_model import Midpoint, RELEASE_SHA256, UPSTREAM_REV
    from worker import digest

    if digest(args.release) != RELEASE_SHA256:
        raise SystemExit("Expected the pinned RIFE 4.25 release")
    if subprocess.check_output(["git", "-C", args.checkout, "rev-parse", "HEAD"], text=True).strip() != UPSTREAM_REV:
        raise SystemExit("Unexpected Practical-RIFE revision")
    info, out = stream(args.source), stream(args.export)
    w, h = int(info["width"]), int(info["height"])
    if (int(out["width"]), int(out["height"])) != (w, h):
        raise SystemExit("Render the export at Original resolution for reference comparison")
    matrix = "bt470bg" if info.get("color_space") in ("bt470bg", "smpte170m") else "bt709"
    rng = "pc" if info.get("color_range") == "pc" else "tv"

    def frames(path, indices):
        # The same explicit matrix and range conversion the browser and NVIDIA worker use.
        select = "+".join(f"eq(n\\,{i})" for i in indices)
        raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-vf",
                                       f"select='{select}',scale=in_color_matrix={matrix}:in_range={rng},format=rgb24",
                                       "-fps_mode", "passthrough", "-f", "rawvideo", "-"])
        data = torch.frombuffer(bytearray(raw), dtype=torch.uint8).reshape(-1, h, w, 3)
        if len(data) != len(indices):
            raise SystemExit("Could not decode the requested frames")
        return data.permute(0, 3, 1, 2).float().div_(255)

    def psnr(a, b):
        return float(10 * torch.log10(1 / F.mse_loss(a, b)))

    def ssim_rgb(a, b):
        g = torch.exp(-((torch.arange(11) - 5) ** 2) / (2 * 1.5 ** 2))
        g = (g[:, None] * g[None, :] / g.sum() ** 2).expand(3, 1, 11, 11)
        blur = lambda x: F.conv2d(x, g, groups=3)  # noqa: E731
        ma, mb = blur(a), blur(b)
        va, vb, cov = blur(a * a) - ma ** 2, blur(b * b) - mb ** 2, blur(a * b) - ma * mb
        c1, c2 = 0.01 ** 2, 0.03 ** 2
        return float((((2 * ma * mb + c1) * (2 * cov + c2)) / ((ma ** 2 + mb ** 2 + c1) * (va + vb + c2))).mean())

    total = int(info["nb_read_packets"])
    step = max(1, (total - 1) // args.pairs)
    pairs = [k for k in range(0, total - 1, step) if k + 1 not in set(args.skip)][: args.pairs]
    torch.set_grad_enabled(False)
    with tempfile.TemporaryDirectory() as work:
        with zipfile.ZipFile(args.release) as bundle:
            for name in ("IFNet_HDv3.py", "RIFE_HDv3.py", "flownet.pkl"):
                bundle.extract("train_log/" + name, work)
        sys.path[:0] = [work, str(args.checkout.resolve())]
        from train_log.RIFE_HDv3 import Model

        model = Model()
        model.load_model(str(Path(work) / "train_log"), -1)
        model.eval()
        wrapper = Midpoint(model, w, h).eval()
        rows = []
        for k in pairs:
            left, right = frames(args.source, [k, k + 1])
            browser_mid, browser_src = frames(args.export, [2 * k, 2 * k + 1])[[1, 0]]
            ref = wrapper(left[None], right[None])[0].clamp(0, 1)
            rows.append(dict(pair=k, midpoint_psnr=psnr(browser_mid, ref), midpoint_ssim=ssim_rgb(browser_mid[None], ref[None]),
                             source_psnr=psnr(browser_src, left), source_ssim=ssim_rgb(browser_src[None], left[None])))
            print(json.dumps(rows[-1]), flush=True)
    mean = lambda key: sum(r[key] for r in rows) / len(rows)  # noqa: E731
    summary = {key: mean(key) for key in ("midpoint_psnr", "midpoint_ssim", "source_psnr", "source_ssim")}
    # Source frames show the H.264 noise floor; midpoints should sit close to it.
    summary["midpoint_gap_db"] = summary["source_psnr"] - summary["midpoint_psnr"]
    print(json.dumps(dict(pairs=len(rows), **summary), indent=2))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="command", required=True)
    w = sub.add_parser("withhold")
    w.add_argument("source", type=Path)
    w.add_argument("output", type=Path)
    s = sub.add_parser("withheld")
    s.add_argument("source", type=Path, help="The genuine 60 FPS clip")
    s.add_argument("export", type=Path)
    r = sub.add_parser("reference")
    r.add_argument("checkout", type=Path)
    r.add_argument("release", type=Path)
    r.add_argument("source", type=Path, help="The 30 FPS source that was rendered")
    r.add_argument("export", type=Path, help="The browser export at Original resolution")
    r.add_argument("--pairs", type=int, default=24)
    r.add_argument("--skip", type=int, nargs="*", default=[], help="Cut frame indices to leave out")
    args = p.parse_args()
    dict(withhold=withhold, withheld=withheld, reference=reference)[args.command](args)


if __name__ == "__main__":
    main()
