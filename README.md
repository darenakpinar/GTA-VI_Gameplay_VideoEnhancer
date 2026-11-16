# FORGE — ClipRescue (Phase 1)

Frontend for **ClipRescue**, FORGE's AI video-enhancement product.

Phase 1 is frontend-only. The interface is complete and works against a local
**demo service**; there is no backend yet.

> **What "demo mode" means.** Processing is simulated in the browser. No video is
> uploaded, no AI model runs, and no enhanced file is produced. The UI says so
> wherever it matters, and never offers a download for a file that does not exist.

## Run it

Requires Node.js 22 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open <http://localhost:3000>.

| Script              | What it does                         |
| ------------------- | ------------------------------------ |
| `npm run dev`       | Development server (Turbopack)       |
| `npm run build`     | Production build                     |
| `npm run start`     | Serve the production build           |
| `npm run typecheck` | `tsc --noEmit`                       |
| `npm run lint`      | ESLint                               |
| `npm test`          | Vitest unit tests                    |

## Routes

| Route        | Purpose                                                                 |
| ------------ | ----------------------------------------------------------------------- |
| `/`          | Landing page: 3D hero, before/after player, features, technology, FAQ   |
| `/studio`    | ClipRescue Studio: load a clip, choose settings, run the workflow       |
| `/dashboard` | Enhancement jobs, their status, settings and results                    |
| `/pricing`   | Plan structure and credit factors (no prices set, no checkout)          |
| `/ecosystem` | FORGE roadmap and the planned `$FORGE` token                            |

## What is real and what is simulated

| Area                                   | Status in Phase 1                                              |
| -------------------------------------- | -------------------------------------------------------------- |
| File selection and drag-and-drop       | Real                                                           |
| Format, size, duration, resolution checks | Real, run locally in the browser                            |
| Metadata (duration, size, codec, fps)  | Real, read from the file (codec/fps parsed from the MP4)       |
| Local preview                          | Real                                                           |
| Presets and output-size calculation    | Real UI and maths; they drive nothing until a backend exists   |
| Processing progress                    | **Simulated.** A timed walkthrough of the planned stages       |
| Enhanced output and download           | **Does not exist.** The download button stays disabled         |
| Before/after sample on `/` and in Studio | **Illustrative.** Not model output (see below)               |
| Dashboard                              | Real UI over your own simulated runs, stored in `localStorage` |
| Accounts, payments, wallet, token      | Not implemented                                                |

Input limits: MP4 (H.264 preferred), up to 30 seconds, 100 MB and 1280×720
(portrait 720×1280 is accepted). They are defined once in
`src/lib/config/limits.ts`.

### The sample clips

`public/demo/sample-reference.mp4` and `sample-original.mp4` are rendered from one
procedural scene by `scripts/generate-demo-clips.swift`, so they contain no
third-party footage. The "original" is a deliberately degraded copy of the
reference (half resolution, added grain, starved bitrate). Neither is AI output.

To regenerate them (macOS, Xcode command-line tools):

```bash
swiftc -O scripts/generate-demo-clips.swift -o /tmp/forge-gen && /tmp/forge-gen public/demo
```

Passing a second directory also writes clips that each break one Studio limit
(too long, too large, portrait), which is how the validation was browser-tested.

## Connecting a backend

Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_FORGE_API_URL`. The app
then uses `HttpEnhancementClient` instead of the demo service. That client is
written against the planned gateway routes but has never run against a real
server. `ARCHITECTURE.md` has the route table, the type contracts and a
prioritised list of backend work.

## Project layout

```text
src/app          routes
src/components   ui, layout, landing, three, video, studio, dashboard
src/features     upload, enhancement, jobs (logic and hooks)
src/lib          api (contract + HTTP client), mock (demo service), config
src/types        shared domain models
scripts          demo clip generator
```

See `ARCHITECTURE.md` for the boundaries and the reasoning behind them.

## Verification

Run on macOS against Next.js 16.4.6.

**Automated:** `npm run typecheck`, `npm run lint`, `npm test` (47 tests) and
`npm run build` all pass. Every route prerenders statically.

**Browser pass** (Chromium, at 1440×900 and 375×812, against both the dev server
and the production build):

| Check                                                                 | Result |
| --------------------------------------------------------------------- | ------ |
| All five routes return 200; unknown routes return the 404 page        | Pass   |
| Every link resolves; every `/#anchor` target exists                   | Pass   |
| File selection loads a clip and shows name, size, duration, resolution, codec, fps | Pass |
| Drag-and-drop highlights the dropzone and loads the dropped file      | Pass   |
| `.mov` and `.txt` rejected (`UNSUPPORTED_FORMAT`)                     | Pass   |
| 101 MB file rejected (`FILE_TOO_LARGE`) without being decoded         | Pass   |
| Undecodable MP4 rejected (`UNREADABLE`)                               | Pass   |
| 40 s clip rejected (`DURATION_TOO_LONG`)                              | Pass   |
| 1920×1080 clip rejected (`RESOLUTION_TOO_LARGE`)                      | Pass   |
| 720×1280 portrait accepted, output shown as 1440×2560                 | Pass   |
| Replace and Remove work; the previous object URL is revoked           | Pass   |
| Preset selection updates and is recorded on the job                   | Pass   |
| Demo run is labeled, walks all five stages, locks settings while running | Pass |
| Cancel mid-run returns the Studio to `READY`                          | Pass   |
| "Simulate a failure" produces the error state at AI enhancement       | Pass   |
| Completed run: download disabled, no `<a download>` anywhere          | Pass   |
| Comparison player: play/pause, seek, loop, two videos within ~0.02 s  | Pass   |
| Comparison slider: keyboard, pointer drag, side-by-side, expanded view | Pass  |
| Dashboard: live progress, filters, cancel, remove, clear, empty state | Pass   |
| Studio state survives navigating away and back; preview URL recreated | Pass   |
| Mobile: no horizontal overflow on any route; menu traps focus, 48 px targets | Pass |
| Hero without WebGL: static illustration, page fully usable            | Pass   |
| Hero scrolled off-screen: rendering stops                             | Pass   |
| Console on the production build                                       | Clean, apart from a `THREE.Clock` deprecation warning raised inside React Three Fiber |

Not verified:

- **`HttpEnhancementClient`** has no server to run against.
- **Dashboard load-error state** is covered by a unit test and was not triggered in
  the browser, because the demo service cannot fail to list jobs.
- **Reduced motion.** The scene issued no draw calls after its first frame with
  `prefers-reduced-motion` forced on, but the test browser pane was throttling
  animation frames at the time, so treat that as indicative rather than proven.
- **Frame rate on real devices.** Not measured, for the same reason. The scene is
  about 60 draw calls per frame.
- **Safari and Firefox**, and physical phones. Only Chromium was used.

### Tooling notes

Of the MCP servers named in the brief, only **Spline** was connected. Playwright,
Chrome DevTools and Context7 were not available: browser testing used Claude's
built-in browser, and library documentation came from the versions installed in
`node_modules` (including the Next.js 16 docs that ship with the package).

Spline was not used for the hero. The connected account is on the Free plan,
whose exports include the Spline logo, and the brief asks for no badge without
circumventing it. The hero is an original React Three Fiber scene instead.

## Known limitations

- No authentication. The Dashboard shows the current browser's demo runs only.
- Demo history is per browser (`localStorage`) and holds metadata, never video.
- Codec and frame rate are read from the MP4 container; if that fails they show as
  "Unknown" and the file is still accepted.
- The H.264 preference is a warning, not a rejection, because browsers cannot
  reliably tell whether the backend will accept another codec.
