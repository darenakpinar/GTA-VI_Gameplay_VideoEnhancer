# FORGE — ClipRescue

**ClipRescue** is FORGE's video-enhancement product: a Next.js frontend and a
Python backend that uploads, queues, processes and returns real video.

> **What it does today.** The backend runs **Standard Enhancement**:
> conventional FFmpeg processing (hqdn3d noise reduction, Lanczos 2× scaling,
> H.264 encoding, original audio kept). **It is not AI**, and it cannot recover
> detail that is not in the source. AI restoration on NVIDIA GPU workers is
> designed for but not built; the UI lists it as *Not available*.

| Document | Contents |
| --- | --- |
| [`interpolation/README.md`](interpolation/README.md) | Standalone NVIDIA gameplay interpolation worker, model export and GPU qualification |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | How the frontend, API, queue, worker and storage fit together |
| [`docs/DATABASE.md`](docs/DATABASE.md) | Schema, ER diagram, integrity, concurrency, retention |
| [`docs/GPU_INTEGRATION.md`](docs/GPU_INTEGRATION.md) | GPU plan, model and licence evaluation, remaining AI work |

## Planned ClipRescue feature — FORGE Auditions

Before ordering a full upscale, a creator can compare two restoration agents
on the same five seconds of their own video. ClipRescue selects a passage
with difficult motion or fine detail. Each agent tests an upscaling method
and can adjust it if the preview shows flicker or over-sharpening. The creator
plays both previews alongside the source and chooses an agent for the full clip.

For a public demo, both agents would receive a compressed copy of an HD clip.
Viewers could try to spot the original, see the reveal, and try an agent on
their own footage. A future creator program could pay the author of a
specialist agent when a customer selects it for a paid render.

## Requirements

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 22+ | frontend |
| Python | 3.11+ (developed on 3.12) | backend |
| FFmpeg and FFprobe | recent | `brew install ffmpeg`. Developed on 9.0; the Docker image has 7.1 |
| Docker | any recent | runs Redis and PostgreSQL |

The Studio and Standard Enhancement backend run on an Apple Silicon Mac. The
standalone gameplay interpolation worker requires Linux and an NVIDIA GPU.

## First-time setup

```bash
npm install
```

```bash
python3.12 -m venv backend/.venv && backend/.venv/bin/pip install -r backend/requirements-dev.txt
```

```bash
cp backend/.env.example backend/.env && cp .env.example .env.local
```

## Run it

Start Redis and PostgreSQL:

```bash
docker compose up -d
```

Start the API and one worker (applies database migrations first):

```bash
npm run dev:backend
```

Start the frontend:

```bash
npm run dev
```

Open <http://localhost:3000/studio>, choose an MP4, press **Process video**, and
watch it go through the real pipeline. The result appears next to your original
and can be downloaded.

| Service | URL |
| --- | --- |
| Frontend | <http://localhost:3000> |
| API | <http://localhost:8000/api/v1> |
| API docs (development only) | <http://localhost:8000/docs> |
| Health | <http://localhost:8000/api/v1/health> |

### Running the pieces separately

```bash
cd backend && .venv/bin/alembic upgrade head
```

```bash
cd backend && .venv/bin/uvicorn app.main:create_app --factory --port 8000
```

```bash
cd backend && .venv/bin/python -m app.workers.enhancement_worker
```

Run the worker command in more terminals for more workers; they coordinate
through Redis and the database.

### Without PostgreSQL

Set `FORGE_DATABASE_URL=sqlite:///./var/forge.db` in `backend/.env`. Redis is
still required for the queue.

### Everything in containers

```bash
docker compose --profile app up -d --build
```

Builds a CPU image (Python + FFmpeg) and runs the API and a worker in it.
Running natively is faster for day-to-day work on a Mac.

### Demo mode

Remove `NEXT_PUBLIC_FORGE_API_URL` from `.env.local` and the frontend runs
without a backend: processing is simulated in the browser, nothing is uploaded,
and no output is produced. Demo mode is labeled as such everywhere and never
mixes with real jobs. If the backend is configured but unreachable, the Studio
says so and disables processing; it does not fall back to the simulation.

