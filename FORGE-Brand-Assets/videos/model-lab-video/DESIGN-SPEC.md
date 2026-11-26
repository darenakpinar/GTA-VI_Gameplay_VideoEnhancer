# FORGE Model Lab — 13 s demonstration video: design spec

Mode: **autonomous creation** (video-shotcraft `references/pipeline.md`), chosen by the user.

## Product brief
- **Product:** FORGE, an AI video enhancer for GTA VI gameplay (frame interpolation to 60 FPS, GPU upscaling to 4K). Model Lab (`/model-lab`) is a live isometric 3D world of AI agents working in six rooms: Data refinery, Training core, Frame synthesis, Evaluation, Upscale engine, Rest bay. Clicking a working agent opens a speech bubble with its current job.
- **Audience / use:** X (Twitter) launch content for gamers and crypto followers; second post after the 12 s intro.
- **Concept (user):** zoom into the rooms, click on agents, technical text explaining that $FORGE powers the AI agents to train and develop a better AI model while learning from GTA VI frames; the enhancer is built by university researchers and constantly trained by the agents for better frame/pixel prediction.
- **Must show:** (1) zooming into rooms, (2) clicking agents, (3) agents learning from GTA VI frames, (4) better frame / pixel prediction, (5) $FORGE powering the training, (6) team credit, (7) FORGE brand.

## Requirement → execution decisions
| Requirement | Decision |
|---|---|
| 13 s, 16:9 | 390 f @ 30 fps, 1920×1080 |
| "Zoom into rooms" | Real Model Lab zoom (100→200 %) and drag-pan recorded live, not a post-zoom on 1080p footage (keeps the 3D render sharp) |
| "Click on agents" | Two real clicks on working agents (AG-11 Training core, AG-15 Frame synthesis); the site's own speech bubbles appear |
| Technical text | Mono kicker steps `01 / Train`, `02 / Predict`, `03 / Power`; scramble-decoded telemetry line; HUD reticle labels with agent IDs |
| "$FORGE powers the agents" | Site says $FORGE is planned, not live → user chose "mark it as coming soon": copy says "$FORGE will power the training."; $FORGE node tagged "COMING SOON" |
| "Made by MIT students" | User chose "Built by university researchers." (avoids implying an MIT endorsement) |
| Audio | User chose the skill's free music + SFX → tech-house BGM + film-vocabulary SFX; deliver with-BGM and no-BGM versions |
| Data | Public product page only; no personal, customer or secret data. Agent IDs and speech bubbles are the site's own simulated content |

## Visual direction (tokens, from the product)
- Colours: page `#0a090c`, text `#f4f6ef`, muted `#a8aeaa`, primary lavender `#d5b4ff`, ink on lavender `#201329`; Model Lab space backdrop `#0b1020` (from the footage).
- Type: Geist (captions 60 px / 600, end credit 44 px / 400), Geist Mono (kickers 32 px, reticle labels 34 px, telemetry 56 px). Readability floors per aesthetic-rules Q11.
- Brand mark: the outlined block wordmark `logos/wordmark-block/forge-wordmark-outlined.svg` (same as the X banner and intro video).
- Motion personality: technical / gaming — quick out-cubic entrances, overshoot only where the card defines it (reticle bite), no handheld shake, lavender glow used once per hero element.
- Styleframe: **skipped** — direction is fixed by the live product (site tokens and Model Lab footage) and the already-approved X banner and intro video; recorded per pipeline stage 1 allowance.
- Forbidden: game-UI synthetic sounds, Rockstar/GTA logos or official art, claims that $FORGE is live.

## Feature → shot mapping (Gallery cards)
| Feature | Card · variant | Demo source |
|---|---|---|
| Zoom into rooms + click agents | `cursor-flyover` · cursor-flyover | `demos/camera/cursor-flyover/CursorFlyover.tsx` (camera = real Model Lab zoom/pan; SVG cursor + click ripple from the demo) |
| Lock onto the clicked agent | `fui-hud-moves` · reticle-lock-on | `demos/effects/fui-hud-moves/ReticleLockOn.tsx` (used twice, different agents) |
| Technical telemetry | `scramble` · scramble | `demos/typography/scramble/Scramble.tsx` (once) |
| $FORGE → agents → frames | `glow-flyline-moves` · flyline-arc | `demos/effects/glow-flyline-moves/FlylineArc.tsx` (dark-field variant) |
| Titles, captions, credit | `blur-slide` · blur-slide | `demos/typography/blur-slide/BlurSlide.tsx` |

