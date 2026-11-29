"""Export the pinned Real-ESRGAN checkpoint using its upstream SRVGG architecture.

Pass downloaded weights and srvgg_arch.py as positional arguments. Requires torch,
onnx and onnxruntime. The upstream architecture and weights are hash-checked.
"""
import gzip
import hashlib
import json
import sys
from pathlib import Path

import onnxruntime as ort
import torch

WEIGHTS = "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"
ARCH = "7419a75e789ca09295266563d74a6d7c08d6c24502af6b0a919b1811d0a0be59"


def checked(path, digest):
    data = Path(path).read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected SHA-256 for {path}")
    return data


def validate_tiles(model, session):
    """Check interior seams and uneven right/bottom edges against full inference."""
    height, width = 219, 226
    image = torch.rand(1, 3, height, width)
    expected = model(image)
    stitched = torch.empty_like(expected)
    for y in range(0, height, 96):
        for x in range(0, width, 96):
            top = min(max(0, y - 36), height - 168)
            left = min(max(0, x - 36), width - 168)
            data = image[:, :, top:top + 168, left:left + 168].numpy()
            tile = torch.from_numpy(session.run(None, {"rgb": data})[0])
            h, w = 4 * min(96, height - y), 4 * min(96, width - x)
            dy, dx = 4 * (y - top), 4 * (x - left)
            stitched[:, :, 4*y:4*y + h, 4*x:4*x + w] = tile[:, :, dy:dy + h, dx:dx + w]
    torch.testing.assert_close(stitched, expected, rtol=1e-4, atol=1e-5)


def main():
    weights, arch, destination = sys.argv[1:]
    checked(weights, WEIGHTS)
    source = checked(arch, ARCH).decode()
    namespace = {}
    exec(source.replace("from basicsr.utils.registry import ARCH_REGISTRY\n", "")
         .replace("@ARCH_REGISTRY.register()\n", ""), namespace)
    torch.manual_seed(12)
    torch.set_num_threads(4)
    model = namespace["SRVGGNetCompact"](num_conv=32).eval()
    model.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True)["params"])
    tile = torch.rand(1, 3, 168, 168)
    output = Path(destination)
    output.mkdir(parents=True, exist_ok=True)
    onnx = output / "model.onnx"
    torch.onnx.export(model, tile, onnx, input_names=["rgb"], output_names=["enhanced"],
                      opset_version=17, dynamo=False)
    session = ort.InferenceSession(str(onnx), providers=["CPUExecutionProvider"])
    with torch.inference_mode():
        expected = model(tile)
        actual = torch.from_numpy(session.run(None, {"rgb": tile.numpy()})[0])
        torch.testing.assert_close(actual, expected, rtol=1e-4, atol=1e-5)
        validate_tiles(model, session)
        probes = [(0, 0), (337, 395), (671, 671)]
        # Use a deterministic input that the GPU probe creates without a PRNG.
        sample = torch.arange(tile.numel(), dtype=torch.float32).remainder(251).reshape(tile.shape) / 250
        reference = model(sample)
        calibration = [[x, y, *reference[0, :, y, x].tolist()] for x, y in probes]
    data = onnx.read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    packed = gzip.compress(data, mtime=0)
    (output / f"{sha}.onnx.gz").write_bytes(packed)
    (output / "manifest.json").write_text(json.dumps(dict(
        model="realesr-general-x4v3", weights_sha256=WEIGHTS, sha256=sha,
        packed_bytes=len(packed), calibration=calibration,
    ), indent=2) + "\n")
    onnx.unlink()


if __name__ == "__main__":
    main()