## Submit a test job from the command line

Generate a clip:

```bash
ffmpeg -y -f lavfi -i "testsrc2=size=640x360:rate=30:duration=3" -f lavfi -i "sine=frequency=440:duration=3" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest /tmp/clip.mp4
```

Upload it (the cookie jar holds your guest session):

```bash
curl -s -H "Origin: http://localhost:3000" -c /tmp/forge.jar -b /tmp/forge.jar -F "file=@/tmp/clip.mp4;type=video/mp4" http://localhost:8000/api/v1/uploads
```

Create a job with the `id` from the response:

```bash
curl -s -H "Origin: http://localhost:3000" -c /tmp/forge.jar -b /tmp/forge.jar -H "Content-Type: application/json" -d '{"uploadId":"<UPLOAD_ID>","preset":"balanced","upscaleFactor":2}' http://localhost:8000/api/v1/jobs
```

Poll it, then download the result:

```bash
curl -s -b /tmp/forge.jar http://localhost:8000/api/v1/jobs/<JOB_ID>
```

```bash
curl -s -b /tmp/forge.jar -o /tmp/enhanced.mp4 http://localhost:8000/api/v1/jobs/<JOB_ID>/download
```

## Configuration

Frontend (`.env.local`):

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_FORGE_API_URL` | Base URL of the API. Unset means demo mode. Public: compiled into the bundle |
| `NEXT_PUBLIC_BROWSER_GPU` | `1` enables **Use my GPU** in Gameplay Studio (build time). Default `0` |
| `NEXT_PUBLIC_CF_WEB_ANALYTICS_TOKEN` | Cloudflare Web Analytics site token for cookie-free page-view counts (build time). Unset loads no analytics |

Backend (`backend/.env`, all prefixed `FORGE_`). The full list with comments is
in [`backend/.env.example`](backend/.env.example); the ones you are most likely
to change:

| Variable | Default | Purpose |
| --- | --- | --- |
| `FORGE_DATABASE_URL` | SQLite file | PostgreSQL URL in `.env.example` |
| `FORGE_REDIS_URL` | `redis://localhost:6379/0` | Queue, rate limits, worker registry |
| `FORGE_PUBLIC_API_URL` | `http://localhost:8000` | How the browser reaches the API (used in media URLs) |
| `FORGE_CORS_ORIGINS` | `http://localhost:3000,…` | Web origins allowed to call the API |
| `FORGE_STORAGE_BACKEND` | `local` | `local` or `s3` |
| `FORGE_STORAGE_ROOT`, `FORGE_WORK_DIR` | `backend/var/…` | Private storage and scratch space |
| `FORGE_ASSET_RETENTION_HOURS` | `24` | When uploads and results are deleted |
| `FORGE_JOB_TIMEOUT_SECONDS`, `FORGE_JOB_MAX_ATTEMPTS` | `600`, `3` | Per-attempt budget and retry limit |
| `FORGE_AI_BACKEND` | unset | A real inference backend. Unset: AI mode stays unavailable |

With `FORGE_ENVIRONMENT=production` the backend refuses to start with the
placeholder secret or without secure cookies.

## Input limits

MP4 container, H.264 video, up to 300 MB and 30 seconds. Standard Studio
accepts up to 1280×720 (or 720×1280). Gameplay Studio also accepts landscape
1920×1080 and offers separate worker-qualified 1440p and 4K export targets.
The browser checks these first to save a pointless upload;
the server checks them again with FFprobe on the bytes it received, and the
worker checks once more before processing. Frontend values live in
`src/lib/config/limits.ts`, backend values in `backend/app/core/config.py`.

## Data, privacy and retention

- Uploads and results are stored under `backend/var/storage/` (git-ignored),
  outside anything a web server exposes, under random keys.
- There are no accounts. A guest-session cookie ties your browser to your jobs;
  another browser cannot see or download them.
- Files are deleted 24 hours after they are created, or immediately when you
  remove a job from the Dashboard. Job metadata follows 30 days later.
