"""Optional real-weight parity test; set RIFE_RELEASE and RIFE_CHECKOUT to enable."""

import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


@unittest.skipUnless(
    os.getenv("RIFE_RELEASE") and os.getenv("RIFE_CHECKOUT"),
    "requires pinned release and reference checkout",
)
class RealRife(unittest.TestCase):
    def test_serialized_midpoint_matches_eager(self):
        import torch
        from export_model import Midpoint, RELEASE_SHA256, trace_midpoint
        from worker import digest

        archive = Path(os.environ["RIFE_RELEASE"])
        self.assertEqual(digest(archive), RELEASE_SHA256)
        device = "cuda" if torch.cuda.is_available() else "cpu"
        torch.set_num_threads(4)
        torch.manual_seed(17)
        with (
            tempfile.TemporaryDirectory() as temp,
            zipfile.ZipFile(archive) as bundle,
            torch.inference_mode(),
            torch.backends.cudnn.flags(benchmark=False, deterministic=True),
        ):
            for name in ("IFNet_HDv3.py", "RIFE_HDv3.py", "flownet.pkl"):
                bundle.extract("train_log/" + name, temp)
            sys.path[:0] = [temp, os.environ["RIFE_CHECKOUT"]]
            try:
                from train_log.RIFE_HDv3 import Model

                model = Model()
                model.load_model(str(Path(temp) / "train_log"), -1)
                model.eval()
                model.device()
                module = Midpoint(model, 1280, 720).eval()
                shape = (1, 3, 720, 1280)
                pair = tuple(torch.rand(shape, device=device) for _ in range(2))
                reference = module(*pair)
                artifact = str(Path(temp) / "midpoint.pt")
                torch.jit.save(trace_midpoint(module, pair), artifact)
                loaded = torch.jit.load(artifact)
                with torch.jit.optimized_execution(False):
                    first_output = loaded(*pair)
                torch.testing.assert_close(
                    first_output, reference, atol=0.0001, rtol=0.0001
                )
                second = tuple(torch.rand(shape, device=device) for _ in range(2))
                with torch.jit.optimized_execution(False):
                    second_output = loaded(*second)
                torch.testing.assert_close(
                    second_output, module(*second), atol=0.0001, rtol=0.0001
                )
                with torch.jit.optimized_execution(False):
                    for size in (2, 4):
                        pairs = (pair, second) * (size // 2)
                        stacked = [torch.cat(group) for group in zip(*pairs)]
                        expected = torch.cat([first_output, second_output] * (size // 2))
                        torch.testing.assert_close(loaded(*stacked), expected, atol=0.0001, rtol=0.0001)
            finally:
                del sys.path[:2]
