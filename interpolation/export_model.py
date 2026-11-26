"""Offline trusted export, once per supported shape and hardware/runtime profile."""

import argparse
import copy
import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import torch
import torch.nn.functional as F

from worker import SIZES, atomic_json, digest

RELEASE_SHA256 = "e63d481b7ae5d4a4e6ad7ac5b410ff78f3bf7be3b51b2e38ca8152747abde5b4"
UPSTREAM_REV = "bbfd2ea90910789a860ea3e2b32a240cd577b75e"


class Midpoint(torch.nn.Module):
    def __init__(self, model, w, h):
        super().__init__()
        self.model = model
        self.flownet = model.flownet
        self.scale = 0.5 if w == 3840 else 1.0
        multiple = int(128 / self.scale)
        self.pad = (0, -w % multiple, 0, -h % multiple)
        self.h, self.w = h, w

    def forward(self, left, right):
        return self.model.inference(
            F.pad(left, self.pad), F.pad(right, self.pad), 0.5, self.scale
        )[:, :, : self.h, : self.w].contiguous()


class HalfConvolution(torch.nn.Module):
    def __init__(self, layer):
        super().__init__()
        self.layer = layer.half()

    def forward(self, tensor):
        return self.layer(tensor.half())


def replace_convolutions(module):
    for name, child in module.named_children():
        if isinstance(child, (torch.nn.Conv2d, torch.nn.ConvTranspose2d)):
            setattr(module, name, HalfConvolution(child))
        else:
            replace_convolutions(child)


def widen_output(_module, _inputs, output):
    return output.float()


def mixed_precision(model):
    mixed = copy.copy(model)
    mixed.flownet = copy.deepcopy(model.flownet)
    replace_convolutions(mixed.flownet)
    # Widen feature maps before sampling and block outputs before motion refinement.
    mixed.flownet.encode.register_forward_hook(widen_output)
    for index in range(5):
        block = getattr(mixed.flownet, f"block{index}")
        block.lastconv.register_forward_hook(widen_output)
    return mixed


def read_pair(source, second, width, height, device):
    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-ss", str(second), "-i", str(source),
        "-map", "0:v:0", "-frames:v", "2", "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
    ])
    if len(raw) != 2 * width * height * 3:
        raise ValueError("Expected two complete frames at the source resolution")
    frames = torch.frombuffer(bytearray(raw), dtype=torch.uint8).reshape(2, height, width, 3)
    return tuple(frames.permute(0, 3, 1, 2).to(device=device, dtype=torch.float32).div_(255).split(1))


def trace_midpoint(wrapper, pair):
    # Numeric folding can change optical flow enough to move high-contrast edges.
    return torch.jit.freeze(
        torch.jit.trace(wrapper, pair, check_trace=False).eval(),
        optimize_numerics=False,
    )


