# Browser super-resolution model

The Studio model starts from the official Real-ESRGAN `realesr-general-x4v3` checkpoint from
[v0.2.5.0](https://github.com/xinntao/Real-ESRGAN/releases/tag/v0.2.5.0).
Real-ESRGAN is distributed under the accompanying BSD-3-Clause license.
The manifest pins the fine-tuned Studio weights and the FP16 variant of those
weights. FP16 uses a manifest-controlled tile size and batch size. Studio checks
FP16 shader support, caps the batch footprint, and verifies GPU calibration
before rendering. It uses the original FP32 graph if the FP16 path fails
initialization or calibration.

Rebuild the optimized variant from a directory containing a verified Studio FP32
manifest and model. For example, with `numpy`, `onnx`, and `onnxruntime` installed:

```sh
python scripts/browser-gpu/build-sr-fp16.py studio-fp32 output --tile 648 --batch 1
```

The builder accepts batches of 1, 2, and 4 within the same footprint limit. The
current profile uses one larger tile per batch. The 36-pixel tile halo preserves
the model's receptive field, and the packing shader reconstructs the four
subpixel phases per axis directly from the residual and the input.

In a qualification build, set `NEXT_PUBLIC_BROWSER_GPU=1` and
`NEXT_PUBLIC_BROWSER_AI_DETAIL=1` before building Studio. AI detail is opt-in
and available for landscape 720p and 1080p sources at 1440p and 4K output.

Use identical inputs, grade, and render effort for both methods. For example:

```sh
node scripts/browser-gpu/benchmark.mjs capture.mp4 2160 100 fast.mp4
UPSCALE_METHOD=ai node scripts/browser-gpu/benchmark.mjs capture.mp4 2160 100 ai.mp4
node scripts/browser-gpu/studio-smoke.mjs http://localhost:3000/studio capture.mp4 studio-ai.mp4 2160
```

For release qualification, use paired native 4K and downsampled footage,
including compressed foliage, fast turns and HUD text. Review the moving
exports for detail, halos, flicker, seams and motion artifacts. Record timing
on the target browser and GPU and verify a full 30-second export.

## Initial smoke results

Chrome 158 on an Apple Metal 3 adapter exported a 0.2-second 720p30 fixture
to 4K60 with AAC. The worker took about 82 seconds with AI detail and about
5 seconds with Fast upscale. Studio also exported a short gameplay excerpt,
and its browser test verified cancellation, download, and zero uploads.
These runs cover correctness on one device. Release qualification remains
pending for representative native 4K comparisons and 30-second exports.
