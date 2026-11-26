"""Build fixed FP32 browser models from the same verified release as the NVIDIA worker."""
import argparse
import gzip
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

os.environ["CUDA_VISIBLE_DEVICES"] = ""  # Pinned exporter runs the reference on CPU.

import numpy as np
import onnx
import onnxruntime as ort
import torch

from export_model import Midpoint, RELEASE_SHA256, UPSTREAM_REV, digest


def calibration(wrapper, width, height):
    # Deterministic moving texture shared with the worker's GPU self-test.
    y, x = torch.meshgrid(torch.arange(height), torch.arange(width), indexing="ij")
    def pattern(x):
        return torch.stack([(x // 9 + y // 13) % 2, (x + y) % 67 / 66,
                            (x % 31) / 30]).float().unsqueeze(0)
    prediction = wrapper(pattern(x), pattern(x + 5))
    return [[int(round(float(v) * 255)) for v in prediction[0, :, (i*73+19) % height,
                                                            (i*137+31) % width]] for i in range(64)]


@torch.inference_mode()
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("release", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if digest(args.release) != RELEASE_SHA256 or subprocess.check_output(
        ["git", "-C", args.checkout, "rev-parse", "HEAD"], text=True
    ).strip() != UPSTREAM_REV:
        raise ValueError("Unexpected RIFE source or release")
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = {}
    with tempfile.TemporaryDirectory() as work:
        with zipfile.ZipFile(args.release) as archive:
            for name in ("IFNet_HDv3.py", "RIFE_HDv3.py", "flownet.pkl"):
                archive.extract("train_log/" + name, work)
        sys.path[:0] = [work, str(args.checkout.resolve())]
        from train_log.RIFE_HDv3 import Model
        torch.manual_seed(42)
        torch.set_num_threads(4)
        model = Model()
        if model.version != 4.25:
            raise ValueError("Unexpected RIFE model version")
        model.load_model(str(Path(work) / "train_log"), -1)
        model.eval()
        for width, height in [(1280, 720), (1920, 1080)]:
            wrapper = Midpoint(model, width, height).eval()
            left = torch.rand(1, 3, height, width)
            right = left.roll(3, dims=3)
            expected = wrapper(left, right)
            path = Path(work) / "midpoint.onnx"
            torch.onnx.export(wrapper, (left, right), path, input_names=["left", "right"],
                              output_names=["midpoint"], opset_version=17, dynamo=False)
            options = ort.SessionOptions()
            options.intra_op_num_threads = 4
            # Resolve shape-only subgraphs offline for GPU-only execution.
            options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
            optimized = Path(work) / "optimized.onnx"
            options.optimized_model_filepath = str(optimized)
            session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
            actual, = session.run(None, {"left": left.numpy(), "right": right.numpy()})
            mae = float(np.abs(expected.numpy() - actual).mean())
            if not mae < 0.001:
                raise ValueError(f"{height}p reference parity failed: {mae}")
            onnx.checker.check_model(str(optimized))
            sha = digest(optimized)
            with optimized.open("rb") as source, (args.output / (sha + ".onnx.gz")).open("wb") as dest:
                with gzip.GzipFile(filename="", fileobj=dest, mode="wb", mtime=0, compresslevel=6) as packed:
                    shutil.copyfileobj(source, packed)
            manifest[str(height)] = dict(sha256=sha, referenceMAE=mae,
                                         calibration=calibration(wrapper, width, height))
            print(height, sha, mae, flush=True)
        shutil.copyfile(args.checkout / "LICENSE", args.output / "LICENSE")
        (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
