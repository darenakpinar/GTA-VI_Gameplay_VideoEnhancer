# FORGE gameplay interpolation worker

A Linux NVIDIA worker for native-resolution gameplay exports and 1440p or 4K upscales from 720p or 1080p. The job adapter stages files and records attempts. FFmpeg, LibTorch and CUDA handle all decoded pixels in native code. Run qualification before enabling each profile on a GPU.

## Build and export the model

Build on Linux x86-64 or cross-build the image with Docker. The NVIDIA Container Toolkit must expose one GPU with compute, video and utility capabilities. A host must support the CUDA version in the pinned NVIDIA PyTorch 25.04 image, NVDEC for the input codec, and H.264 NVENC at the requested resolution and frame rate.

```sh
docker build --platform linux/amd64 -t forge-interpolate:local interpolation
docker image inspect --format '{{.Id}}' forge-interpolate:local
```

Check out [Practical-RIFE](https://github.com/hzwer/Practical-RIFE) at revision `bbfd2ea90910789a860ea3e2b32a240cd577b75e`. Download the [official 4.25 release archive](https://drive.google.com/file/d/1ZKjcbmt1hypiFprJPIKW0Tt0lr_2i7bg/view). The exporter checks SHA-256 `e63d481b7ae5d4a4e6ad7ac5b410ff78f3bf7be3b51b2e38ca8152747abde5b4`. Mount the unmodified checkout, the original ZIP and an empty writable model directory. Example from a workspace containing those three items:

```sh
mkdir -p models reports outputs qualifications
docker run --rm --gpus device=0 --entrypoint python \
  -v "$PWD/Practical-RIFE:/reference:ro" -v "$PWD/rife425.zip:/release.zip:ro" \
  -v "$PWD/models:/models" forge-interpolate:local \
  export_model.py /reference /release.zip /models --height 720
```

Repeat for heights 1080, 1440 and 2160 on GPUs that have capacity. The model dimensions describe the input. The export includes input padding, midpoint inference, and cropping back to the input dimensions. The 2160p profile uses upstream's 0.5 internal flow scale. The exporter compares a serialized, reloaded module with PyTorch eager before writing its manifest. After the FP32 baseline passes on the device, use `--trt` to compile an FP16 Torch-TensorRT artifact. An unsupported conversion fails export. Mount validated model packages read-only for processing.

Add `--mixed --validation-clip /inputs/gameplay.mp4` to export the experimental `rife425-mixed` profile. Use a representative gameplay clip at the target resolution with frames available through 25 seconds. Its convolutions use FP16, and its motion refinement, sampling coordinates, and final blend use FP32. Benchmark and qualify this profile separately before admitting jobs through the normal worker command.

## Run one job

Mount inputs read-only, and use a separate output directory with space for a staged source, a video intermediate and a finished MP4. Use absolute, container-local paths. This local adapter is the interface for a future object-storage worker. Each invocation reserves its assigned GPU from entry through verification.

```json
{
  "version": 1,
  "profile": "rife425-fp32",
  "source": "/inputs/capture.mp4",
  "source_sha256": "<sha256 of source MP4>",
  "destination": "/outputs/capture-60.mp4",
  "model_sha256": "<sha256 in matching model manifest>",
  "encoder_qp": 18,
  "upscale_factor": 1
}
```

```sh
image_id=$(docker image inspect --format '{{.Id}}' forge-interpolate:local)
docker run --rm --gpus device=0 -e FORGE_IMAGE_DIGEST="$image_id" \
  -v "$PWD/inputs:/inputs:ro" -v "$PWD/models:/models:ro" \
  -v "$PWD/outputs:/outputs" -v "$PWD/reports:/reports" -v "$PWD/qualifications:/qualifications:ro" \
  -v "$PWD/job.json:/job.json:ro" forge-interpolate:local run /job.json
```

Omit the target for an export at the input resolution. Set `target_height` to `1440` (2560×1440) or `2160` (3840×2160) for a landscape 720p or 1080p capture. The legacy `upscale_factor: 2` still means 720p to 1440p. An explicit target can be combined only with the default factor of `1`. RIFE generates midpoints at input resolution. Bicubic GPU scaling applies to both original and generated frames before a single H.264 encode.

Supply `FORGE_GPU_HOURLY_RATE` in your billing currency to each container. Run `forge-interpolate cost /reports` to include failed attempts and retries across invocations. An absent rate or unresolved reservation produces null cost. `capabilities` lists visible hardware and matching reviewed profiles from `/qualifications`. Readiness for an input resolution and upscale factor requires its matching qualified profile. Legacy qualification records apply to native output. The benchmark harness exercises unqualified profiles. Ordinary jobs require a matching reviewed profile and its measured free VRAM requirement plus 10% headroom.

The accepted capture is 8-bit SDR 4:2:0 H.264/HEVC in MP4, progressive landscape, at the four documented sizes, with up to five minutes of video. A 30 or 30000/1001 FPS stream doubles its exact rate. A 60 or 60000/1001 stream must show matching decoded pixels for all duplicate pairs in one phase, and multiple motion transitions. Lossy near-duplicates can be rejected. The engine retains first/last partial pairs in phase-shifted captures. Original frames bypass RGB conversion; midpoint inference uses BT.709 for unspecified HD color matrices. A sampled luma/chroma change heuristic holds the outgoing shot across detected cuts.

The MP4 muxer preserves the original video origin and maps each audio track, copying supported codecs or converting to AAC. The worker checks track times, geometry, frame count, rate, declared color, and full decodability before atomically publishing without overwriting existing files. Attempts write separate JSON reports, including failure/cancellation and sampled device-wide peak VRAM. Use a dedicated GPU for qualification. An interrupted host can leave an attempt marked running and a private scratch folder; a launcher should clean that attempt after confirming its worker has stopped. A scheduler must reconcile reservation duration for a host loss before including it in billing.

## Qualification

Use an approved, native 60 or 60000/1001 FPS gameplay master with an even number of frames. Include driving pans, HUD text, fences, dark scenes and hard cuts. Use five minutes for a 4K output. To test 1080p → 4K against a native 4K master, pass `--source-height 1080` and set `target_height: 2160` in the job. Run inside the same image with the same mounts plus the reference, a writable qualification directory and the image digest:

```sh
python benchmark.py run /job.json /inputs/reference60.mp4 /qualifications/card-720.json \
  --review-video /outputs/review-720.mp4
```

The runner withholds odd frames, prepares a lossless H.264 half-rate source, runs a warm-up and three measured jobs, then checks a separate five-minute flash/click fixture. It compares interior odd frames to the withheld reference at the output resolution. The frame-repetition baseline uses bicubic scaling to the same resolution. Each measured result includes per-stage elapsed time, throughput and quality. Device-memory peaks are sampled every 250 ms, so short spikes may be missed. A failed or incomplete run leaves a report with qualification disabled.

Review the retained third export, then provide a JSON file with its `reviewed_output_sha256`, the `reference_sha256`, and a `checks` object with boolean entries for `driving_pans`, `hud`, `fences`, `night`, and `cuts`. Record approval with:

```sh
python benchmark.py approve /qualifications/card-720.json /inputs/review.json
```

Use a separate report and reviewed export for each GPU, input resolution, upscale factor, precision and encoder setting. Queue admission should match the model digest and runtime, reserve a free slot, and check live free VRAM against the measured requirement plus headroom. OOM and unsupported 4K jobs stay off smaller workers. Add 120 FPS and Real-ESRGAN as distinct profiles after qualification.

## Portable tests

Build the portable reader with CMake and FFmpeg development libraries, then run:

```sh
cmake -S interpolation -B /tmp/forge-reader -DFORGE_CUDA=OFF
cmake --build /tmp/forge-reader
FORGE_INSPECT=/tmp/forge-reader/forge-inspect python3 -m unittest discover -s interpolation/tests -v
```

To include the real-weight model parity regression, install matching PyTorch/torchvision in the test environment and set `RIFE_RELEASE` to the pinned ZIP and `RIFE_CHECKOUT` to the upstream checkout.

The five-minute portable timing test uses a conventional 720p frame-rate control. The qualification command repeats the timing test using the real model on the chosen GPU.

### Local verification

On Apple Silicon, a C++ LibTorch smoke run with the real 4.25 weights interpolated a 24-frame, 720p FFmpeg `testsrc2` sequence after alternate frames were withheld. On the interior withheld frames, SSIM was 0.978471 and PSNR was 34.005491 dB. Repeating the previous frame scored 0.949075 and 27.732586 dB. This synthetic CPU check covers the model/export path. GPU throughput, peak VRAM, cost, and native 4K gameplay quality require the NVIDIA qualification run above.

## Single-GPU launch

Build the interpolation image first. Run the offline benchmark on the dedicated launch GPU using the model, reference and report mounts above. Re-export the model to record the batch sizes that pass numerical parity. Older manifests support single-pair inference. For the 1080p to 4K profile, set `target_height` to 2160 in the job and use a five-minute 60 FPS master.

```sh
python benchmark.py sweep /job.json /inputs/master60.mp4 /qualifications/4060ti-1080-2160.json \
  --source-height 1080 --review-video /outputs/4060ti-review.mp4
```

The sweep retains the original synchronization baseline and each candidate export beside the report. Allow disk space for these 4K exports and use a fresh report name for each sweep. It compares all frame timestamps and requires at least 35 dB PSNR on every corresponding decoded frame, including a separate cut and partial-batch fixture. Select the smallest passing batch within 5% of the fastest median completed source minutes per hour. Use the existing visual approval command on the selected report before starting the worker.

Set `FORGE_IMAGE_DIGEST` to the immutable interpolation image ID used for qualification, `FORGE_MODEL_DIR` to the validated models and `FORGE_QUALIFICATION_DIR` to the approved reports. The GPU worker image extends that same interpolation image. On the single-GPU host, start the API, CPU worker and one GPU worker with `docker compose --profile app --profile gpu up -d --build`. The GPU worker rotates through qualified queues and runs one export at a time. The database completion event records queue wait separately from benchmark throughput.
