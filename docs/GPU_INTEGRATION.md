# FORGE / ClipRescue — GPU integration plan

**Studio restoration status:** The public Studio currently runs Standard
Enhancement with conventional FFmpeg filtering. The standalone [gameplay
interpolation worker](../interpolation/README.md) has its own model export and
GPU qualification workflow. This document describes what is already in place for AI
restoration, what remains, and which models are candidates.

Nothing here was run on NVIDIA hardware. Both GPU hosts were unreachable during
Phase 2, so every statement about them is a plan, not a measurement.

## What exists today

| Piece | State | Where |
| --- | --- | --- |
| Engine contract | Implemented, used by the FFmpeg engine | `backend/app/processing/base.py` |
| AI engine: decode → model → lossless intermediate → H.264 + original audio | Implemented and tested with a test double | `backend/app/processing/ai_engine.py` |
| Model interface (`InferenceBackend`) | Defined. **No implementation ships** | same file |
| Output verification shared by all engines | Implemented | `backend/app/processing/verify.py` |
| Storage that does not assume a shared disk | Implemented; a full job tested against an S3-compatible bucket | `backend/app/services/storage.py` |
| Worker registry with engines, GPU name and VRAM | Implemented; GPU detection via `nvidia-smi` is untested (no NVIDIA host) | `backend/app/services/workers.py` |
| "AI Restoration" in the UI | Shown as *Not available*, with the reason | Studio settings panel |
| API refusal for AI jobs | `409 ENGINE_UNAVAILABLE` unless an online worker advertises the engine | `backend/app/api/jobs.py` |

The test suite exercises the AI pipeline with `NearestNeighbourTestDouble`, a
pixel-repeating stand-in that lives only in `backend/tests/test_ai_engine.py`.
It is not an enhancement and is never registered in the application. A backend
that hands back its input unchanged is rejected by the engine
(`INFERENCE_FAILED`), and that is tested too.

## Target architecture

```text
                      ┌───────────────┐
   Browser ─────────> │  FastAPI API  │ ── PostgreSQL (jobs, assets, sessions)
                      └──────┬────────┘
              enqueue job id │                 ┌────────────────────────────┐
                             v                 │  S3-compatible bucket      │
                      ┌───────────────┐        │  originals/…  processed/…  │
                      │  Redis  (RQ)  │        └──────▲──────────────▲──────┘
                      └──┬─────────┬──┘               │ fetch input  │ put output
             queue: gpu8 │         │ queue: gpu16     │              │
                         v         v                  │              │
              ┌────────────────┐ ┌────────────────────┴──┐           │
              │ GPU worker 1   │ │ GPU worker 2          │───────────┘
              │ RTX 4060 Ti    │ │ RTX 3080 Mobile       │
              │ 8 GB VRAM      │ │ 16 GB VRAM            │
              └────────────────┘ └───────────────────────┘
```

Each worker is the same `python -m app.workers.enhancement_worker` process that
runs on the Mac today, with a GPU image and an inference backend configured.
Per job it:

1. takes a job id from its queue and claims the job in PostgreSQL (one worker
   wins; see `docs/DATABASE.md`);
2. downloads the input from the bucket to local scratch;
3. re-validates it with FFprobe;
4. runs the selected engine, heartbeating once a second;
5. verifies the output, uploads it to the bucket and marks the job COMPLETED in
   one transaction;
6. cleans its scratch directory.

Workers reach PostgreSQL, Redis and the bucket over the network. They never
need the API host's filesystem, and the API never needs theirs.

## Remaining work, in order

1. **Move storage to a bucket** (`FORGE_STORAGE_BACKEND=s3`). Required before
   any worker runs on another machine. The adapter exists and is tested against
   SeaweedFS; it has not been run against the production provider.
2. **Pick and license a model** (see below). This is a legal decision as much as
   a technical one and blocks commercial launch, not development.
3. **Implement one `InferenceBackend`.** Load weights in `load()`, convert
   RGB24 frame bytes to tensors in `enhance()`, run the model in fp16, return
   frames at `scale ×` the input size, free VRAM in `unload()`. Report honest
   availability (CUDA present, weights found). Point `FORGE_AI_BACKEND` at its
   factory (`package.module:factory`).
