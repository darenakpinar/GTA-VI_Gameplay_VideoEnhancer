"""Compare RIFE inference precision on adjacent frames from a gameplay clip."""

import argparse
import json
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import torch

from export_model import Midpoint, RELEASE_SHA256, UPSTREAM_REV, mixed_precision, read_pair, trace_midpoint
from worker import digest


def measure(module, pairs, device):
    cuda = device == "cuda"
    if cuda:
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()
        torch.cuda.synchronize()
        initial_allocated = torch.cuda.memory_allocated()
        initial_reserved = torch.cuda.memory_reserved()
    module(*pairs[0])
    if cuda:
        torch.cuda.synchronize()
    times, outputs = [], []
    for pair in pairs:
        start = time.perf_counter()
        output = module(*pair)
        if cuda:
            torch.cuda.synchronize()
        times.append(time.perf_counter() - start)
        outputs.append(output.cpu())
        del output
    stats = {"seconds_per_pair": times}
    if cuda:
        stats.update(
            additional_peak_allocated_bytes=torch.cuda.max_memory_allocated() - initial_allocated,
            additional_peak_reserved_bytes=torch.cuda.max_memory_reserved() - initial_reserved,
            peak_allocated_bytes=torch.cuda.max_memory_allocated(),
            peak_reserved_bytes=torch.cuda.max_memory_reserved(),
        )
    return stats, outputs


@torch.inference_mode()
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("release", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("--seconds", type=float, nargs="+", default=[1, 5, 10, 15, 20, 25])
    args = parser.parse_args()
    if digest(args.release) != RELEASE_SHA256:
        raise ValueError("Expected the pinned RIFE weights")
    revision = subprocess.check_output(
        ["git", "-C", args.checkout, "rev-parse", "HEAD"], text=True
    ).strip()
    if revision != UPSTREAM_REV:
        raise ValueError("Expected the pinned Practical-RIFE checkout")
    metadata = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=width,height", "-of", "json", str(args.source),
    ]))["streams"][0]
    width, height = metadata["width"], metadata["height"]
    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_num_threads(4)
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.benchmark = False
    pairs = [read_pair(args.source, second, width, height, device) for second in args.seconds]
    with tempfile.TemporaryDirectory() as scratch:
        with zipfile.ZipFile(args.release) as bundle:
            for name in ("IFNet_HDv3.py", "RIFE_HDv3.py", "flownet.pkl"):
                bundle.extract("train_log/" + name, scratch)
        sys.path[:0] = [scratch, str(args.checkout.resolve())]
        from train_log.RIFE_HDv3 import Model

        reference = Model()
        reference.load_model(str(Path(scratch) / "train_log"), -1)
        reference.eval()
        reference.device()
        mixed = mixed_precision(reference)
        artifacts = {}
        for name, model in (("fp32", reference), ("mixed", mixed)):
            wrapper = Midpoint(model, width, height).eval()
            wrapper(*pairs[0])
            artifact = Path(scratch) / (name + ".pt")
            torch.jit.save(trace_midpoint(wrapper, pairs[0]), str(artifact))
            artifacts[name] = artifact
        del wrapper, reference, mixed, model
        with torch.jit.optimized_execution(False):
            baseline, originals = measure(torch.jit.load(str(artifacts["fp32"]), map_location=device), pairs, device)
            candidate, predictions = measure(torch.jit.load(str(artifacts["mixed"]), map_location=device), pairs, device)
        metrics = []
        for second, original, prediction in zip(args.seconds, originals, predictions, strict=True):
            if not torch.isfinite(prediction).all():
                raise ValueError(f"Non-finite mixed-precision output at {second}s")
            delta = (original - prediction).abs()
            mse = delta.square().mean().item()
            metrics.append({
                "second": second,
                "mae": delta.mean().item(),
                "max_error": delta.max().item(),
                "psnr_vs_fp32_db": -10 * torch.log10(torch.tensor(mse)).item() if mse else None,
            })
        print(json.dumps({
            "device": torch.cuda.get_device_name() if device == "cuda" else "cpu",
            "torch": str(torch.__version__),
            "source_sha256": digest(args.source),
            "size": [width, height],
            "fp32": baseline,
            "mixed": candidate,
            "comparison": metrics,
        }, indent=2))


if __name__ == "__main__":
    main()
