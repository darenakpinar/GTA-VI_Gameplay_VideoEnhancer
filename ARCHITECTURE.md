# FORGE — Architecture

Phase 1 is a frontend-only Next.js application. It contains the complete ClipRescue
interface and a local **demo service** that stands in for the processing backend.
No video is uploaded, no model runs and no enhanced file is ever produced.

This document covers the module boundaries that matter, how the simulation is kept
out of the UI, and what the backend has to provide to replace it.

## Stack

| Concern    | Choice                                                              |
| ---------- | ------------------------------------------------------------------- |
| Framework  | Next.js 16 (App Router, Turbopack, Cache Components), React 19      |
| Language   | TypeScript, strict                                                  |
| Styling    | Tailwind CSS 4, design tokens in `src/app/globals.css`              |
| Components | shadcn/ui on Radix primitives (`src/components/ui`)                 |
| Motion     | `motion` for scroll reveals; CSS animations for above-the-fold      |
| 3D         | three.js via React Three Fiber and drei                             |
| Tests      | Vitest (unit); manual browser pass documented in `README.md`        |

Every route is statically prerendered. All dynamic behaviour is client-side.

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
    api/                EnhancementApi interface, HTTP client, client factory.
    mock/               DemoEnhancementClient, the simulated backend.
    config/             Upload limits, site/nav config, demo asset manifest.
    format.ts           Display formatting (bytes, timecodes, codecs, dates).
    utils.ts            `cn` class-name helper (shadcn convention).
  types/                Domain models shared by UI, demo service and HTTP client.
scripts/                generate-demo-clips.swift (renders the sample video pair).
public/demo/            The two sample clips.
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

## The backend seam: `EnhancementApi`

`src/lib/api/client.ts` defines the only contract between the UI and whatever
executes jobs:

| Method                              | Purpose                                         |
| ----------------------------------- | ----------------------------------------------- |
| `uploadVideo(file, metadata, opts)` | Upload a source clip, with progress and abort   |
| `createJob({ videoId, settings })`  | Queue an enhancement job                        |
| `getJob(jobId)`                     | Current status and progress                     |
| `watchJob(jobId, listener)`         | Push progress until the job is terminal         |
| `cancelJob(jobId)`                  | Request cancellation                            |
| `getResult(jobId)`                  | The enhanced output, or `null`                  |
| `listJobs()`                        | Enhancement history, newest first               |
| `deleteJob(jobId)`                  | Remove a finished job from history              |

`mode: "demo" | "live"` tells the UI whether results can exist.

Two implementations:

- **`DemoEnhancementClient`** (`lib/mock/demo-client.ts`) — used when
  `NEXT_PUBLIC_FORGE_API_URL` is unset.
- **`HttpEnhancementClient`** (`lib/api/http-client.ts`) — used when it is set.
  Written against the route table below, but **not exercised**: no backend exists.

`getEnhancementApi()` is the single place that chooses between them.

### Domain types (`src/types/enhancement.ts`)

`VideoMetadata`, `EnhancementPreset`, `EnhancementSettings`, `EnhancementJob`,
`EnhancementStatus`, `JobStage`, `JobProgress`, `EnhancementResult`, `APIError`,
`UploadedVideo`, `CreateJobRequest`. They are plain JSON shapes (ISO-8601 strings,
no `Date`/`File`) so they can be shared with, or generated from, the backend schema.

Two fields carry the honesty guarantees:

- `EnhancementJob.simulated` — `true` for every demo job.
- `EnhancementJob.result` — `null` unless a real output exists. The UI only renders
  a download link or a real before/after comparison when it is non-null.

## How the simulation stays out of the UI

The demo client does not push fake progress through timers owned by components.
It stores one record per job (`startedAt`, `canceledAt`, `failAt`) and **derives**
the job's status, stage and progress from elapsed time (`materialize()`).

Consequences:

- UI code contains no `setTimeout`/`setInterval` for progress. It subscribes with
  `watchJob`, exactly as it will against the real backend.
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
IDLE -> FILE_SELECTED -> READY -> PROCESSING -> COMPLETE
              |            ^          |
              v            |          +-> ERROR (job failed)
            ERROR  (validation)       +-> READY (job canceled)
