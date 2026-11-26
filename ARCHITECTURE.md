# FORGE — Architecture

FORGE's first product, ClipRescue, is a Next.js frontend and a Python backend
that really processes video.

- **Frontend** (`src/`): the Studio, the Dashboard and the marketing pages.
- **Backend** (`backend/`): a FastAPI API, a PostgreSQL schema, a Redis/RQ job
  queue and a worker that runs FFmpeg.

Standard Enhancement runs conventional FFmpeg filters. Gameplay processing uses an independently deployed RIFE worker when a qualified profile is online. The generic AI restoration adapter requires a configured inference backend. The current audit records the schema, transaction boundaries, deployment sequence and validation evidence. [Backend audit](docs/BACKEND_AUDIT.md) · [Database](docs/DATABASE.md) · [GPU integration](docs/GPU_INTEGRATION.md)

## System overview

```text
 Browser (Next.js, src/)
    │  HTTPS + guest-session cookie            private media URLs
    v                                                    ^
 ┌─────────────────────────────── FastAPI (backend/app) ─┴───────────────┐
 │  /api/v1/uploads   stream to disk, FFprobe, validate, store           │
 │  /api/v1/jobs      create, list, status, cancel, delete, download     │
 │  /api/v1/health, /engines                                             │
 └──────┬───────────────────────────┬───────────────────────────┬────────┘
        │ rows                      │ job id                    │ objects
        v                           v                           v
   PostgreSQL                  Redis (RQ queue,          Storage (private):
   owners, sessions,           rate limits,              local directory, or
   assets, jobs, events        worker registry)          an S3-compatible bucket
        ^                           │                           ^
        │ claim, heartbeat,         v                           │ fetch input,
        │ state changes      ┌──────────────┐                   │ put output
        └────────────────────┤    Worker    ├───────────────────┘
                             │ FFmpeg engine│
                             └──────────────┘
```

Three things are true of this layout and are relied on throughout:

1. **The database is the source of truth.** The queue carries only a job id.
   If Redis loses everything, the queue is rebuilt from the QUEUED rows.
2. **The API and the worker share no filesystem.** They exchange storage keys
   and go through the storage adapter, so the worker can be on another machine.
3. **A job completes only with a verified output.** There is no path that marks
   a job COMPLETED, or shows a download, without a file that passed verification.

## Stack

| Concern    | Choice                                                              |
| ---------- | ------------------------------------------------------------------- |
| Framework  | Next.js 16 (App Router, Turbopack, Cache Components), React 19      |
| Language   | TypeScript, strict                                                  |
| Styling    | Tailwind CSS 4, design tokens in `src/app/globals.css`              |
| Components | shadcn/ui on Radix primitives (`src/components/ui`)                 |
| Motion     | `motion` for scroll reveals; CSS animations for above-the-fold      |
| 3D         | three.js via React Three Fiber and drei                             |
| API        | Python 3.12, FastAPI, Pydantic 2                                    |
| Database   | PostgreSQL 16, SQLAlchemy 2.x, Alembic (SQLite for zero-setup dev)  |
| Queue      | Redis 7, RQ                                                         |
| Processing | FFmpeg and FFprobe, run as child processes without a shell          |
| Storage    | Local private directory, or any S3-compatible bucket                |
| Tests      | Vitest (frontend units), pytest (backend), Playwright (end to end)  |

Every frontend route is statically prerendered. All dynamic behaviour is
client-side, against the API.

## Module map