@torch.inference_mode()
def main():
    p = argparse.ArgumentParser()
    p.add_argument("checkout", type=Path)
    p.add_argument("release_zip", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--height", type=int, required=True, choices=[h for _, h in SIZES])
    precision = p.add_mutually_exclusive_group()
    precision.add_argument("--trt", action="store_true")
    precision.add_argument("--mixed", action="store_true")
    p.add_argument("--validation-clip", type=Path)
    args = p.parse_args()
    if args.mixed and not args.validation_clip:
        p.error("--mixed requires --validation-clip with representative gameplay")
    if digest(args.release_zip) != RELEASE_SHA256:
        raise ValueError("Expected official Practical-RIFE 4.25 release")
    rev = subprocess.check_output(
        ["git", "-C", args.checkout, "rev-parse", "HEAD"], text=True
    ).strip()
    if rev != UPSTREAM_REV:
        raise ValueError("Unexpected Practical-RIFE source revision")
    w, h = next(size for size in SIZES if size[1] == args.height)
    args.output.mkdir(parents=True, exist_ok=True)
    profile = "rife425-trt-fp16" if args.trt else "rife425-fp32"
    if args.mixed:
        profile = "rife425-mixed"
    name = f"{profile}-{w}x{h}"
    if args.trt and not (args.output / f"rife425-fp32-{w}x{h}.json").is_file():
        raise ValueError("Export and validate FP32 for this resolution first")
    with tempfile.TemporaryDirectory() as temp:
        with zipfile.ZipFile(args.release_zip) as bundle:
            for file in ("IFNet_HDv3.py", "RIFE_HDv3.py", "flownet.pkl"):
                bundle.extract("train_log/" + file, temp)
        sys.path[:0] = [temp, str(args.checkout.resolve())]
        from train_log.RIFE_HDv3 import Model

        model = Model()
        if model.version != 4.25:
            raise ValueError("Incorrect RIFE version")
        model.load_model(str(Path(temp) / "train_log"), -1)
        model.eval()
        model.device()
        wrapper = Midpoint(model, w, h).eval()
        torch.backends.cudnn.deterministic = True
        torch.backends.cudnn.benchmark = False
        torch.manual_seed(42)

        def example(second):
            if args.mixed:
                return read_pair(args.validation_clip, second, w, h, "cuda")
            return tuple(torch.rand(1, 3, h, w, device="cuda") for _ in range(2))

        sample_times = [1, 5, 10, 15, 20, 25] if args.mixed else [0, 1]
        pair = example(sample_times[0])
        reference = wrapper(
            *pair
        )  # Also initializes upstream's fixed-shape grid cache.
        candidate = Midpoint(mixed_precision(model), w, h).eval() if args.mixed else wrapper
        module = trace_midpoint(candidate, pair)
        if args.trt:
            import torch_tensorrt

            module = torch_tensorrt.ts.compile(
                module,
                inputs=[torch_tensorrt.Input(tuple(x.shape)) for x in pair],
                enabled_precisions={torch.half},
                require_full_compilation=True,
            )
        with tempfile.TemporaryDirectory(dir=args.output) as scratch:
            artifact = Path(scratch) / (name + ".pt")
            torch.jit.save(module, str(artifact))
            loaded = torch.jit.load(str(artifact))
            errors = []
            for index, second in enumerate(sample_times):
                if index:
                    pair = example(second)
                    reference = wrapper(*pair)
                # Match the native FP32 executor across warm-up and subsequent calls.
                with torch.jit.optimized_execution(args.trt):
                    out = loaded(*pair)
                if args.mixed:
                    torch.testing.assert_close(
                        out, candidate(*pair), atol=0.0001, rtol=0.0001
                    )
                torch.testing.assert_close(
                    out,
                    reference,
                    atol=0.02 if args.trt or args.mixed else 0.0001,
                    rtol=0.01 if args.trt or args.mixed else 0.0001,
                )
                errors.append((out - reference).abs().mean().item())
            validated_batches = [1]
            batch_errors = {}
            for batch in (2, 4):
                try:
                    # Different pairs expose accidental broadcasting or reordering.
                    pairs = [example(sample_times[i % len(sample_times)]) for i in range(batch)]
                    with torch.jit.optimized_execution(args.trt):
                        expected = torch.cat([loaded(*inputs) for inputs in pairs])
                        actual = loaded(*(torch.cat(group) for group in zip(*pairs)))
                    torch.testing.assert_close(actual, expected,
                        atol=0.02 if args.trt or args.mixed else 0.0001,
                        rtol=0.01 if args.trt or args.mixed else 0.0001)
                    validated_batches.append(batch)
                except (RuntimeError, AssertionError) as error:
                    batch_errors[str(batch)] = str(error)
                finally:
                    pairs = actual = expected = None
                    torch.cuda.empty_cache()
            manifest = dict(
                validated_batches=validated_batches,
                batch_errors=batch_errors,
                profile=profile,
                size=[w, h],
                sha256=digest(artifact),
                source_revision=rev,
                release_sha256=RELEASE_SHA256,
                reference_validated=True,
                parity_mae=errors,
                gpu=torch.cuda.get_device_name(),
                torch=str(torch.__version__),
                cuda=torch.version.cuda,
            )
            if args.mixed:
                manifest.update(
                    validation_clip_sha256=digest(args.validation_clip),
                    validation_sample_seconds=sample_times,
                )
            artifact.replace(args.output / artifact.name)
            atomic_json(args.output / (name + ".json"), manifest)
            print(json.dumps(manifest))


if __name__ == "__main__":
    main()