- Personal data is limited to two logs. The API access log (when
  `FORGE_ACCESS_LOG_DIR` is set) records each request's IP address, time,
  path and status, and is deleted after `FORGE_ACCESS_LOG_RETENTION_DAYS`
  (default 14). Wallet connection records hold a public address, network and
  time, and are deleted after `FORGE_WALLET_EVENT_RETENTION_DAYS` (default 365).
  Behind a Cloudflare tunnel, set `FORGE_TRUSTED_PROXIES` so the IP (and the
  per-visitor rate limits) use the visitor's address, not the tunnel's.
  `python -m app.cli visits` reports hourly page views and unique IPs.
- No payment data is stored.
- **Use my GPU** (Gameplay Studio, behind `NEXT_PUBLIC_BROWSER_GPU`) renders
  entirely in the browser. The clip and the finished MP4 never leave the
  device, and no upload, job or session is created. The browser downloads the
  RIFE model (about 22 MB compressed) and the ONNX Runtime files from
  `/browser-gpu/` on first use and keeps the model in its cache. Like any
  static file, those downloads can appear in web-server access logs.
  Requirements, limits and qualification are in
  [docs/BROWSER_GPU_RENDERING.md](docs/BROWSER_GPU_RENDERING.md).

## Inspecting and resetting

Logs are JSON lines on stderr from both processes (`npm run dev:backend` prints
them together). Each job transition is logged with its job id.

Health, queue depth and online workers:

```bash
curl -s http://localhost:8000/api/v1/health
```

A job's full history, including internal failure detail:

```bash
docker compose exec postgres psql -U forge -d forge -c "SELECT created_at, event_type, from_status, to_status, attempt, data FROM job_events ORDER BY id DESC LIMIT 20"
```

Delete expired files and metadata now:

```bash
cd backend && .venv/bin/python -m app.cli cleanup
```

Requeue or fail jobs left behind by a dead worker:

```bash
cd backend && .venv/bin/python -m app.cli recover
```

Wipe all local data (database rows, stored videos, queue):

```bash
cd backend && .venv/bin/python -m app.cli reset-dev --yes
```

Remove the containers and their volumes as well:

```bash
docker compose down -v
```

## Tests

| Command | What it runs |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest: frontend unit tests |
| `npm run test:backend` | pytest: backend, with real FFmpeg |
| `npm run test:e2e` | Playwright: Chromium against the running stack |
| `npm run build` | Next.js production build |

The backend suite is hermetic by default (SQLite, in-memory Redis, temp
storage) and generates its test videos with FFmpeg. To run it against
PostgreSQL and an S3-compatible store:

```bash
docker compose exec postgres psql -U forge -d forge -c "CREATE DATABASE forge_test"
```

```bash
docker compose --profile s3 up -d
```

```bash
cd backend && FORGE_TEST_DATABASE_URL=postgresql+psycopg://forge:forge_local_dev@localhost:5432/forge_test FORGE_TEST_S3_ENDPOINT=http://localhost:8333 .venv/bin/python -m pytest
```

The end-to-end suite needs Redis and PostgreSQL up, and Chromium installed once:

```bash
npx playwright install chromium
```

It starts the API, worker and frontend itself if they are not already running.

### Results (2026-11-16, macOS, Apple Silicon)

| Suite | Result |
| --- | --- |
| `npm run typecheck`, `npm run lint`, `ruff check` | Pass |
| Vitest | 66 passed |
| pytest — SQLite, in-memory Redis, local storage | 138 passed, 2 skipped (the S3 tests) |
| pytest — PostgreSQL 16, SeaweedFS (S3) | 140 passed |
| Playwright — Chromium | 7 passed |
| `npm run build` | Pass, in live mode and in demo mode |
| Backend Docker image | Builds; FFmpeg and the standard engine available inside it |

What the backend tests cover:

| Area | Examples |
| --- | --- |
| Upload validation | wrong codec, too long, too large a frame, oversized file cut off mid-stream, non-MP4 content with an `.mp4` name, malformed MP4, empty file |
| Job API | creation, duplicate and idempotent requests, unknown preset/scale/mode, AI mode refused, active-job limit, queue outage |
| Processing (real FFmpeg) | full pipeline and independent FFprobe check of the download, all presets, silent clips, range requests, measured progress |
| Failure handling | corrupt input, output failing verification, transient failure retried, retries exhausted, timeout, duplicate delivery, worker that lost its claim |
| Cancellation | queued job, and a job cancelled while FFmpeg is running |
| Authorization | another session and an anonymous client get 404 on every job and media route; copied source, preview and download URLs require the owner cookie |
| Database integrity | foreign keys, ownership, CHECK constraints, unique indexes, concurrent claims and finalization |
| Migrations | upgrade matches the models, downgrade, linear history |
| Retention | expiry, purge order, files in use, storage failure, orphan sweep, dead-worker recovery |
| AI adapter | unavailable without a backend; frame pipeline with a test double; an unenhanced result is rejected |

What the Playwright suite does in a real browser: uploads a clip through the
Studio, watches the real job, checks that the comparison shows a 640×360
original beside a 1280×720 output playing in step, downloads the file and
verifies it with FFprobe, then finds and removes the job on the Dashboard. It
also covers cancelling mid-run with measured progress on screen, a clip that
fails processing, a rejected codec, server-side enforcement when the browser is
bypassed, an unreachable backend, and one visitor being unable to see another's
jobs.

### Not verified

- **NVIDIA GPUs.** Neither GPU host was reachable. GPU detection
  (`nvidia-smi`), a CUDA image and any inference are untested. No model exists
  in the codebase.
- **The forking and spawning worker classes.** macOS uses the in-process
  worker; the Linux default was not run. The Docker image was built and its
  engine checked, but a job was not run inside the container.
- **Production S3 providers.** The S3 adapter was tested against SeaweedFS only.
- **Load.** Nothing was load tested. Rate limits and quotas are unit tested, not
  tuned.
- **Safari, Firefox and physical phones.** Chromium only.
- **Real-world footage.** Tests use generated clips, plus the bundled sample in
  a manual browser pass. Phone videos with rotation metadata, variable frame
  rates or unusual audio are handled in code but were not tested with real files.

## Routes

| Route | Purpose |
| --- | --- |
| `/` | Landing page: 3D hero, illustrative before/after player, features, FAQ |
| `/studio` | Upload a clip, choose a preset, process it, compare and download |
| `/dashboard` | Your jobs: status, input and output details, compare, download, remove |
| `/pricing` | Plan structure and credit factors (no prices, no checkout) |
| `/ecosystem` | FORGE roadmap and the planned `$FORGE` token |

The before/after pair on the landing page is still the bundled illustrative
sample (`public/demo/`, rendered by `scripts/generate-demo-clips.swift`), and is
labeled as not being model output. Comparisons in the Studio and Dashboard are
your own original and its real result.

## Project layout

```text
src/            Next.js frontend (app, components, features, lib, types)
e2e/            Playwright specs
backend/app/    FastAPI app: api, core, db, schemas, services, processing, workers
backend/migrations/   Alembic
backend/tests/  pytest
docs/           DATABASE.md, GPU_INTEGRATION.md
scripts/        dev-backend.sh, generate-demo-clips.swift
compose.yaml    Redis, PostgreSQL, optional S3 store and containerised backend
```

## Known limitations

- **Standard Enhancement is not AI.** It reduces noise and resamples. On clean
  footage the visible difference is mostly the larger frame.
- **Guest sessions only.** Clearing cookies loses access to your jobs. There is
  no sign-in, and no way to recover a session.
- **Progress** is measured only during the FFmpeg pass. Validation and
  verification show activity without a percentage.
- **Status updates are polled** once a second. Server-sent events would be a
  change inside `HttpEnhancementClient` only.
- **One processing mode is selectable.** The Studio always submits `standard`.
- **Cancellation of a running job is cooperative** and takes about a second.
- **Export access.** Clips up to and including 10 seconds are free. For longer clips the live API checks a session-bound wallet signature and the balance of the configured FORGE ERC-20 token. Configure the chain ID, RPC endpoint, contract address and minimum whole-token balance in `backend/.env` using the holder settings in `backend/.env.example`. Until configured, longer exports are unavailable. Browser demo runs produce no export.

Guest sessions and wallet authorization are documented in [the access audit](docs/ACCESS_AUDIT.md).