4. **GPU worker image.** Extend `backend/Dockerfile` from an NVIDIA CUDA runtime
   base with PyTorch; run with the NVIDIA Container Toolkit. Add a `worker-gpu`
   Compose service with `deploy.resources.reservations.devices`. Not written
   yet, because it cannot be built or tested on the Mac.
5. **Route by capability.** Generic restoration has its own engine queue. Gameplay
   workers consume queues for their qualified resolution and scale and check
   current free memory before claiming. Further restoration models with distinct
   memory requirements will need separate qualified profiles.
6. **Measure on real hardware.** VRAM peak, seconds per output minute, failure
   modes (out-of-memory in particular). Set `min_vram_mb`, tile and chunk sizes
   and `FORGE_JOB_TIMEOUT_SECONDS` from those numbers. `job_events.data`
   already records processing time and sizes per job.
7. **Out-of-memory handling.** Catch CUDA OOM in the backend, raise a retryable
   `ProcessingError`, and retry with a smaller tile or route to the larger card.
8. **Expose the mode.** Once a worker advertises `ai`, `/api/v1/engines` reports
   it available and the Studio's mode list enables it. The mode selector itself
   (the Studio currently always submits `standard`) is a small frontend change.

### Known gaps in the AI pipeline

- **Temporal overlap.** `chunk_size` hands the backend windows of frames, but
  there is no overlap or cross-fade between windows. A recurrent model such as
  BasicVSR++ will show seams at chunk boundaries until that is added.
- **Variable frame rate.** Frames are decoded at a constant rate (the source's
  average). Duration is preserved, but a truly variable-rate clip has its frame
  timing regularised.
- **Colour.** Frames pass through 8-bit RGB. HDR and 10-bit sources are reduced
  to 8-bit SDR. Acceptable for the current 720p limit; revisit before raising it.
- **Scratch space.** The lossless intermediate of a 30 s 1440p clip can reach a
  few gigabytes. Size worker scratch disks accordingly.
- **Tiling** is the backend's job, not the engine's.

## Candidate models

Researched on 2026-11-16 by reading each project's licence file, README and
model card. "Verified" means the statement was read at the linked page on that
date. This is engineering research, not legal advice: **have counsel confirm
the weights and training-data position before any commercial use.**

The main finding: **no candidate has explicit commercial terms covering code,
weights and training data together.** Code licences are mostly permissive, but
most repositories say nothing separate about their released weights, and several
were trained on datasets with research-only or unstated terms.

### Excluded: non-commercial