```text
src/
  app/                  Routes. Thin: metadata plus composition of components.
  components/
    ui/                 shadcn primitives + StatusPill. No product knowledge.
    layout/             Header, footer, section headings, scroll reveal, providers.
    landing/            Homepage sections.
    three/              Hero scene (R3F), its lazy wrapper, and the static fallback.
    video/              VideoComparison, the reusable before/after player.
    studio/             Studio panels and the workspace that composes them.
    dashboard/          Job list.
  features/
    upload/             File validation, MP4 container reader, metadata inspection,
                        useVideoFile (owns the object URL).
    enhancement/        Presets, output-size maths, pipeline stages, Studio phases.
    jobs/               JobStore (client cache of jobs) and the useJobs hook.
  lib/
    api/                EnhancementApi interface, HTTP client, wire mapping, client factory.
    mock/               DemoEnhancementClient, the simulated backend.
    config/             Upload limits, site/nav config, demo asset manifest.
    format.ts           Display formatting (bytes, timecodes, codecs, dates).
    utils.ts            `cn` class-name helper (shadcn convention).
  types/                Domain models shared by UI, demo service and HTTP client.
scripts/                generate-demo-clips.swift, dev-backend.sh.
public/demo/            The two sample clips.
e2e/                    Playwright specs for the real workflow.

backend/
  app/
    main.py             Application factory: middleware, CORS, routers.
    api/                HTTP layer. uploads, jobs, health; deps (session, owner),
                        media (authorisation + range streaming), serializers.
    core/               config (FORGE_* settings), security (tokens,
                        file names), errors (one error shape), logging (JSON).
    db/                 models (the schema), base (types), session (engine).
    schemas/            Pydantic request/response models. camelCase on the wire.
    services/           jobs (state machine, claims, recovery), storage (local/S3),
                        sessions, validation, upload_stream, queue, ratelimit,
                        retention, workers (registry).
    processing/         base (EnhancementEngine contract), ffmpeg_engine,
                        ai_engine (adapter, no model), probe, verify,
                        ffmpeg_runner, registry.
    workers/            enhancement_worker (process), runner (one job),
                        tasks (RQ entry point), maintenance, runtime.
    cli.py              cleanup, recover, reset-dev.
  migrations/           Alembic.
  tests/                pytest.
compose.yaml            Redis, PostgreSQL; optional S3 store, API and worker.
docs/                   DATABASE.md, GPU_INTEGRATION.md.
```

### Dependency rule

```text
app  ->  components  ->  features  ->  lib/api (interface)  <-  lib/mock
                                                            <-  lib/api/http-client
                              \->  types  <-/
```

- `components/` never import `lib/mock`. They reach the backend through
  `getEnhancementApi()` and the `EnhancementApi` interface.
- The one sanctioned exception is `asDemoClient()` in `lib/api/index.ts`, which the
  Studio uses for the "Simulate a failure" demo option. It returns `null` in live mode.
- `features/` hold logic and hooks, no layout. Everything in them is unit-testable
  without a DOM.

## The frontend seam: `EnhancementApi`

`src/lib/api/client.ts` defines the only contract between the UI and whatever
executes jobs:

| Method                              | Purpose                                         |
| ----------------------------------- | ----------------------------------------------- |
| `uploadVideo(file, metadata, opts)` | Upload a source clip, with progress and abort   |
| `createJob({ videoId, settings })`  | Queue an enhancement job                        |
| `getJob(jobId)`                     | Current status and progress                     |
| `watchJob(jobId, listener)`         | Push updates until the job is terminal          |
| `cancelJob(jobId)`                  | Request cancellation                            |
| `getResult(jobId)`                  | The output, or `null`                           |
| `listJobs()`                        | History, newest first                           |
| `deleteJob(jobId)`                  | Remove a finished job and its files             |
| `listModes()`                       | Processing modes and their availability         |

Two implementations, chosen in one place (`getEnhancementApi()`):

- **`HttpEnhancementClient`** (`lib/api/http-client.ts`) — used when
  `NEXT_PUBLIC_FORGE_API_URL` is set. Talks to the FastAPI backend. Exercised by
  unit tests and by the Playwright suite against a running stack.
- **`DemoEnhancementClient`** (`lib/mock/demo-client.ts`) — used when it is
  unset. Simulates the stages on a timer and never produces output.

The two never mix. The choice is a build-time constant, a demo job is flagged
`simulated: true`, and if the backend is unreachable in live mode the UI says so
and disables processing; it does not fall back to the simulation.

`lib/api/wire.ts` holds the backend's JSON shapes and maps them to the domain
types, so components never see backend field names:

| Backend `status` | UI `status` | UI `progress.stage` |
| --- | --- | --- |
| `QUEUED` | `queued` | — |
| `VALIDATING`, `PROCESSING`, `ENCODING`, `FINALIZING` | `processing` | the same, lower-cased |
| `COMPLETED` | `completed` | — |
| `FAILED`, `CANCELLED` | `failed`, `canceled` | the stage it stopped in |