## Storyboard (final, 408 f = 13.6 s)
| # | Frames | Shot | Key motion | Caption | SFX |
|---|---|---|---|---|---|
| s1 | 0–54 | Live overview of the agent world | blur 5 px → 0 fade-in | `FORGE · MODEL LAB` / "AI agents that never stop training." (settled ~f37, still to f66, fades during the zoom) | transition-soft |
| s2 | 54–188 | Real zoom into Training core: one continuous zoom played at half speed (~f57–90), then a short pan | cursor glides in, clicks AG-11 at f136; reticle A locks on the click; label "AG-11 · TRAINING CORE / “Checking the loss.”" | `01 / TRAIN` / scramble "LEARNING FROM GTA VI FRAMES" (66 f decode, still ~1.4 s) | zoom-futuristic, data-compute, air-woosh-quick, click-camera |
| s3 | 188–270 | Real pan to Frame synthesis | cursor clicks AG-15 at f240; reticle B locks; label "AG-15 · FRAME SYNTHESIS / “Checking the in-betweens.”" | `02 / PREDICT` / "Predicting every in-between frame." (enters during the pan, ~1 s still) | whoosh-fast, wind-swoosh-short, click-camera |
| s4 | 270–364 | Smooth pull-back (zoom-out steps + reverse pan), dimmed | nodes $FORGE (COMING SOON) → AI agents (TRAIN 24/7) → Sharper frames (GTA VI · 60 FPS); flylines grow 284–306 and 314–336, pulses end 354 | `03 / POWER` / "$FORGE will power the training." | air-woosh-deep, whoosh-electric, hit-weak ×2 |
| s5 | 364–408 | Brand card (dissolves in over the still-dimmed diagram from f358) | wordmark lands f364–374, holds 34 f; credit holds ~1 s; non-affiliation line | — | swoosh-slow → impact-deep-whoosh → shimmer-sparkle-sweep |

Timeline source of truth: `src/timeline.ts` (shot boundaries come from the recorded events in `capture/track.json`). SFX table: `src/SoundTrack.tsx`. Audio record: `README.md`; sources: `public/audio/SOURCES.md`.

## Recorded deviations from the rules (aesthetic-rules: deviations must be written down)
- **Length 13.6 s instead of 13 s:** the half-speed zoom (+18 f) and the holds the review required (R1) need the extra time.
- **Flyline relay gap 8 f (card demo 14 f):** shortened to fit; both pulses finish at f354, 4 f before the end card dissolves in over the still diagram (R2 asks 0.5 s of stillness; the dissolve carries the rest).
- **Zoom-in speed:** Model Lab only zooms in 25 % button steps; the capture fires them back to back (one continuous damped zoom) and the footage builder plays that 0.6 s window at half speed from the ~60 fps capture (`capture/build-footage.py`, `src/data/timemap.json`).
- **Opening (Q5):** a live multi-room overview rather than a single hero — the point of the shot is "a world of agents"; the hero beat is the zoom into Training core that follows.
- **Ending (Q8):** wordmark + credit + non-affiliation line, no feature "group photo" and no URL/CTA, because the website is not live yet.
- **Speech bubbles:** the site's own bubbles stay small in the footage (texture); their text is repeated at readable size inside the reticle labels (Q11).
- **Copy claims:** "never stop training", "TRAIN 24/7" and "LEARNING FROM GTA VI FRAMES" follow the user's concept (agents constantly training on GTA VI frames). The site labels Model Lab a "Live simulation"; the client confirmed on 2026-11-24 that these claims stay as written. "Built by university researchers" is the client's chosen wording (instead of naming MIT).