- **VRT and RVRT** — licence is "Attribution-NonCommercial 4.0 International"
  (CC BY-NC 4.0). Verified:
  [VRT](https://raw.githubusercontent.com/JingyunLiang/VRT/main/LICENSE),
  [RVRT](https://raw.githubusercontent.com/JingyunLiang/RVRT/main/LICENSE).

### Candidates

| Model | Code licence | Weights licence | Training data | Temporal | Native scale |
| --- | --- | --- | --- | --- | --- |
| **Real-ESRGAN** (x4plus, x2plus, general-x4v3, animevideov3) | BSD 3-Clause, verified ([LICENSE](https://raw.githubusercontent.com/xinntao/Real-ESRGAN/master/LICENSE)) | Not stated separately. A long-open issue asking about commercial use has no maintainer answer ([#677](https://github.com/xinntao/Real-ESRGAN/issues/677)) | DIV2K, Flickr2K, OST ([Training.md](https://raw.githubusercontent.com/xinntao/Real-ESRGAN/master/docs/Training.md)); animevideov3 not stated | No (per frame) | x2plus is 2×; the rest are 4× with a resize after |
| **BasicVSR++** (author repo) | Apache-2.0, verified ([LICENSE](https://raw.githubusercontent.com/ckkelvinchan/BasicVSR_PlusPlus/master/LICENSE)) | Not stated separately | REDS, Vimeo-90K | Yes (bidirectional recurrent) | 4× |
| **RealBasicVSR** (author repo) | Apache-2.0, verified ([LICENSE](https://raw.githubusercontent.com/ckkelvinchan/RealBasicVSR/master/LICENSE)) | Not stated separately | REDS | Yes | 4× |
| **BasicVSR++ / RealBasicVSR in MMagic** | Apache-2.0; the README asks commercial users to check its "LICENSES" file ([README](https://raw.githubusercontent.com/open-mmlab/mmagic/main/README.md)) | Not stated separately | as above | Yes | 4× |
| **SwinIR** | Apache-2.0, verified; README also points to the Swin Transformer and KAIR licences | Not stated separately | DIV2K, Flickr2K, OST and others | No | 4× (real-SR) |
| **Swin2SR** | Apache-2.0 ([repo](https://github.com/mv-lab/swin2sr)) | Not stated separately | mainly DIV2K, Flickr2K | No | 4× (real-world model) |
| **SeedVR2** (ByteDance) | Apache-2.0 ([repo](https://github.com/ByteDance-Seed/SeedVR)) | Model card metadata: apache-2.0 ([card](https://huggingface.co/ByteDance-Seed/SeedVR2-3B)) | Not disclosed | Yes (video diffusion transformer) | Arbitrary output size |
| **FlashVSR** | Apache-2.0 ([repo](https://github.com/OpenImagingLab/FlashVSR)) | Model card metadata: apache-2.0; bundles a Wan 2.1 VAE with no licence stated for it | VSR-120K, unreleased | Yes | Designed for 4× |
| **OpenModelDB community models** (SPAN, Compact) | Per architecture; SPAN is Apache-2.0 | **Per model.** Some carry explicit licences that allow commercial use, e.g. [2x-NomosUni_span_multijpg](https://openmodeldb.info/models/2x-NomosUni-span-multijpg) is CC-BY-4.0. NC variants do not ([licence guide](https://openmodeldb.info/docs/licenses)) | Per model | No | Native 2× models exist |

Per-frame models can shimmer on fine texture and noise from frame to frame.
The temporal models are built to avoid that, at a much higher VRAM cost.

### Training-data terms (open legal questions)

- **DIV2K**: its page says the data is for "academic research purpose only"
  ([source](https://data.vision.ee.ethz.ch/cvl/DIV2K/)). This touches the
  released Real-ESRGAN, SwinIR and Swin2SR weights.
- **Flickr2K, OST**: no primary licence text found. Treat as unclear.
- **REDS**: "released under CC BY 4.0 license", verified
  ([source](https://seungjunnah.github.io/Datasets/reds.html)). The cleanest
  provenance of the set.
- **Vimeo-90K**: the project page states no licence; the clips were downloaded
  from vimeo.com ([source](http://toflow.csail.mit.edu/)).
- Whether a dataset's restriction binds weights trained on it is unsettled law.
  That question needs counsel, not an engineer.

### NVIDIA SDKs

- **RTX Video SDK**: Windows only (64-bit Windows 10+), RTX 20-series or newer
  ([getting started](https://developer.nvidia.com/rtx-video-sdk/getting-started)).
  The public pages show no licence text and do not address server or commercial
  use. The licence inside the SDK download was not read.
- **Maxine Video Effects SDK**: governed by the NVIDIA Software License
  Agreement and product-specific AI terms; the Linux SDK is described as
  designed for server-side use, but downloads sit behind an NVIDIA AI Enterprise
  subscription
  ([catalog](https://catalog.ngc.nvidia.com/orgs/nvidia/teams/maxine/collections/maxine_vfx_sdk)).
- Whether a production SaaS may run either on GeForce cards was **not
  verified**. Treat both as blocked until NVIDIA confirms in writing.

### VRAM and throughput

Reliable figures for these two cards at 720p input were not found. What was:

- **Real-ESRGAN compact** (general-x4v3 class): a community TensorRT benchmark
  reports about 17 fps and under 1 GB at **1080p** input, fp16, on an RTX 3090
  ([vs-mlrt v14](https://github.com/AmusementClub/vs-mlrt/releases/tag/v14)).
  Fully convolutional, so any input size works; tiling and fp16 are supported.
  It should fit 8 GB comfortably. That last sentence is an inference, not a
  measurement.
- **RealESRGAN_x4plus / x2plus** (RRDB): much heavier than compact. No reliable
  figure found. Tiling is available.
- **BasicVSR++ / RealBasicVSR**: no reliable VRAM figure. One forum report shows
  8 GB running out of memory at 1280×720. Community ports add tiling and
  sequence chunking. Native 4× means 720p becomes 5120×2880 before downscaling
  to 1440p, which is wasteful.
- **SeedVR2**: the official repo quotes an 80 GB H100 for 100 frames at 720p.
  Community tooling claims 8 to 16 GB with quantised weights and block swapping,
  without speed figures.
- **FlashVSR**: about 17 fps at 768×1408 on an A100; other GPUs unknown.

### Recommendation

**First integration, on the 8 GB card: a per-frame compact model runner**
(SRVGGNet or SPAN class, fp16, optional tiling), with the weights swappable.

- `realesr-general-x4v3` is the obvious technical starting point: fast, small,
  denoise-strength control, well understood.
- Its weights are the weaker legal position: no stated weights licence, and
  training data that includes research-only DIV2K.
- A native-2× OpenModelDB model with an explicit CC-BY-4.0 weights licence is
  the alternative to evaluate side by side. It needs attribution and a check of
  its own dataset's provenance.
- Building the runner so that weights are a configuration choice means the legal
  decision does not block the engineering.

**Higher quality with temporal consistency, on the 16 GB card: RealBasicVSR**
(Apache-2.0 code, trained on REDS under CC BY 4.0), run with tiling and
chunked sequences. Benchmark VRAM before committing. SeedVR2-3B is worth
evaluating later as a quality upgrade; its training data is undisclosed and, as
a generative model, it can invent detail that was not in the source, which is a
product question as well as a legal one.

**To clear before commercial use**

- The licence of the specific weights file shipped, in writing where the
  repository is silent.
- The training-data position for those weights.
- For RealBasicVSR: the licence of the bundled SPyNet optical-flow weights, and
  MMagic's "LICENSES" caveat if that implementation is used.
- Attribution obligations (CC-BY, BSD, Apache notices) in the product.

## Apple Silicon

An experimental local AI mode on the Mac (PyTorch MPS or Core ML) was
considered and not built. It was explicitly non-blocking, and without a
licensed model chosen it would have been validation work on weights that might
not ship. The `InferenceBackend` interface does not assume CUDA, so a small MPS
backend can be added for development once a model is selected.

## GTA 6 Studio worker

Build the combined worker image from the repository root:

```sh
docker build -t forge-interpolate:local interpolation
docker build -f backend/Dockerfile.gameplay -t forge-gameplay:local backend
image_id=$(docker image inspect --format '{{.Id}}' forge-gameplay:local)
```

Follow the model export and qualification commands in the [interpolation guide](../interpolation/README.md)
using `forge-gameplay:local` as the image and passing its image ID as
`FORGE_IMAGE_DIGEST`. Override the entrypoint with `--entrypoint python` for model
export and benchmarking. Qualify native output and each 720p or 1080p upscale
target (`1440` or `2160`) independently. Use one assigned NVIDIA GPU per
worker and mount model and approved qualification files read-only at runtime.

Apply `alembic upgrade head` to the API database before starting the worker.
Set the same database, Redis, and storage settings as the Studio API in a worker
environment file. For a remote worker use shared object storage. The worker runs
as UID 10001, so any bind mounts for scratch and reports must be writable by that UID.

```sh
docker run --rm --gpus device=0 --env-file /path/to/worker.env \
  -e FORGE_IMAGE_DIGEST="$image_id" \
  -v "$PWD/models:/models:ro" -v "$PWD/qualifications:/qualifications:ro" \
  -v "$PWD/reports:/reports" forge-gameplay:local
```

Studio enables an export option after the corresponding qualified profile is
advertised by an online worker. Gameplay queues match source dimensions and
scale, and jobs wait if available VRAM drops below the measured requirement.
Restart the worker after changing its installed profiles so it subscribes to
the matching queues.