### Domain types (`src/types/enhancement.ts`)

Plain JSON shapes (ISO-8601 strings, no `Date`/`File`). The fields that carry
the honesty guarantees:

- `EnhancementJob.simulated` — `true` for every demo job, `false` for real ones.
- `EnhancementJob.result` — non-null only when the backend produced a verified
  output that is still stored. The UI renders a comparison or a download link
  only then.
- `EnhancementJob.mode` — how the job is processed, in the backend's words,
  including `kind: "conventional" | "ai"`. Shown next to every result.
- `EnhancementJob.pipeline` — the stages this job's engine really performs.
- `JobProgress.stageProgress` / `overall` — `number | null`. Real jobs report a
  number only where the backend measured one (FFmpeg's encode position). `null`
  renders as an indeterminate bar. Nothing is estimated.

## How the simulation stays out of the UI

The demo client does not push fake progress through timers owned by components.
It stores one record per job (`startedAt`, `canceledAt`, `failAt`) and **derives**
the job's status, stage and progress from elapsed time (`materialize()`).

Consequences:

- UI code contains no `setTimeout`/`setInterval` for progress. It subscribes with
  `watchJob`, exactly as it does against the real backend.
- A demo job keeps "running" across client-side navigation and survives a reload,
  because its state is recomputed from the stored start time.
- The client's single interval exists only while something is watching an active
  job, and is cleared when the last one finishes (asserted in tests).
- Records live in `localStorage` under `forge.demo.jobs.v1`. Only metadata is
  stored (file name, size, dimensions, settings). The video itself is never stored.

`JobStore` (`features/jobs/job-store.ts`) is a small external store over the API,
read with `useSyncExternalStore`. The Studio and Dashboard share it, so a job
started in one appears in the other. It knows nothing about demo mode.

## Studio workflow

```text
IDLE -> FILE_SELECTED -> READY -> UPLOADING -> PROCESSING -> COMPLETE
              |            ^                       |
              v            |                       +-> ERROR (job failed)
            ERROR  (validation)                    +-> READY (job canceled)
```

`deriveStudioPhase(inspection, job, uploading)` computes the phase; it is not
stored. `UPLOADING` exists only against a real backend, and its percentage is
the browser's own count of bytes sent. `PROCESSING` and `COMPLETE` are displayed
as `DEMO_PROCESSING` and `DEMO_COMPLETE` whenever `job.simulated` is true.

`JobStore.submit` uploads a file once per session and reuses the upload for
later runs with other settings. Each click sends a fresh `Idempotency-Key`.

Selecting a file runs entirely in the browser:

1. `validateFile` — type/extension, empty file, 300 MB limit. Stops here on failure,
   so an oversized or non-MP4 file is never decoded.
2. `inspectVideo` — a detached `<video>` reads duration and frame size, while
   `readMp4Info` parses the `moov` box for codec fourcc and frame rate (neither is
   exposed by the media element).
3. `validateMetadata` — 30 s, 1280×720 (long edge/short edge, so portrait passes).
   A codec other than H.264 is an error against a real backend (which rejects
   it) and a warning in demo mode.

These browser checks save a pointless upload. They are not the control: the API
repeats every one of them on the bytes it actually received.

`useVideoFile` creates the preview object URL inside an effect and revokes it in
that effect's cleanup, so the URL is released on replace, on remove and on unmount.

Limits live in `lib/config/limits.ts` and are reused by the dropzone, the validator
and the FAQ copy.

### Browser GPU rendering (Gameplay Studio, behind a flag)

With `NEXT_PUBLIC_BROWSER_GPU=1` at build time, Gameplay Studio offers
**Use my GPU** next to **Render in the cloud**. The plan and qualification
rules are in [docs/BROWSER_GPU_RENDERING.md](docs/BROWSER_GPU_RENDERING.md).

- **No backend.** A local run never calls `/api/v1`: no upload, no job row, no
  guest session, no request log. Read endpoints that Studio calls anyway (`GET
  /engines`, `GET /jobs`) use `optional_owner`, so they create no rows either.
  The free 30-second local limit is enforced in the browser only. It is not an
  access control, because the work runs on the visitor's own hardware.
- **What the server does see:** ordinary static GETs from `/browser-gpu/`,
  including the model package for the selected input size. A web server or CDN
  access log can therefore show that an IP fetched the 720p or 1080p model,
  never anything about the clip.
- **Assets** (`public/browser-gpu/`): `worker.mjs`, `gpu.mjs`, `media.mjs`,
  `timing.mjs`; `vendor/` (ONNX Runtime Web and Mediabunny, copied from
  `node_modules` by `scripts/browser-gpu/prepare.mjs` on `predev`/`prebuild`
  and git-ignored); `models/` (`<sha256>.onnx.gz` packages plus
  `manifest.json`, built by `interpolation/export_browser.py`).
- **Caching** (`next.config.ts` `headers()`): model packages are named by their
  digest and served `immutable` for one year, as `application/octet-stream`
  (the worker gunzips them itself, so they must never be sent with
  `Content-Encoding: gzip`). Everything else under `/browser-gpu/`, including
  `manifest.json`, is `no-cache` and revalidated by ETag, so a deploy can't mix
  scripts and runtime files from two releases.
- **Cloud fallback** uses the ordinary `GET /engines` gameplay record. Its
  `qualifiedInputs` list `(width, height, upscaleFactor, targetHeight)`. 720p→1440p
  appears as `upscaleFactor: 2, targetHeight: 0`, and the other targets as
  `upscaleFactor: 1` with a `targetHeight`. Cloud accepts 30, 29.97, 60 and
  59.94 FPS for every profile. Cloud is free only up to `FREE_CLIP_SECONDS`
  (10 s); longer cloud runs need holder access (`GET /wallet/policy`).

### Next.js 16 note: routes are hidden, not unmounted

With Cache Components enabled, navigating away wraps the previous route in React
`<Activity mode="hidden">`: state is kept, effects are cleaned up, and they re-run
on return. The code relies on this deliberately:

- The Studio keeps the selected file and settings when you visit the Dashboard and
  come back. Its object URL is revoked while hidden and recreated on return.
- `VideoComparison` and the Studio preview pause in effect cleanup so hidden routes
  do not keep playing.

## `VideoComparison`

`components/video/video-comparison.tsx` takes two `{ src, label?, poster? }` sources
and renders both in one transport. For a real job these are the session-protected URLs of
the stored original and the stored output (`EnhancementResult.originalUrl` /
`outputUrl`), streamed from the API with HTTP range requests so seeking works.

- The resolutions shown under the stage are read from the decoded videos, not
  passed in, and the `processing` line states the mode, e.g. "Standard
  Enhancement · FFmpeg (conventional, not AI)".
- If either video fails to load, the player shows an error. It never
  substitutes other content.

- The enhanced video is the clock and the only audible track; the original is
  re-aligned when it drifts more than 80 ms.
- Slider mode clips the original with `clip-path`; side-by-side mode re-lays-out the
  **same** two elements, so switching does not reload or desync them.
- The divider is a `role="slider"` (arrow keys, Home/End, pointer drag with capture).
- Expanded view uses the Fullscreen API when available and a fixed overlay otherwise.
- Media state is read with `useSyncExternalStore` rather than `onLoadedMetadata`,
  because a prerendered `<video>` can finish loading before hydration attaches
  React handlers.

The bundled sample pair (`lib/config/demo-assets.ts`) is rendered by
`scripts/generate-demo-clips.swift` from one procedural scene: a clean 1280×720
master and a 640×360 copy with added grain and a starved bitrate. Neither is model
output, and every place that shows it says so.

## 3D hero

`components/three/hero-visual.tsx` renders a static SVG first, then lazy-loads
`hero-scene.tsx` (`next/dynamic`, `ssr: false`) and cross-fades to it.

- Transparent canvas with `pointer-events: none`: no visible viewport, and it never
  intercepts scrolling or clicks. Parallax uses a window-level pointer listener.
- `frameloop` is `"never"` while scrolled out of view, `"demand"` (a single still)
  under `prefers-reduced-motion`, and `"always"` otherwise.
- No WebGL, a lost context, or a render error all fall back to the SVG.
- Panel artwork is drawn to canvas textures at runtime and lighting comes from
  drei `Lightformer`s, so the scene downloads no images or HDR files.

It is an original React Three Fiber scene rather than Spline: the connected Spline
account is on the Free plan, whose exports carry the Spline logo, and the brief
rules out hiding it.

## Backend

### API (`/api/v1`)

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/uploads` | Upload one MP4 (`multipart/form-data`, field `file`) |
| `GET` | `/uploads`, `/uploads/{id}` | The caller's uploads |
| `GET` | `/uploads/{id}/content` | Stream the original (owner cookie) |
| `POST` | `/jobs` | Create a job: `{ uploadId, preset, upscaleFactor, mode }` |
| `GET` | `/jobs`, `/jobs/{id}` | History and status |
| `POST` | `/jobs/{id}/cancel` | Cancel |
| `GET` | `/jobs/{id}/download` | Stream the output (owner cookie) |
| `DELETE` | `/jobs/{id}` | Remove a finished job and delete its files |
| `GET` | `/engines` | Processing modes and availability |
| `GET` | `/health`, `/health/live` | Readiness and liveness |

Phase 1 sketched these as `/v1/videos` and `/v1/jobs/{id}/result`. They became
`/api/v1/uploads` and a `/download` endpoint; only `HttpEnhancementClient`
changed on the frontend.

Errors always have the shape `{ code, message, retryable, details? }`. Messages
are written for end users and never contain paths, SQL or FFmpeg output.

### Upload path

1. The body is parsed as it arrives (`services/upload_stream.py`), not buffered:
   at most 300 MB of file content is written by default, the first bytes must
   look like an MP4, and memory use is one network chunk.
2. The file goes to a scratch directory under a generated name. The client's
   file name is never used to build a path; it is reduced to a display name.
3. FFprobe inspects the stream with the MP4 demuxer forced and protocols limited
   to local files, so a crafted file cannot make it read playlists or URLs.
4. Rules are applied to what FFprobe measured: MP4, H.264, ≤ 30 s, ≤ 1280×720.
5. Only then is the file moved to private storage and a `media_assets` row
   committed. Any failure removes the file.

### Sessions and access

There are no accounts yet. The first upload starts a **guest session**: a random
256-bit token in an `HttpOnly`, `SameSite=Lax` cookie, stored as a SHA-256 hash.
Every query is scoped to the session's owner; someone else's job is a 404.
Anonymous reads create nothing. Media is served only through the API, to the
owner's cookie. Browser writes require an allowed Origin. The wallet session upgrade and
cloud processing policy are described in [the access audit](docs/ACCESS_AUDIT.md). Uploads, job creation and
session creation are rate limited, and each owner has a cap on unfinished jobs
and on stored bytes.

### Jobs, queue and worker

Creating a job writes a QUEUED row (idempotently) and then enqueues the job id.
A worker claims it with a conditional update, which hands it a claim token that
fences every later write. The full state machine, idempotency rules, concurrency
controls and recovery are in [`docs/DATABASE.md`](docs/DATABASE.md).

The worker (`workers/runner.py`) runs one job as:

```text
claim ─> fetch input from storage ─> FFprobe + re-validate        (VALIDATING)
      ─> engine.prepare ─> engine.process                          (PROCESSING [, ENCODING])
      ─> engine.finalize (verify) ─> store output ─> complete      (FINALIZING)
```

- **Progress** is FFmpeg's own `out_time` divided by the clip duration, read
  from `-progress`. Stages that cannot be measured report `null`.
- **Heartbeat** runs on a thread once a second: liveness, progress, and a check
  for cancellation or a lost claim.
- **Cancellation**: a queued job is cancelled at once. For a running job the API
  sets a flag, the heartbeat sees it, FFmpeg is terminated and the job ends
  CANCELLED with nothing published.
- **Failures** are classified. Transient ones (storage, FFmpeg killed by a
  signal, unexpected exceptions) are retried up to `FORGE_JOB_MAX_ATTEMPTS` with
  backoff. Permanent ones (invalid input, failed verification, timeout) fail the
  job with a client-safe code and message; the diagnostics go to `job_events`.
- **Timeouts**: each attempt has a wall-clock budget enforced by the worker,
  with RQ's own timeout as a backstop.
- **Worker loss**: a job whose heartbeat stops is requeued or failed by the
  maintenance pass that every worker runs.
- **Cleanup**: the scratch directory is always removed. An output that was
  stored but could not be attached to its job is deleted.

On macOS the worker runs jobs in-process (RQ `SimpleWorker`); on Linux it uses
the forking worker. `FORGE_WORKER_CLASS` overrides the choice.

### Processing engines

`processing/base.py` defines `EnhancementEngine`: `validate_input`, `prepare`,
`process`, `finalize`, `cancel`, with progress and stage changes reported
through an `EngineContext`. An engine knows nothing about HTTP, the database,
the queue or storage.

**`FFmpegStandardEngine`** runs in one pass:

```text
decode ─> hqdn3d ─> scale 2× (Lanczos) ─> [unsharp] ─> libx264 CRF 18, yuv420p, +faststart
audio: stream-copied when the codec fits MP4, otherwise re-encoded to AAC
```

| Preset | Noise reduction (`hqdn3d`) | Sharpening (`unsharp`) |
| --- | --- | --- |
| `balanced` | `2:1.5:3:2.25` | `5:5:0.4` |
| `detail` | `1:0.75:2:1.5` | `5:5:0.8` |
| `denoise` | `4:3:6:4.5` | none |

Because filtering and encoding happen in one pass, this engine reports
VALIDATING → PROCESSING → FINALIZING and has no ENCODING stage. Splitting them to
match a status name would have meant reporting a stage that does not exist.

**`AIEnhancementEngine`** — the adapter for a real model. With no
`InferenceBackend` configured it is unavailable, and the API refuses jobs for it.
Its frame pipeline (decode → backend → lossless intermediate → encode with the
original audio) is implemented and tested with a test double. No model ships.
See [`docs/GPU_INTEGRATION.md`](docs/GPU_INTEGRATION.md).

**Output verification** (`processing/verify.py`) applies to every engine. The
file must exist, be a readable MP4, be H.264 at exactly the requested
dimensions, match the input's duration within tolerance, keep audio if and only
if the input had it, and decode completely without error. The original is kept
untouched; a failed job publishes nothing.

### Storage

`services/storage.py` exposes `put_file`, `fetch_to`, `open_range`, `size`,
`delete`, `iter_keys`. `LocalStorage` writes under a private directory that no
web server exposes; `S3Storage` targets any S3-compatible bucket. Keys are
random, validated against a strict pattern, and resolved paths must stay inside
the storage root. A complete job has been run with the API and the worker
sharing only a bucket.

### Monitoring

- `GET /api/v1/health`: database, queue, storage and FFprobe checks, queue depth,
  and online workers with their engines and GPUs. `degraded` means work is
  accepted but nothing will process it.
- Logs are JSON lines with identifiers and measurements: no file names or cookies. The access log records the path without its query string.
- `job_events` records each transition with attempt and worker. A completed job
  records queue wait, processing time, input duration and output size, which is
  what a cost-per-minute calculation needs.

### Multiple workers and the two GPUs

Standard workers consume the CPU queue. AI restoration has a dedicated engine queue. Gameplay workers subscribe to queues for their qualified dimensions and scale, then recheck capacity before claiming. Multi-host workers need shared private storage. Each worker process handles one job at a time. See the [native worker qualification procedure](interpolation/README.md).

### Billing and `$FORGE`

Not implemented, and no schema or code anticipates it. The processing pipeline
has no notion of credits or payment, so adding them later cannot change how a
video is processed. The Ecosystem page and its planned-token disclosures are
unchanged in substance.

## Testing

Three layers. Counts and results are in [`README.md`](README.md).

- **Vitest** (`src/**/*.test.ts`): upload validation, the MP4 reader, phase
  derivation, the demo client, the wire mapping, the HTTP client and
  `JobStore.submit`.
- **pytest** (`backend/tests`): runs real FFmpeg on generated clips. Uploads and
  validation, job API and access control, the full pipeline (including cancel,
  retry, timeout, verification failure, lost claim), database integrity and
  concurrency, migrations, retention and recovery, storage and signing, and the
  AI adapter. Hermetic by default (SQLite, in-memory Redis); the same suite runs
  against PostgreSQL and an S3-compatible store when pointed at them.
- **Playwright** (`e2e/`): drives Chromium through the Studio and Dashboard
  against the running stack, and checks the downloaded file with FFprobe.