```

`deriveStudioPhase(inspection, job)` computes the phase from two inputs; it is not
stored. `PROCESSING` and `COMPLETE` are displayed as `DEMO_PROCESSING` and
`DEMO_COMPLETE` whenever `job.simulated` is true (`phaseLabel`).

Selecting a file runs entirely in the browser:

1. `validateFile` — type/extension, empty file, 100 MB limit. Stops here on failure,
   so an oversized or non-MP4 file is never decoded.
2. `inspectVideo` — a detached `<video>` reads duration and frame size, while
   `readMp4Info` parses the `moov` box for codec fourcc and frame rate (neither is
   exposed by the media element).
3. `validateMetadata` — 30 s, 1280×720 (long edge/short edge, so portrait passes),
   plus a non-blocking warning when the codec is not H.264.

`useVideoFile` creates the preview object URL inside an effect and revokes it in
that effect's cleanup, so the URL is released on replace, on remove and on unmount.

Limits live in `lib/config/limits.ts` and are reused by the dropzone, the validator
and the FAQ copy.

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
and renders both in one transport. It accepts any URL a `<video>` can play, so
`EnhancementResult.originalUrl` / `outputUrl` plug in directly.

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

## Planned backend

Target: **Docker-based services behind one API gateway**, deployed with Docker
Compose across the two FORGE-owned GPU hosts. The frontend only ever talks to the
gateway, so service boundaries can change without touching the UI.

```text
Browser (Next.js)
      |
      v
  api-gateway        FastAPI. Auth, validation, routing. The only public surface.
      |
      +--> upload-service    Accepts uploads, probes with FFmpeg, writes to object storage.
      +--> job-service       Job records in PostgreSQL, enqueues work on Redis/RQ.
      |                                |
      |                                v
      |                     Redis (RQ queues)
      |                        |                |
      |                        v                v
      |               gpu-worker (4060 Ti)   gpu-worker (3080 Mobile)
      |               8 GB VRAM              16 GB VRAM
      |               PyTorch + CUDA + FFmpeg, one container per host
      |                        |                |
      +<--- progress ----------+----------------+
                               v
                    S3-compatible object storage (sources and results)
```

Nothing in this diagram exists yet.

### Gateway routes the HTTP client expects

| Method   | Path                    | Returns             | `EnhancementApi` method |
| -------- | ----------------------- | ------------------- | ----------------------- |
| `POST`   | `/v1/videos`            | `UploadedVideo`     | `uploadVideo`           |
| `POST`   | `/v1/jobs`              | `EnhancementJob`    | `createJob`             |
| `GET`    | `/v1/jobs`              | `EnhancementJob[]`  | `listJobs`              |
| `GET`    | `/v1/jobs/{id}`         | `EnhancementJob`    | `getJob`, `watchJob`    |
| `POST`   | `/v1/jobs/{id}/cancel`  | `EnhancementJob`    | `cancelJob`             |
| `GET`    | `/v1/jobs/{id}/result`  | `EnhancementResult` | `getResult` (404 = none) |
| `DELETE` | `/v1/jobs/{id}`         | `204`               | `deleteJob`             |

Errors use the `APIError` shape: `{ code, message, status?, retryable?, details? }`.

`watchJob` currently polls `GET /v1/jobs/{id}` every 1.5 s. Replacing it with SSE or
a WebSocket is a change inside `HttpEnhancementClient` only.

### Work required to connect the backend, in priority order

1. **Gateway + job service with the route table above**, returning the types in
   `src/types/enhancement.ts`. Generating those types from the FastAPI OpenAPI
   schema would remove the risk of drift.
2. **Upload path.** Decide between proxying through the gateway (what
   `uploadVideo` does today) and presigned direct-to-storage uploads. Presigned is
   the better fit for 100 MB files; it changes `uploadVideo` only.
3. **Server-side validation** mirroring `lib/config/limits.ts` (FFmpeg probe).
   Browser checks are a convenience, not a control.
4. **GPU worker** that reports the five stages in `features/enhancement/stages.ts`
   (`validating`, `preparing`, `enhancing`, `encoding`, `finalizing`) with
   `stageProgress` and `overall`. The Studio and Dashboard already render them.
5. **Results.** Populate `EnhancementJob.result` with signed `originalUrl` and
   `outputUrl`. The result panel, comparison player and download buttons switch on
   automatically when it is non-null.
6. **Queue routing by VRAM** (8 GB vs 16 GB) so jobs that will not fit on the
   4060 Ti go to the 3080. Invisible to the frontend.
7. **Authentication.** The HTTP client already sends credentials; add sign-in, a
   session, and per-user scoping of `listJobs`.
8. **Push progress** (SSE/WebSocket) in place of polling.
9. **Set `NEXT_PUBLIC_FORGE_API_URL`** and run the Studio against it. Then delete
   or dev-gate the demo client, and remove the demo banners, which key off
   `IS_DEMO_MODE` and `job.simulated`.
10. **Pricing and credits**, once the above is measured on real hardware.

## Testing

`npm test` runs 47 unit tests:

- `features/upload/validation.test.ts` — every limit, boundary values, portrait
  clips, codec warning.
- `features/upload/mp4.test.ts` — the container reader against synthetic boxes,
  including multi-track files and garbage input.
- `features/enhancement/enhancement.test.ts` — output dimensions and phase derivation.
- `lib/mock/demo-client.test.ts` — stage order, monotonic progress, cancel, the
  requested-failure path, persistence across "reloads", timer cleanup, and the
  `JobStore` on top of it. Asserts that a completed demo job still has no result.

The browser pass is recorded in `README.md`.
