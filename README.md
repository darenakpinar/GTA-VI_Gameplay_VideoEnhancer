# FORGE

![FORGE Gameplay Studio: Experience GTA VI in 4K at 60 FPS](docs/images/forge-studio-hero.webp)

**FORGE is an AI video enhancer for GTA VI gameplay.** It turns 30 FPS captures
into smooth 60 FPS video and upscales them to 1440p or 4K, right in your
browser, on your own GPU. Your clip never leaves your device.

**Live at [forgeenhance.xyz](https://forgeenhance.xyz)** · Studio:
[forgeenhance.xyz/studio](https://forgeenhance.xyz/studio)

> FORGE is an independent project. It is not affiliated with, endorsed by or
> sponsored by Rockstar Games or Take-Two Interactive. *Grand Theft Auto* and
> *GTA* are trademarks of Take-Two Interactive.

---

## What it does

| | |
| --- | --- |
| **AI frame interpolation** | Doubles the frame rate: 30 → 60 FPS (29.97 → 59.94, 24 → 48, 25 → 50). A neural network predicts the in-between frame for every pair. |
| **GPU upscale** | Exports at Original, 1440p or 4K. Choose fast bicubic resizing on the GPU, or **AI detail**, an upscaler fine-tuned on GTA VI gameplay (see below). |
| **Cinematic style** | Optional film-look grade: deeper shadows, warm highlights, teal shadows. |
| **Raw captures welcome** | MP4, MOV, MKV, WebM and MPEG-TS with H.264, HEVC, VP9 or AV1, including variable frame rate, portrait, rotated and 10-bit SDR clips. Pictures larger than 1080p are scaled to fit, long clips get trim handles, and black bars can be cropped in one click. |
| **Cut-aware** | Detects hard cuts on the GPU and holds the frame instead of blending two shots together. |
| **Verified export** | Every MP4 is checked for frame count, timing, size and audio before you can download it. Source audio is kept. |
| **Private by design** | Rendering runs in the browser with WebGPU and WebCodecs. Nothing is uploaded. |

### Access and $FORGE

- **Free:** clips up to **10 seconds** on your own GPU.
- **Holders:** a verified wallet holding at least **€4.99 worth of $FORGE**
  unlocks clips up to **30 seconds** on your GPU. A cloud tier (**€7.99 worth**,
  300 seconds a week) is planned.
- **$FORGE** is on **Robinhood Chain** (chain 4663):
  [`0xfA2091A09D222A2c631c6d4Acc817C6f0f448001`](https://robinhoodchain.blockscout.com/token/0xfA2091A09D222A2c631c6d4Acc817C6f0f448001).
  The token minimums follow the live price. The API reads the most liquid
  Uniswap pool through DexScreener and converts it with Chainlink's EUR/USD feed.
- **Wallets:** any browser wallet extension (MetaMask, Rabby and others), or
  scan a WalletConnect QR code with a mobile wallet such as **Robinhood
  Wallet**. Verification only asks you to sign a message, and your tokens stay
  in your wallet. If your wallet isn't on Robinhood Chain, FORGE offers to switch
  to it or to add it.

---

## The AI models

FORGE runs two neural networks, both in your browser through ONNX Runtime Web on
WebGPU.

| Feature | Model | Trained by FORGE? | License |
| --- | --- | --- | --- |
| **AI frame interpolation** (60 FPS) | [Practical-RIFE](https://github.com/hzwer/Practical-RIFE) **4.25**, exported as fixed-size FP32 ONNX for 720p and 1080p | **No.** These are the official pretrained weights, unchanged. | MIT |
| **AI detail** upscaling (optional) | Compact SRVGG network, warm-started from [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) `realesr-general-x4v3` | **Yes.** Fine-tuned on **GTA VI gameplay frames** (below). | BSD-3-Clause (base model) |

### How AI detail was fine-tuned on GTA VI frames

The goal was an upscaler that knows the look of GTA VI: palm fronds and foliage,
road markings, signage, car paint, HUD text and the map overlay.

- **Data.** Frames sampled from about **1 h 44 min of 4K (3840×2160) HDR
  60 FPS GTA VI gameplay**: driving, city streets, highways and coastline. The
  HDR (PQ/BT.2020) video was converted to SDR BT.709 with a LUT, so training
  matches what players actually capture.
- **Pairs.** Each training example is a high-resolution crop and the same crop
  at half resolution. Two variants were made from every crop:
  - **clean:** downscaled only;
  - **compressed:** re-encoded with H.264 at CRF 18–35, some encoded twice, to
    imitate the recordings and re-uploads people actually have.
- **Training.** A short warm-start fine-tune of the 2× residual network:
  - L1 loss plus an edge (gradient) loss;
  - AdamW with a cosine learning-rate schedule, batch size 4, 48-pixel crops.
- **Selection.** Separate time ranges and clips were held out for evaluation.
  The checkpoint was chosen at **step 1,200**:

  | Held-out set | Gain over bicubic |
  | --- | --- |
  | Clean frames | **+0.44 dB** PSNR |
  | Compressed frames | **+0.02 dB** PSNR |

  Full-clip regression renders on unseen gameplay were checked before release.
  The gain is mostly sharper edges and text on clean captures. On heavily
  compressed video, AI detail stays close to bicubic.
- **Shipped as** an FP32 model plus an FP16 variant for speed. Each is
  checksum-pinned (`public/browser-gpu/super-resolution/manifest.json`) and
  calibrated on your GPU before every render. If the FP16 path fails, Studio
  falls back to FP32.

The interpolation model was **not** retrained. RIFE 4.25 already generalises
well to game footage. FORGE checks it instead:
- **Every export** is verified against the reference model on your GPU before
  the model is used.
- **Qualification** compares its in-between frames with real 60 FPS frames that
  were held back, and requires it to beat simple frame repetition.

On an RTX 4060 Ti test render, the interpolated frames scored SSIM **0.9912**,
against **0.9899** for repeating the previous frame.

---

## How a render works

```text
your clip ─► WebCodecs decode ─► conform to a constant frame rate ─► YUV planes on the GPU
         ─► cut detection ─► RIFE 4.25 midpoint frames ─► per-video cleanup
            (denoise, deblock, sharpen, anti-alias, measured from your clip)
         ─► upscale (bicubic or AI detail) ─► optional Cinematic grade
         ─► WebCodecs H.264 encode ─► MP4 with your original audio ─► verify ─► download
```

- **Render effort** (25–100%) paces the GPU, so your computer stays usable.
- **The colour pipeline** reads the decoded YUV planes directly and converts them
  with the source's own matrix. Browser colour management isn't involved, so
  colours match the original.
- **Requirements:** a desktop browser with WebGPU and WebCodecs, such as Chrome
  or Edge on Windows or Apple-silicon Macs.

Full design and qualification plan:
[`docs/BROWSER_GPU_RENDERING.md`](docs/BROWSER_GPU_RENDERING.md).

**Cloud rendering** on an NVIDIA GPU (RTX 4060 Ti) uses the same RIFE 4.25
model through a native LibTorch/CUDA worker (`interpolation/`). The worker is
built and passes a test render. It opens once every output profile has passed
qualification.

---

## Tech stack

- **Frontend:** Next.js 16, React 19, TypeScript, Tailwind CSS 4, Three.js
  (React Three Fiber) for the 3D scenes.
- **In-browser rendering:**
  - WebGPU and WGSL shaders;
  - WebCodecs and [Mediabunny](https://mediabunny.dev) for demuxing and muxing;
  - ONNX Runtime Web (WebGPU execution provider).
- **Wallets:** EIP-6963 browser wallets, WalletConnect (Reown) for mobile,
  Sign-In-With-Ethereum-style signed messages.
- **Backend:**
  - FastAPI, PostgreSQL (SQLAlchemy and Alembic), Redis and RQ workers;
  - FFmpeg for the cloud conform and verification;
  - holder checks by direct JSON-RPC balance reads.
- **GPU worker:** C++ LibTorch, CUDA and NVDEC/NVENC (`interpolation/`).
- **Hosting:** Docker Compose behind a Cloudflare tunnel.

---

## Run it locally

### Requirements

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 22+ | frontend |
| Python | 3.11+ (developed on 3.12) | backend |
| FFmpeg and FFprobe | recent | `brew install ffmpeg` |
| Docker | any recent | runs Redis and PostgreSQL |

### Setup

```bash
npm install
```

```bash
python3.12 -m venv backend/.venv && backend/.venv/bin/pip install -r backend/requirements-dev.txt
```

```bash
cp backend/.env.example backend/.env && cp .env.example .env.local
```

To try **Use my GPU** locally, set `NEXT_PUBLIC_BROWSER_GPU=1` in `.env.local`.
Set `NEXT_PUBLIC_BROWSER_AI_DETAIL=1` as well to enable AI detail.

### Start

```bash
docker compose up -d
```

```bash
npm run dev:backend
```

```bash
npm run dev
```

Open <http://localhost:3000/studio>.

| Service | URL |
| --- | --- |
| Frontend | <http://localhost:3000> |
| API | <http://localhost:8000/api/v1> |
| API docs (development only) | <http://localhost:8000/docs> |
| Health | <http://localhost:8000/api/v1/health> |

**Demo mode:** remove `NEXT_PUBLIC_FORGE_API_URL` from `.env.local` and the
frontend runs without a backend. Demo runs are labelled as such everywhere.

### Configuration

Frontend (`.env.local`, compiled into the bundle at build time):

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_FORGE_API_URL` | Base URL of the API. Unset means demo mode |
| `NEXT_PUBLIC_BROWSER_GPU` | `1` enables **Use my GPU** in Studio |
| `NEXT_PUBLIC_BROWSER_AI_DETAIL` | `1` enables the AI detail upscaler |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Reown project ID for mobile wallet QR pairing |
| `NEXT_PUBLIC_CLOUD_RENDERING` | `1` shows **Render in the cloud** (needs a qualified GPU worker) |
| `NEXT_PUBLIC_CF_WEB_ANALYTICS_TOKEN` | Cloudflare Web Analytics token. Unset loads no analytics |

Backend (`backend/.env`, all prefixed `FORGE_`). The full commented list is in
[`backend/.env.example`](backend/.env.example), including:

- **Holder access:** chain, token, RPC, balance block, live-pricing tiers,
  liquidity guard and EUR/USD RPC.
- **Access log:** directory and retention.
- **Trusted proxies:** the peers allowed to report the visitor's IP behind the
  Cloudflare tunnel.
- **Storage, queue and retention** settings.

With `FORGE_ENVIRONMENT=production`, the backend refuses to start with insecure
cookies or non-HTTPS origins and RPCs.

---

## Tests

| Command | What it runs |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest: frontend and browser-GPU unit tests |
| `npm run test:backend` | pytest: backend, with real FFmpeg and real wallet signatures |
| `npm run test:e2e` | Playwright against the running stack (needs Redis and PostgreSQL) |
| `npm run build` | Next.js production build |

These scripts exercise the real worker on a real GPU:
- `scripts/browser-gpu/benchmark.mjs` and `qualify.py`: render benchmarks and
  qualification runs;
- `failures.mjs`: GPU-loss and fault injection;
- `cuts.mjs`: cut detection;
- `quality.py`: comparison against the PyTorch reference.

---

## Pages

| Route | Purpose |
| --- | --- |
| `/` | Landing page |
| `/studio` | Gameplay Studio: load a clip, render on your GPU, compare and download |
| `/technology` | How the pipeline works, with an interactive demo |
| `/model-lab` | A live 3D world of the AI agents behind FORGE |
| `/pricing` | Free tier, holder tiers, live $FORGE minimums, wallet connection |
| `/ecosystem` | Roadmap and $FORGE status |
| `/dashboard` | Your cloud jobs and local render history |
| `/how-it-works`, `/supported-formats`, `/faq`, `/privacy` | Guides |

---

## Privacy

- **Local renders never upload anything.** The clip and the finished MP4 stay on
  your device.
- **API request logs** record your IP address, the time and the address
  requested. They're kept for **14 days** for security, abuse prevention and
  visitor counts.
- **Wallet records** hold a public address, network and time. They're kept for
  **365 days** to count holders. They never include an IP address or a link to
  your videos.
- **Cloud uploads,** when enabled, are deleted 24 hours after creation.

Details: [forgeenhance.xyz/privacy](https://forgeenhance.xyz/privacy).

---

## Project layout

```text
src/                    Next.js frontend (app routes, components, features, lib)
public/browser-gpu/     In-browser render worker, WGSL renderer, ONNX models and manifests
backend/                FastAPI API, workers, Alembic migrations, pytest suite
interpolation/          Native NVIDIA (LibTorch/CUDA) gameplay interpolation worker and model export
scripts/browser-gpu/    Benchmarks, qualification, quality and fault-injection tools
docs/                   Architecture, browser GPU plan, GPU integration, database, audits
e2e/                    Playwright specs
compose.yaml            Redis, PostgreSQL and the containerised backend
```

More: [`ARCHITECTURE.md`](ARCHITECTURE.md) ·
[`docs/BROWSER_GPU_RENDERING.md`](docs/BROWSER_GPU_RENDERING.md) ·
[`docs/GPU_INTEGRATION.md`](docs/GPU_INTEGRATION.md) ·
[`docs/DATABASE.md`](docs/DATABASE.md) ·
[`interpolation/README.md`](interpolation/README.md)

---

## Credits and licenses

| Component | License |
| --- | --- |
| [Practical-RIFE](https://github.com/hzwer/Practical-RIFE) 4.25 weights (frame interpolation) | MIT |
| [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) `realesr-general-x4v3` (base of AI detail) | BSD-3-Clause |
| [ONNX Runtime Web](https://onnxruntime.ai) | MIT |
| [Mediabunny](https://mediabunny.dev) | MPL-2.0 |
| Wallet icons, © 2024 0xa3k5 (`public/wallets/LICENSE.txt`) | MIT |
| [Duskline](https://github.com/Srikarmk/duskline) gameplay clip used in the Studio comparison | MIT |

GTA VI gameplay footage used for fine-tuning and evaluation is © Rockstar Games.
It isn't redistributed in this repository.
